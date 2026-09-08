import { Client } from '@elastic/elasticsearch';
import type { ConnectionConfig } from '@shared/types';
import { hostOf, portOf } from './config';
import { throwIfAborted, type DbAdapter, type PrepareOpts, type StreamOpts, type WriteOpts } from './types';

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
      let scrollId: string | undefined;
      const first = await client.search({
        index: resource.name,
        scroll: '1m',
        size: 200,
        body: { query: { match_all: {} } },
      });
      scrollId = first._scroll_id;
      let hits = first.hits.hits;
      while (hits.length) {
        for (const hit of hits) {
          throwIfAborted(opts?.signal);
          yield { _id: hit._id, ...(hit._source as Record<string, unknown>) };
        }
        if (!scrollId) break;
        const next = await client.scroll({ scroll_id: scrollId, scroll: '1m' });
        scrollId = next._scroll_id;
        hits = next.hits.hits;
      }
      if (scrollId) {
        await client.clearScroll({ scroll_id: scrollId }).catch(() => undefined);
      }
    } finally {
      await client.close();
    }
  },

  async prepareTarget(cfg, resource, opts: PrepareOpts) {
    const client = clientOf(cfg);
    try {
      const exists = await client.indices.exists({ index: resource.name });
      if (opts.dropExisting && exists) {
        await client.indices.delete({ index: resource.name });
      }
      const still = await client.indices.exists({ index: resource.name });
      if (!still) {
        await client.indices.create({ index: resource.name });
      }
    } finally {
      await client.close();
    }
  },

  async writeRows(cfg, resource, rows, opts?: WriteOpts) {
    if (!rows.length) return { rowsWritten: 0 };
    throwIfAborted(opts?.signal);
    const client = clientOf(cfg);
    try {
      const operations = rows.flatMap((row) => {
        const { _id, ...source } = row;
        return [{ index: { _index: resource.name, _id: _id ? String(_id) : undefined } }, source];
      });
      await client.bulk({ refresh: true, operations });
      return { rowsWritten: rows.length };
    } finally {
      await client.close();
    }
  },
};
