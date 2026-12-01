import Redis from 'ioredis';
import type { ConnectionConfig, SyncResource } from '@shared/types';
import { hostOf, portOf } from './config';
import {
  throwIfAborted,
  type DbAdapter,
  type LoadOpts,
  type LoadSession,
  type PackedWrite,
  type PackedWriteResult,
  type StreamOpts,
  type WriteOpts,
} from './types';

const REDIS_SCAN_COUNT = 1_000;
const REDIS_PIPELINE_CHUNK = 1_000;

const HASH_GROUP = 'hashes';
const STRING_GROUP = 'strings';
const LIST_GROUP = 'lists';
const SET_GROUP = 'sets';
const ZSET_GROUP = 'zsets';

/**
 * Creates an ioredis client from config.
 *
 * @param cfg - Runtime connection config.
 * @returns Redis client.
 */
function clientOf(cfg: ConnectionConfig): Redis {
  if (cfg.uri) {
    return new Redis(cfg.uri, { maxRetriesPerRequest: 1, lazyConnect: true });
  }
  return new Redis({
    host: hostOf(cfg),
    port: portOf(cfg, 6379),
    username: cfg.username || undefined,
    password: cfg.password || undefined,
    db: cfg.redisDb ?? 0,
    tls: cfg.ssl ? {} : undefined,
    maxRetriesPerRequest: 1,
    lazyConnect: true,
  });
}

/**
 * Redis / Valkey adapter. Key types are exposed as syncable resource groups.
 */
export const redisAdapter: DbAdapter = {
  id: 'redis',
  label: 'Redis / Valkey',
  family: 'kv',
  defaultPort: 6379,

  async test(cfg) {
    const client = clientOf(cfg);
    await client.connect();
    await client.ping();
    client.disconnect();
  },

  async introspect(cfg) {
    const client = clientOf(cfg);
    await client.connect();
    try {
      const keys = await scanKeys(client, '*');
      const counts = { hashes: 0, strings: 0, lists: 0, sets: 0, zsets: 0 };
      for (let offset = 0; offset < keys.length; offset += REDIS_PIPELINE_CHUNK) {
        const chunk = keys.slice(offset, offset + REDIS_PIPELINE_CHUNK);
        const pipe = client.pipeline();
        for (const key of chunk) pipe.type(key);
        const replies = (await pipe.exec()) ?? [];
        for (const [err, t] of replies) {
          if (err) continue;
          if (t === 'hash') counts.hashes += 1;
          else if (t === 'string') counts.strings += 1;
          else if (t === 'list') counts.lists += 1;
          else if (t === 'set') counts.sets += 1;
          else if (t === 'zset') counts.zsets += 1;
        }
      }
      return [
        { kind: 'bucket' as const, schema: 'redis', name: HASH_GROUP, rows: counts.hashes },
        { kind: 'bucket' as const, schema: 'redis', name: STRING_GROUP, rows: counts.strings },
        { kind: 'bucket' as const, schema: 'redis', name: LIST_GROUP, rows: counts.lists },
        { kind: 'bucket' as const, schema: 'redis', name: SET_GROUP, rows: counts.sets },
        { kind: 'bucket' as const, schema: 'redis', name: ZSET_GROUP, rows: counts.zsets },
      ].filter((r) => (r.rows ?? 0) > 0 || true);
    } finally {
      client.disconnect();
    }
  },

  async *streamRows(cfg, resource, opts?: StreamOpts) {
    const client = clientOf(cfg);
    await client.connect();
    try {
      yield* streamRedisGroup(client, resource, opts?.signal);
    } finally {
      client.disconnect();
    }
  },

  /**
   * No per-resource prepare. Job-level `clearData` runs FLUSHDB once instead,
   * so SQL → Redis does not wipe earlier tables between resources.
   *
   * @param _cfg - Target config (unused).
   * @param _resource - Resource being copied (unused).
   * @param _opts - Prepare flags (unused).
   */
  async prepareTarget(_cfg, _resource, _opts) {},

  /**
   * Deletes every key in the selected Redis logical database.
   *
   * @param cfg - Target connection config (uses redisDb, never all DBs).
   * @returns Resolves when FLUSHDB completes.
   * @throws When Redis is unreachable.
   */
  async clearData(cfg) {
    const client = clientOf(cfg);
    await client.connect();
    try {
      // FLUSHDB only the selected logical DB (redisDb), never FLUSHALL.
      await client.flushdb();
    } finally {
      client.disconnect();
    }
  },

  async writeRows(cfg, _resource, rows, opts?: WriteOpts) {
    if (!rows.length) return { rowsWritten: 0 };
    const client = clientOf(cfg);
    await client.connect();
    try {
      const rowsWritten = await writeRedisRowsOn(client, rows, opts?.signal);
      return { rowsWritten };
    } finally {
      client.disconnect();
    }
  },

  async beginLoad(cfg, _resource, opts: LoadOpts) {
    const client = clientOf(cfg);
    await client.connect();
    return openRedisLoadSession(client, opts, { close: true });
  },

  async beginSourceJob(cfg, opts) {
    const client = clientOf(cfg);
    await client.connect();
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      client.disconnect();
    };
    return {
      streamRows: (resource, streamOpts) => streamRedisGroup(client, resource, streamOpts?.signal ?? opts?.signal),
      finish: close,
      abort: close,
    };
  },

  async beginTargetJob(cfg, opts) {
    const client = clientOf(cfg);
    await client.connect();
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      client.disconnect();
    };
    return {
      prepareTarget: async () => undefined,
      async writePacked(batches: PackedWrite[]) {
        const results: PackedWriteResult[] = [];
        for (const batch of batches) {
          try {
            const rowsWritten = await writeRedisRowsOn(client, batch.rows, opts.signal);
            results.push({ resource: batch.resource, rowsWritten });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            results.push({ resource: batch.resource, rowsWritten: 0, error: message });
            if (!opts.continueOnError) throw error;
          }
        }
        return results;
      },
      async beginLoad(_resource, loadOpts) {
        return openRedisLoadSession(client, loadOpts, { close: false });
      },
      finish: close,
      abort: close,
    };
  },
};

/**
 * Streams one Redis key-type group using pipelined TYPE + value reads per SCAN page.
 *
 * @param client - Connected Redis client.
 * @param resource - Bucket resource (`hashes`, `strings`, etc.).
 * @param signal - Optional abort signal.
 * @returns Key/type/value records.
 */
async function* streamRedisGroup(
  client: Redis,
  resource: SyncResource,
  signal?: AbortSignal,
): AsyncGenerator<Record<string, unknown>> {
  let cursor = '0';
  do {
    throwIfAborted(signal);
    const [next, batch] = await client.scan(cursor, 'MATCH', '*', 'COUNT', REDIS_SCAN_COUNT);
    cursor = next;
    if (!batch.length) continue;

    const typePipe = client.pipeline();
    for (const key of batch) typePipe.type(key);
    const typeReplies = (await typePipe.exec()) ?? [];

    const matched: Array<{ key: string; type: string }> = [];
    for (let i = 0; i < batch.length; i += 1) {
      const [err, typeVal] = typeReplies[i] ?? [];
      if (err || typeof typeVal !== 'string') continue;
      if (matchesGroup(resource.name, typeVal)) {
        matched.push({ key: batch[i], type: typeVal });
      }
    }
    if (!matched.length) continue;

    const readPipe = client.pipeline();
    for (const item of matched) queueReadKey(readPipe, item.key, item.type);
    const readReplies = (await readPipe.exec()) ?? [];

    for (let i = 0; i < matched.length; i += 1) {
      throwIfAborted(signal);
      const [err, value] = readReplies[i] ?? [];
      if (err) continue;
      yield { key: matched[i].key, type: matched[i].type, value };
    }
  } while (cursor !== '0');
}

/**
 * Queues a Redis read command onto a pipeline based on key type.
 *
 * @param pipe - Active ioredis pipeline.
 * @param key - Key name.
 * @param type - Redis type string.
 */
function queueReadKey(pipe: ReturnType<Redis['pipeline']>, key: string, type: string): void {
  if (type === 'hash') pipe.hgetall(key);
  else if (type === 'list') pipe.lrange(key, 0, -1);
  else if (type === 'set') pipe.smembers(key);
  else if (type === 'zset') pipe.zrange(key, 0, -1, 'WITHSCORES');
  else pipe.get(key);
}

/**
 * Writes rows into Redis in pipelined chunks.
 *
 * @param client - Connected Redis client.
 * @param rows - Records with key/type/value.
 * @param signal - Optional abort signal.
 * @returns Number of rows processed.
 */
async function writeRedisRowsOn(
  client: Redis,
  rows: Record<string, unknown>[],
  signal?: AbortSignal,
): Promise<number> {
  for (let offset = 0; offset < rows.length; offset += REDIS_PIPELINE_CHUNK) {
    throwIfAborted(signal);
    const slice = rows.slice(offset, offset + REDIS_PIPELINE_CHUNK);
    const pipe = client.pipeline();
    let queued = 0;
    for (const row of slice) {
      if (queueWriteKey(pipe, row)) queued += 1;
    }
    if (queued > 0) await pipe.exec();
  }
  return rows.length;
}

/**
 * Opens a pipelined Redis load session.
 *
 * @param client - Connected Redis client.
 * @param opts - Load options.
 * @param sessionOpts - Whether `finish`/`abort` disconnects the client.
 * @returns Load session.
 */
function openRedisLoadSession(
  client: Redis,
  opts: LoadOpts,
  sessionOpts: { close: boolean },
): LoadSession {
  let closed = false;
  const close = async () => {
    if (closed || !sessionOpts.close) return;
    closed = true;
    client.disconnect();
  };
  return {
    method: 'Redis pipeline',
    async writeBatch(rows) {
      const rowsWritten = await writeRedisRowsOn(client, rows, opts.signal);
      return { rowsWritten };
    },
    finish: close,
    abort: close,
  };
}

/**
 * SCAN wrapper that collects all matching keys.
 *
 * @param client - Redis client.
 * @param match - Glob pattern.
 * @returns Key names.
 */
async function scanKeys(client: Redis, match: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor = '0';
  do {
    const [next, batch] = await client.scan(cursor, 'MATCH', match, 'COUNT', REDIS_SCAN_COUNT);
    cursor = next;
    keys.push(...batch);
  } while (cursor !== '0');
  return keys;
}

/**
 * Checks whether a Redis type belongs to a resource group.
 *
 * @param group - Resource name.
 * @param type - Redis TYPE result.
 * @returns True when the key should be included.
 */
function matchesGroup(group: string, type: string): boolean {
  if (group === HASH_GROUP) return type === 'hash';
  if (group === STRING_GROUP) return type === 'string';
  if (group === LIST_GROUP) return type === 'list';
  if (group === SET_GROUP) return type === 'set';
  if (group === ZSET_GROUP) return type === 'zset';
  return true;
}

/**
 * Queues a write command for one mapper record onto an ioredis pipeline.
 *
 * @param pipe - Active ioredis pipeline.
 * @param row - Record with key/type/value.
 * @returns True when a command was queued.
 */
function queueWriteKey(pipe: ReturnType<Redis['pipeline']>, row: Record<string, unknown>): boolean {
  const key = String(row.key ?? row.id ?? '');
  if (!key) return false;
  const type = String(row.type ?? 'string');
  const value = row.value;
  if (type === 'hash' && value && typeof value === 'object') {
    const entries = value as Record<string, string>;
    if (Object.keys(entries).length) {
      pipe.hset(key, entries);
      return true;
    }
    return false;
  }
  if (type === 'list' && Array.isArray(value)) {
    if (value.length) {
      pipe.rpush(key, ...(value as string[]));
      return true;
    }
    return false;
  }
  if (type === 'set' && Array.isArray(value)) {
    if (value.length) {
      pipe.sadd(key, ...(value as string[]));
      return true;
    }
    return false;
  }
  if (type === 'zset' && Array.isArray(value)) {
    const args: Array<string | number> = [];
    for (let i = 0; i < value.length; i += 2) {
      args.push(Number(value[i + 1] ?? 0), String(value[i]));
    }
    if (args.length) {
      pipe.zadd(key, ...args);
      return true;
    }
    return false;
  }
  pipe.set(key, value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value));
  return true;
}
