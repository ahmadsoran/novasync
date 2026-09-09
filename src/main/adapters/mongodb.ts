import { MongoClient, type Document } from 'mongodb';
import type { ConnectionConfig } from '@shared/types';
import { assertDatabaseName } from '@shared/uri';
import { hostOf, portOf } from './config';
import { throwIfAborted, toJsonValue, type DbAdapter, type PrepareOpts, type StreamOpts, type WriteOpts } from './types';

/**
 * Builds a MongoClient from config, supporting URI or discrete fields.
 *
 * @param cfg - Runtime connection config.
 * @returns Connected MongoClient plus database name.
 */
async function connect(cfg: ConnectionConfig): Promise<{ client: MongoClient; dbName: string }> {
  const uri =
    cfg.uri ||
    (() => {
      const auth =
        cfg.username && cfg.password
          ? `${encodeURIComponent(cfg.username)}:${encodeURIComponent(cfg.password)}@`
          : cfg.username
            ? `${encodeURIComponent(cfg.username)}@`
            : '';
      const ssl = cfg.ssl ? '?tls=true' : '';
      return `mongodb://${auth}${hostOf(cfg)}:${portOf(cfg, 27017)}${ssl}`;
    })();
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  await client.connect();
  const dbName = cfg.database || client.options.dbName || 'test';
  return { client, dbName };
}

/**
 * MongoDB adapter for Atlas and local servers.
 */
export const mongodbAdapter: DbAdapter = {
  id: 'mongodb',
  label: 'MongoDB',
  family: 'document',
  defaultPort: 27017,

  async test(cfg) {
    const { client } = await connect(cfg);
    await client.db().command({ ping: 1 });
    await client.close();
  },

  async introspect(cfg) {
    const { client, dbName } = await connect(cfg);
    const db = client.db(dbName);
    const collections = await db.listCollections().toArray();
    const resources = [];
    for (const col of collections) {
      const count = await db.collection(col.name).estimatedDocumentCount();
      resources.push({
        kind: 'collection' as const,
        schema: dbName,
        name: col.name,
        rows: count,
      });
    }
    await client.close();
    return resources;
  },

  async *streamRows(cfg, resource, opts?: StreamOpts) {
    const { client, dbName } = await connect(cfg);
    try {
      const cursor = client.db(dbName).collection(resource.name).find({});
      for await (const doc of cursor) {
        throwIfAborted(opts?.signal);
        yield flattenDoc(doc);
      }
    } finally {
      await client.close();
    }
  },

  async prepareTarget(cfg, resource, opts: PrepareOpts) {
    const { client, dbName } = await connect(cfg);
    try {
      const col = client.db(dbName).collection(resource.name);
      if (opts.dropExisting) {
        await col.drop().catch(() => undefined);
      }
      await client.db(dbName).createCollection(resource.name).catch(() => undefined);
    } finally {
      await client.close();
    }
  },

  async writeRows(cfg, resource, rows, opts?: WriteOpts) {
    if (!rows.length) return { rowsWritten: 0 };
    throwIfAborted(opts?.signal);
    const { client, dbName } = await connect(cfg);
    try {
      const docs = rows.map(toDoc);
      await client.db(dbName).collection(resource.name).insertMany(docs, { ordered: false });
      return { rowsWritten: rows.length };
    } finally {
      await client.close();
    }
  },

  async listDatabases(cfg) {
    const { client } = await connect(cfg);
    try {
      const { databases } = await client.db('admin').admin().listDatabases();
      return databases.map((db) => db.name);
    } finally {
      await client.close();
    }
  },

  async ensureDatabase(cfg, name) {
    // MongoDB creates the catalog on first write; validate the name only.
    assertDatabaseName(name);
    void cfg;
  },
};

/**
 * Converts a Mongo document into a JSON-safe record.
 *
 * @param doc - Native Mongo document.
 * @returns Plain object with ObjectId stringified.
 */
function flattenDoc(doc: Document): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc)) {
    if (v && typeof v === 'object' && typeof (v as { toHexString?: () => string }).toHexString === 'function') {
      out[k] = String(v);
    } else {
      out[k] = toJsonValue(v);
    }
  }
  return out;
}

/**
 * Converts a JSON record back into a Mongo document.
 *
 * @param row - Mapper record.
 * @returns Insertable document.
 */
function toDoc(row: Record<string, unknown>): Document {
  const doc: Document = { ...row };
  if (doc._id === undefined) {
    delete doc._id;
  }
  return doc;
}
