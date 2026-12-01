import { Client } from '@elastic/elasticsearch';
import type { ConnectionConfig, SyncResource } from '@shared/types';
import { hostOf, portOf } from './config';
import {
  isAbortError,
  raceAbort,
  throwIfAborted,
  type DbAdapter,
  type LoadOpts,
  type LoadSession,
  type PackedWrite,
  type PackedWriteResult,
  type PrepareOpts,
  type StreamOpts,
  type WriteOpts,
} from './types';

const ES_SCROLL_SIZE = 5_000;
const ES_BULK_CHUNK = 5_000;

/**
 * Builds an Elasticsearch / OpenSearch client.
 *
 * @param cfg - Runtime connection config.
 * @returns Official ES client.
 */
function clientOf(cfg: ConnectionConfig): Client {
  const node = cfg.uri || `${cfg.ssl ? 'https' : 'http'}://${hostOf(cfg)}:${portOf(cfg, 9200)}`;
  return new Client({
    node,
    auth: cfg.apiKey
      ? { apiKey: cfg.apiKey }
      : cfg.username
        ? { username: cfg.username, password: cfg.password ?? '' }
        : undefined,
    tls: cfg.ssl ? { rejectUnauthorized: false } : undefined,
  });
}

/**
 * Streams documents from an Elasticsearch / OpenSearch index using scroll.
 *
 * @param client - Open ES client.
 * @param resource - Source index.
 * @param signal - Optional abort signal.
 * @returns Source documents with `_id`.
 */
async function* streamEsDocs(
  client: Client,
  resource: SyncResource,
  signal?: AbortSignal,
): AsyncGenerator<Record<string, unknown>> {
  throwIfAborted(signal);
  let scrollId: string | undefined;
  const first = await raceAbort(
    client.search({
      index: resource.name,
      scroll: '2m',
      size: ES_SCROLL_SIZE,
      body: { query: { match_all: {} } },
    }),
    signal,
  );
  scrollId = first._scroll_id;
  let hits = first.hits.hits;
  try {
    while (hits.length) {
      for (const hit of hits) {
        throwIfAborted(signal);
        yield { _id: hit._id, ...(hit._source as Record<string, unknown>) };
      }
      if (!scrollId) break;
      const next = await raceAbort(client.scroll({ scroll_id: scrollId, scroll: '2m' }), signal);
      scrollId = next._scroll_id;
      hits = next.hits.hits;
    }
  } finally {
    if (scrollId) {
      await client.clearScroll({ scroll_id: scrollId }).catch(() => undefined);
    }
  }
}

/**
 * Creates/drops an Elasticsearch index on an open client.
 *
 * @param client - Open ES client.
 * @param resource - Target index.
 * @param opts - Prepare flags.
 */
async function prepareEsTargetOn(client: Client, resource: SyncResource, opts: PrepareOpts): Promise<void> {
  const exists = await client.indices.exists({ index: resource.name });
  if (opts.dropExisting && exists) {
    await client.indices.delete({ index: resource.name });
  }
  const still = await client.indices.exists({ index: resource.name });
  if (!still) {
    await client.indices.create({ index: resource.name });
  }
}

/**
 * Bulk-indexes rows into Elasticsearch, sub-chunking large batches to stay
 * safely below HTTP payload caps.
 *
 * @param client - Open ES client.
 * @param resource - Target index.
 * @param rows - Documents to index.
 * @param signal - Optional abort signal.
 * @param refresh - Whether to force segment refresh immediately.
 * @returns Indexed document count.
 */
async function writeEsRowsOn(
  client: Client,
  resource: SyncResource,
  rows: Record<string, unknown>[],
  signal?: AbortSignal,
  refresh = false,
): Promise<number> {
  if (!rows.length) return 0;
  for (let offset = 0; offset < rows.length; offset += ES_BULK_CHUNK) {
    throwIfAborted(signal);
    const slice = rows.slice(offset, offset + ES_BULK_CHUNK);
    const operations = slice.flatMap((row) => {
      const { _id, ...source } = row;
      return [{ index: { _index: resource.name, _id: _id ? String(_id) : undefined } }, source];
    });
    const isLast = offset + slice.length >= rows.length;
    await client.bulk({ refresh: refresh && isLast, operations });
  }
  return rows.length;
}

/**
 * Opens a bulk-load session that defers segment refresh until finish().
 *
 * @param client - Open ES client.
 * @param resource - Target index.
 * @param opts - Load options.
 * @param sessionOpts - Whether `finish`/`abort` closes the client.
 * @returns Load session.
 */
function openEsLoadSession(
  client: Client,
  resource: SyncResource,
  opts: LoadOpts,
  sessionOpts: { close: boolean },
): LoadSession {
  let finished = false;
  const close = async () => {
    if (!sessionOpts.close) return;
    await client.close().catch(() => undefined);
  };
  return {
    method: 'bulk API',
    async writeBatch(rows) {
      const rowsWritten = await writeEsRowsOn(client, resource, rows, opts.signal, false);
      return { rowsWritten };
    },
    async finish() {
      if (finished) return;
      finished = true;
      await client.indices.refresh({ index: resource.name }).catch(() => undefined);
      await close();
    },
    async abort() {
      if (finished) return;
      finished = true;
      await close();
    },
  };
}

/**
 * Elasticsearch / OpenSearch adapter. Each index is a syncable resource.
 */
export const elasticsearchAdapter: DbAdapter = {
  id: 'elasticsearch',
  label: 'Elasticsearch / OpenSearch',
  family: 'search',
  defaultPort: 9200,

  async test(cfg) {
    const client = clientOf(cfg);
    await client.ping();
    await client.close();
  },

  async introspect(cfg) {
    const client = clientOf(cfg);
    const stats = await client.indices.stats({ metric: ['docs', 'store'] });
    await client.close();
    const indices = stats.indices ?? {};
    return Object.entries(indices)
      .filter(([name]) => !name.startsWith('.'))
      .map(([name, info]) => ({
        kind: 'index' as const,
        schema: 'default',
        name,
        rows: Number(info.primaries?.docs?.count ?? 0),
        sizeBytes: Number(info.primaries?.store?.size_in_bytes ?? 0),
      }));
  },

  async *streamRows(cfg, resource, opts?: StreamOpts) {
    const client = clientOf(cfg);
    try {
      yield* streamEsDocs(client, resource, opts?.signal);
    } finally {
      await client.close();
    }
  },

  async prepareTarget(cfg, resource, opts: PrepareOpts) {
    const client = clientOf(cfg);
    try {
      await prepareEsTargetOn(client, resource, opts);
    } finally {
      await client.close();
    }
  },

  async writeRows(cfg, resource, rows, opts?: WriteOpts) {
    if (!rows.length) return { rowsWritten: 0 };
    const client = clientOf(cfg);
    try {
      const rowsWritten = await writeEsRowsOn(client, resource, rows, opts?.signal, true);
      return { rowsWritten };
    } finally {
      await client.close();
    }
  },

  async beginLoad(cfg, resource, opts: LoadOpts) {
    const client = clientOf(cfg);
    return openEsLoadSession(client, resource, opts, { close: true });
  },

  async beginSourceJob(cfg, opts) {
    const client = clientOf(cfg);
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await client.close().catch(() => undefined);
    };
    return {
      streamRows: (resource, streamOpts) => streamEsDocs(client, resource, streamOpts?.signal ?? opts?.signal),
      finish: close,
      abort: close,
    };
  },

  async beginTargetJob(cfg, opts) {
    const client = clientOf(cfg);
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await client.close().catch(() => undefined);
    };
    return {
      prepareTarget: (resource, prepareOpts) => prepareEsTargetOn(client, resource, prepareOpts),
      async writePacked(batches: PackedWrite[]) {
        const results: PackedWriteResult[] = [];
        for (const batch of batches) {
          try {
            const rowsWritten = await writeEsRowsOn(client, batch.resource, batch.rows, opts.signal, true);
            results.push({ resource: batch.resource, rowsWritten });
          } catch (error) {
            if (opts.signal?.aborted || isAbortError(error)) throw error;
            const message = error instanceof Error ? error.message : String(error);
            results.push({ resource: batch.resource, rowsWritten: 0, error: message });
            if (!opts.continueOnError) throw error;
          }
        }
        return results;
      },
      async beginLoad(resource, loadOpts) {
        return openEsLoadSession(client, resource, loadOpts, { close: false });
      },
      finish: close,
      abort: close,
    };
  },
};
