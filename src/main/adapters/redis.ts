import Redis from 'ioredis';
import type { ConnectionConfig } from '@shared/types';
import { hostOf, portOf } from './config';
import { throwIfAborted, type DbAdapter, type StreamOpts, type WriteOpts } from './types';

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
    const keys = await scanKeys(client, '*');
    const counts = { hashes: 0, strings: 0, lists: 0, sets: 0, zsets: 0 };
    for (const key of keys) {
      const t = await client.type(key);
      if (t === 'hash') counts.hashes += 1;
      else if (t === 'string') counts.strings += 1;
      else if (t === 'list') counts.lists += 1;
      else if (t === 'set') counts.sets += 1;
      else if (t === 'zset') counts.zsets += 1;
    }
    client.disconnect();
    return [
      { kind: 'bucket' as const, schema: 'redis', name: HASH_GROUP, rows: counts.hashes },
      { kind: 'bucket' as const, schema: 'redis', name: STRING_GROUP, rows: counts.strings },
      { kind: 'bucket' as const, schema: 'redis', name: LIST_GROUP, rows: counts.lists },
      { kind: 'bucket' as const, schema: 'redis', name: SET_GROUP, rows: counts.sets },
      { kind: 'bucket' as const, schema: 'redis', name: ZSET_GROUP, rows: counts.zsets },
    ].filter((r) => (r.rows ?? 0) > 0 || true);
  },

  async *streamRows(cfg, resource, opts?: StreamOpts) {
    const client = clientOf(cfg);
    await client.connect();
    try {
      const keys = await scanKeys(client, '*');
      for (const key of keys) {
        throwIfAborted(opts?.signal);
        const t = await client.type(key);
        if (!matchesGroup(resource.name, t)) continue;
        yield await readKey(client, key, t);
      }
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
      for (const row of rows) {
        throwIfAborted(opts?.signal);
        await writeKey(client, row);
      }
      return { rowsWritten: rows.length };
    } finally {
      client.disconnect();
    }
  },
};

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
    const [next, batch] = await client.scan(cursor, 'MATCH', match, 'COUNT', 200);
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
 * Reads one Redis key as a JSON record.
 *
 * @param client - Redis client.
 * @param key - Key name.
 * @param type - Redis type.
 * @returns Mapper record.
 */
async function readKey(client: Redis, key: string, type: string): Promise<Record<string, unknown>> {
  if (type === 'hash') {
    return { key, type, value: await client.hgetall(key) };
  }
  if (type === 'list') {
    return { key, type, value: await client.lrange(key, 0, -1) };
  }
  if (type === 'set') {
    return { key, type, value: await client.smembers(key) };
  }
  if (type === 'zset') {
    return { key, type, value: await client.zrange(key, 0, -1, 'WITHSCORES') };
  }
  return { key, type, value: await client.get(key) };
}

/**
 * Writes a mapper record back to Redis.
 *
 * @param client - Redis client.
 * @param row - Record with key/type/value.
 */
async function writeKey(client: Redis, row: Record<string, unknown>): Promise<void> {
  const key = String(row.key ?? row.id ?? '');
  if (!key) return;
  const type = String(row.type ?? 'string');
  const value = row.value;
  if (type === 'hash' && value && typeof value === 'object') {
    await client.hset(key, value as Record<string, string>);
    return;
  }
  if (type === 'list' && Array.isArray(value)) {
    if (value.length) await client.rpush(key, ...(value as string[]));
    return;
  }
  if (type === 'set' && Array.isArray(value)) {
    if (value.length) await client.sadd(key, ...(value as string[]));
    return;
  }
  if (type === 'zset' && Array.isArray(value)) {
    const args: Array<string | number> = [];
    for (let i = 0; i < value.length; i += 2) {
      args.push(Number(value[i + 1] ?? 0), String(value[i]));
    }
    if (args.length) await client.zadd(key, ...args);
    return;
  }
  await client.set(key, value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value));
}
