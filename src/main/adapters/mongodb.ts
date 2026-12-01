import { MongoClient, type Document } from 'mongodb';
import type { ConnectionConfig, SyncResource } from '@shared/types';
import { assertDatabaseName } from '@shared/uri';
import { hostOf, portOf } from './config';
import {
  isAbortError,
  raceAbort,
  throwIfAborted,
  toJsonValue,
  type DbAdapter,
  type LoadOpts,
  type LoadSession,
  type PackedWrite,
  type PackedWriteResult,
  type PrepareOpts,
  type StreamOpts,
  type WriteOpts,
} from './types';

const MONGO_CURSOR_BATCH = 5_000;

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
 * Streams documents from an open MongoClient with a large cursor batch size.
 *
 * @param client - Connected MongoClient.
 * @param dbName - Database name.
 * @param resource - Collection resource.
 * @param signal - Optional abort signal.
 * @returns Flattened JSON-safe documents.
 */
async function* streamMongoDocs(
  client: MongoClient,
  dbName: string,
  resource: SyncResource,
  signal?: AbortSignal,
): AsyncGenerator<Record<string, unknown>> {
  throwIfAborted(signal);
  const cursor = client.db(dbName).collection(resource.name).find({}).batchSize(MONGO_CURSOR_BATCH);
  const onAbort = () => void cursor.close().catch(() => undefined);
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    while (true) {
      throwIfAborted(signal);
      const doc = await raceAbort(cursor.next(), signal);
      if (doc == null) break;
      yield flattenDoc(doc);
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await cursor.close().catch(() => undefined);
  }
}

/**
 * Prepares a MongoDB collection on an open client.
 *
 * @param client - Connected MongoClient.
 * @param dbName - Database name.
 * @param resource - Collection resource.
 * @param opts - Prepare flags.
 */
async function prepareMongoTargetOn(
  client: MongoClient,
  dbName: string,
  resource: SyncResource,
  opts: PrepareOpts,
): Promise<void> {
  const col = client.db(dbName).collection(resource.name);
  if (opts.dropExisting) {
    await col.drop().catch(() => undefined);
  }
  await client.db(dbName).createCollection(resource.name).catch(() => undefined);
}

/**
 * Inserts documents via unordered bulk insertMany on an open MongoClient.
 *
 * @param client - Connected MongoClient.
 * @param dbName - Database name.
 * @param resource - Collection resource.
 * @param rows - Mapped records to insert.
 * @param signal - Optional abort signal.
 * @returns Inserted count.
 */
async function writeMongoRowsOn(
  client: MongoClient,
  dbName: string,
  resource: SyncResource,
  rows: Record<string, unknown>[],
  signal?: AbortSignal,
): Promise<number> {
  if (!rows.length) return 0;
  throwIfAborted(signal);
  const docs = rows.map(toDoc);
  await client.db(dbName).collection(resource.name).insertMany(docs, { ordered: false });
  return rows.length;
}

/**
 * Opens a per-collection load session on an already-connected MongoClient.
 *
 * @param client - Connected MongoClient.
 * @param dbName - Database name.
 * @param resource - Collection resource.
 * @param opts - Load options.
 * @param sessionOpts - Whether `finish`/`abort` owns the client socket.
 * @returns Load session reusing one connection across batches.
 */
function openMongoLoadSession(
  client: MongoClient,
  dbName: string,
  resource: SyncResource,
  opts: LoadOpts,
  sessionOpts: { close: boolean },
): LoadSession {
  let closed = false;
  const close = async (force = false) => {
    if (closed || !sessionOpts.close) return;
    closed = true;
    await client.close(force).catch(() => undefined);
  };
  return {
    method: 'bulk insertMany',
    async writeBatch(rows) {
      const rowsWritten = await writeMongoRowsOn(client, dbName, resource, rows, opts.signal);
      return { rowsWritten };
    },
    finish: () => close(false),
    abort: () => close(true),
  };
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
      yield* streamMongoDocs(client, dbName, resource, opts?.signal);
    } finally {
      await client.close();
    }
  },

  async prepareTarget(cfg, resource, opts: PrepareOpts) {
    const { client, dbName } = await connect(cfg);
    try {
      await prepareMongoTargetOn(client, dbName, resource, opts);
    } finally {
      await client.close();
    }
  },

  async writeRows(cfg, resource, rows, opts?: WriteOpts) {
    if (!rows.length) return { rowsWritten: 0 };
    const { client, dbName } = await connect(cfg);
    try {
      const rowsWritten = await writeMongoRowsOn(client, dbName, resource, rows, opts?.signal);
      return { rowsWritten };
    } finally {
      await client.close();
    }
  },

  async beginLoad(cfg, resource, opts: LoadOpts) {
    const { client, dbName } = await connect(cfg);
    return openMongoLoadSession(client, dbName, resource, opts, { close: true });
  },

  async beginSourceJob(cfg, opts) {
    const { client, dbName } = await connect(cfg);
    let closed = false;
    const close = async (force = false) => {
      if (closed) return;
      closed = true;
      await client.close(force).catch(() => undefined);
    };
    return {
      streamRows: (resource, streamOpts) => streamMongoDocs(client, dbName, resource, streamOpts?.signal ?? opts?.signal),
      finish: () => close(false),
      abort: () => close(true),
    };
  },

  async beginTargetJob(cfg, opts) {
    const { client, dbName } = await connect(cfg);
    let closed = false;
    const close = async (force = false) => {
      if (closed) return;
      closed = true;
      await client.close(force).catch(() => undefined);
    };
    return {
      prepareTarget: (resource, prepareOpts) => prepareMongoTargetOn(client, dbName, resource, prepareOpts),
      async writePacked(batches: PackedWrite[]) {
        const results: PackedWriteResult[] = [];
        for (const batch of batches) {
          try {
            const rowsWritten = await writeMongoRowsOn(client, dbName, batch.resource, batch.rows, opts.signal);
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
        return openMongoLoadSession(client, dbName, resource, loadOpts, { close: false });
      },
      finish: () => close(false),
      abort: () => close(true),
    };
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
