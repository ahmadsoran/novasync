import { BrowserWindow } from 'electron';
import type {
  ColumnOrField,
  Connection,
  ConnectionConfig,
  SyncDone,
  SyncJobOptions,
  SyncProgress,
  SyncResource,
  TermLine,
} from '@shared/types';
import { redactUri } from '@shared/engines';
import { assertDatabaseName, makeConnectionId, replaceUriDatabase } from '@shared/uri';
import { getAdapter } from '../adapters/registry';
import { toConfig, withDatabase } from '../adapters/config';
import type { DbAdapter } from '../adapters/types';
import { loadConnections, saveConnections } from '../store/connections';
import { copySecrets } from '../store/secrets';
import { columnsFromRows, isSqlEngine, mapRow } from './mapper';

const BATCH = 200;

let active: AbortController | null = null;

/**
 * Cancels the in-flight sync job, if any.
 */
export function cancelSync(): void {
  active?.abort();
}

/**
 * Runs a cloud→local sync job and streams log lines plus row-copy progress
 * to the renderer. Progress percent is copied/remaining rows, not log count.
 *
 * @param userDataPath - Electron userData path.
 * @param connections - Saved connections (without needing secrets on the object).
 * @param options - Job options from the sync modal.
 * @param sender - BrowserWindow that opened the modal.
 * @returns Final sync result.
 */
export async function runSync(
  userDataPath: string,
  connections: Connection[],
  options: SyncJobOptions,
  sender: BrowserWindow,
): Promise<SyncDone> {
  if (active) {
    return { ok: false, error: 'A sync is already running', resourcesSynced: 0, rowsCopied: 0 };
  }

  const source = connections.find((c) => c.id === options.sourceId);
  const target = connections.find((c) => c.id === options.targetId);
  if (!source || !target) {
    return { ok: false, error: 'Source or target connection is missing', resourcesSynced: 0, rowsCopied: 0 };
  }

  const controller = new AbortController();
  active = controller;
  const signal = controller.signal;
  let resourcesSynced = 0;
  let rowsCopied = 0;

  const log = (text: string, tone: TermLine['tone'] = 'default') => {
    if (!sender.isDestroyed()) {
      sender.webContents.send('sync:log', { text, tone } satisfies TermLine);
    }
  };

  try {
    const srcAdapter = getAdapter(source.engine);
    const tgtAdapter = getAdapter(target.engine);
    const srcCfg = toConfig(userDataPath, source);
    let tgtCfg = toConfig(userDataPath, target);
    let cloneName = '';

    log(`$ novasync sync --source ${source.id} --target ${target.id}`, 'cmd');
    log(`novasync 0.1.0 · ${source.engine} → ${target.engine}`, 'muted');
    log('');
    log('→ opening source connection');
    log(`  ${redactUri(source.engine, source.username, source.host, source.port, source.database, source.ssl)}`, 'muted');
    await srcAdapter.test(srcCfg);
    log(`● source ready (${srcAdapter.label})`, 'success');

    if (options.clone) {
      if (!tgtAdapter.ensureDatabase) {
        throw new Error(`${tgtAdapter.label} cannot create a database on the server`);
      }
      cloneName = assertDatabaseName(options.cloneDatabase ?? '');
      log(`→ creating database ${cloneName} on local server (if missing)`);
      await tgtAdapter.ensureDatabase(tgtCfg, cloneName);
      tgtCfg = withDatabase(tgtCfg, cloneName);
      log(`● database ready (${cloneName})`, 'success');
    }

    log('→ opening target connection');
    log(`  ${redactUri(target.engine, target.username, target.host, target.port, tgtCfg.database, target.ssl)}`, 'muted');
    await tgtAdapter.test(tgtCfg);
    log(`● target ready (${tgtAdapter.label})`, 'success');
    log('');
    // Redis has no tables to drop — Clear data is a single FLUSHDB on the selected DB.
    if (options.dropExisting && tgtAdapter.clearData) {
      if (target.kind !== 'local') {
        throw new Error('Clear data is only allowed on a local Redis target');
      }
      log('! clearing Redis data (FLUSHDB on selected DB)', 'warn');
      await tgtAdapter.clearData(tgtCfg);
    } else if (options.dropExisting) {
      log('! existing target objects will be dropped and recreated', 'warn');
    }
    if (source.engine === target.engine && srcAdapter.cloneResource) {
      log('→ same engine — native DDL (SHOW CREATE TABLE) + batched INSERT', 'muted');
    } else if (source.engine !== target.engine) {
      log(`! heterogeneous sync — rows pass through a JSON mapper`, 'warn');
    }
    log(`→ transferring ${options.resources.length} object${options.resources.length === 1 ? '' : 's'}`);
    log('');

    const total = options.resources.length;
    const sameEngine = source.engine === target.engine;
    // Job totals start from introspected row counts; COUNT(*) / actual writes refine them.
    const job: JobProgress = {
      completedRows: 0,
      expectedRows: options.resources.reduce((sum, spec) => sum + (spec.rows ?? 0), 0),
      estimates: options.resources.map((spec) => spec.rows ?? 0),
    };
    for (let i = 0; i < total; i += 1) {
      if (signal.aborted) throw abortError();
      const spec = options.resources[i];
      const resource: SyncResource = {
        kind: spec.kind,
        schema: spec.schema,
        name: spec.name,
        rows: spec.rows,
        sizeBytes: spec.sizeBytes,
      };
      const label = resource.schema ? `${resource.schema}.${resource.name}` : resource.name;
      const n = String(i + 1).padStart(2, '0');
      const tot = String(total).padStart(2, '0');
      log(`[${n}/${tot}] ${label}`);
      sendJobProgress(sender, job, { resource: label, index: i, total, copied: 0, rowsTotal: resource.rows });

      try {
        const copied = await syncOneResource({
          srcAdapter,
          tgtAdapter,
          srcCfg,
          tgtCfg,
          resource,
          options,
          sameEngine,
          signal,
          sender,
          label,
          index: i,
          total,
          job,
        });
        rowsCopied += copied;
        resourcesSynced += 1;
        // Replace this table's estimate with actual writes so remaining stays honest.
        const previous = job.estimates[i] ?? 0;
        job.expectedRows = Math.max(job.completedRows + copied, job.expectedRows - previous + copied);
        job.estimates[i] = copied;
        job.completedRows += copied;
        sendJobProgress(sender, job, { resource: label, index: i, total, copied: 0, rowsTotal: copied });
        log(`        ● copied ${copied.toLocaleString()} rows`, 'success');
      } catch (error) {
        if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
        const message = error instanceof Error ? error.message : String(error);
        if (options.continueOnError) {
          log(`        ✗ ${message}`, 'error');
          log(`        ! continue on error — skip ${label}`, 'warn');
          // Drop the skipped table from remaining so the bar does not stall on failed objects.
          const skipped = job.estimates[i] ?? 0;
          job.expectedRows = Math.max(job.completedRows, job.expectedRows - skipped);
          job.estimates[i] = 0;
          sendJobProgress(sender, job, { resource: label, index: i, total, copied: 0, rowsTotal: 0 });
          continue;
        }
        throw error;
      }
    }

    log('');
    log(`● sync complete — ${resourcesSynced} objects, ${rowsCopied.toLocaleString()} rows`, 'success');
    let clonedConnectionId: string | undefined;
    if (options.clone && cloneName) {
      clonedConnectionId = persistClonedConnection(userDataPath, target, cloneName);
      if (clonedConnectionId) {
        log(`● saved local connection for ${cloneName}`, 'success');
      }
    }
    const done: SyncDone = { ok: true, resourcesSynced, rowsCopied, clonedConnectionId };
    if (!sender.isDestroyed()) sender.webContents.send('sync:done', done);
    return done;
  } catch (error) {
    const cancelled = signal.aborted || (error instanceof Error && error.name === 'AbortError');
    if (cancelled) {
      log('! sync cancelled', 'warn');
      const done: SyncDone = { ok: false, cancelled: true, resourcesSynced, rowsCopied };
      if (!sender.isDestroyed()) sender.webContents.send('sync:done', done);
      return done;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (options.continueOnError) {
      log(`! ${message} (continue on error)`, 'warn');
      const done: SyncDone = { ok: true, error: message, resourcesSynced, rowsCopied };
      if (!sender.isDestroyed()) sender.webContents.send('sync:done', done);
      return done;
    }
    log(`✗ ${message}`, 'error');
    const done: SyncDone = { ok: false, error: message, resourcesSynced, rowsCopied };
    if (!sender.isDestroyed()) sender.webContents.send('sync:done', done);
    return done;
  } finally {
    active = null;
  }
}

/**
 * Inputs for copying one resource (native clone or JSON-mapper path).
 */
type SyncOneArgs = {
  srcAdapter: DbAdapter;
  tgtAdapter: DbAdapter;
  srcCfg: ConnectionConfig;
  tgtCfg: ConnectionConfig;
  resource: SyncResource;
  options: SyncJobOptions;
  sameEngine: boolean;
  signal: AbortSignal;
  sender: BrowserWindow;
  label: string;
  index: number;
  total: number;
  job: JobProgress;
};

/**
 * Mutable job-level row accounting used to drive overall copy percent.
 */
type JobProgress = {
  /** Rows already written for finished resources. */
  completedRows: number;
  /** Expected rows for the whole job. */
  expectedRows: number;
  /** Per-resource expected counts, refined as COUNT(*) / actual writes arrive. */
  estimates: number[];
};

/**
 * Pushes overall copy progress to the renderer. Percent stays under 100% until
 * `sync:done` so a finished log line cannot fill the bar while tables remain.
 *
 * @param sender - Window that opened the sync view.
 * @param job - Shared job totals (mutated when a better COUNT is known).
 * @param args - Current resource and rows written so far for it.
 */
function sendJobProgress(
  sender: BrowserWindow,
  job: JobProgress,
  args: { resource: string; index: number; total: number; copied: number; rowsTotal?: number },
): void {
  if (sender.isDestroyed()) return;
  const { resource, index, total, copied, rowsTotal } = args;
  const estimate = job.estimates[index] ?? 0;
  // Prefer COUNT(*) / live totals over stale introspection estimates.
  if (typeof rowsTotal === 'number' && rowsTotal >= 0 && rowsTotal !== estimate) {
    job.expectedRows = Math.max(0, job.expectedRows - estimate + rowsTotal);
    job.estimates[index] = rowsTotal;
  }
  const jobRowsCopied = job.completedRows + copied;
  if (jobRowsCopied > job.expectedRows) {
    job.expectedRows = jobRowsCopied;
  }
  const fraction =
    job.expectedRows > 0
      ? jobRowsCopied / job.expectedRows
      : (index + (rowsTotal && rowsTotal > 0 ? Math.min(1, copied / rowsTotal) : 0)) / Math.max(total, 1);
  const percent = Math.min(99, Math.max(0, fraction * 100));
  const remaining = Math.max(0, job.expectedRows - jobRowsCopied);
  sender.webContents.send('sync:progress', {
    resource,
    index,
    total,
    rowsCopied: copied,
    rowsTotal,
    jobRowsCopied,
    jobRowsTotal: job.expectedRows,
    remaining,
    percent,
  } satisfies SyncProgress);
}

/**
 * Syncs a single table/collection. Same-engine MySQL uses SHOW CREATE TABLE
 * (same algorithm as the snb-sync Go CLI). Other pairs use the JSON row mapper.
 *
 * @param args - Adapters, configs, resource, and progress context.
 * @returns Number of rows copied for this resource.
 */
async function syncOneResource(args: SyncOneArgs): Promise<number> {
  const {
    srcAdapter,
    tgtAdapter,
    srcCfg,
    tgtCfg,
    resource,
    options,
    sameEngine,
    signal,
    sender,
    label,
    index,
    total,
    job,
  } = args;

  /**
   * Reports current-table writes as part of the overall job percent.
   *
   * @param copied - Rows written for this resource so far.
   * @param rowsTotal - Expected rows for this resource, when known.
   */
  const reportProgress = (copied: number, rowsTotal?: number) => {
    sendJobProgress(sender, job, { resource: label, index, total, copied, rowsTotal });
  };

  // Native clone keeps types, indexes, auto_increment, and enums that reconstructed DDL drops.
  if (sameEngine && srcAdapter.cloneResource) {
    const stats = await srcAdapter.cloneResource(srcCfg, tgtCfg, resource, {
      dropExisting: options.dropExisting,
      disableFk: options.disableFk,
      includeSchema: options.includeSchema,
      signal,
      onProgress: (copied, rowsTotal) => reportProgress(copied, rowsTotal),
    });
    return stats.rowsWritten;
  }

  let columns: ColumnOrField[] | undefined;
  if (options.includeSchema && srcAdapter.readSchema) {
    try {
      columns = await srcAdapter.readSchema(srcCfg, resource);
    } catch {
      columns = undefined;
    }
  }

  const sample: Record<string, unknown>[] = [];
  const pending: Record<string, unknown>[] = [];
  let copied = 0;

  const flush = async () => {
    if (!pending.length) return;
    await tgtAdapter.writeRows(tgtCfg, resource, pending.splice(0, pending.length), {
      signal,
      disableFk: options.disableFk,
    });
  };

  let prepared = false;
  for await (const row of srcAdapter.streamRows(srcCfg, resource, { signal })) {
    if (signal.aborted) throw abortError();
    const mapped = mapRow(row, isSqlEngine(tgtAdapter.id));
    if (sample.length < 20) sample.push(mapped);
    if (!prepared) {
      const inferred =
        columns && columns.length ? columns : columnsFromRows(sample.length ? sample : [mapped], tgtAdapter.id);
      await tgtAdapter.prepareTarget(tgtCfg, resource, {
        dropExisting: options.dropExisting,
        disableFk: options.disableFk,
        includeSchema: options.includeSchema,
        columns: inferred,
      });
      prepared = true;
    }
    pending.push(mapped);
    copied += 1;
    if (pending.length >= BATCH) {
      await flush();
      reportProgress(copied, resource.rows);
    }
  }
  if (!prepared) {
    await tgtAdapter.prepareTarget(tgtCfg, resource, {
      dropExisting: options.dropExisting,
      disableFk: options.disableFk,
      includeSchema: options.includeSchema,
      columns: columns ?? [],
    });
  }
  await flush();
  reportProgress(copied, resource.rows);
  return copied;
}

/**
 * Builds a named abort error.
 *
 * @returns AbortError instance.
 */
function abortError(): Error {
  const err = new Error('Sync cancelled');
  err.name = 'AbortError';
  return err;
}

/**
 * Saves (or reuses) a local connection pointing at the cloned catalog.
 *
 * @param userDataPath - Electron userData path.
 * @param server - Local server connection used as the clone host.
 * @param database - Newly created catalog name.
 * @returns Connection id of the cloned target, or undefined when nothing was written.
 */
function persistClonedConnection(
  userDataPath: string,
  server: Connection,
  database: string,
): string | undefined {
  const connections = loadConnections(userDataPath);
  const existing = connections.find(
    (c) =>
      c.kind === 'local' &&
      c.engine === server.engine &&
      c.host === server.host &&
      c.port === server.port &&
      c.database === database,
  );
  if (existing) {
    return existing.id;
  }
  const id = makeConnectionId(database);
  const cloned: Connection = {
    id,
    name: database,
    kind: 'local',
    engine: server.engine,
    host: server.host,
    port: server.port,
    database,
    username: server.username,
    ssl: server.ssl,
    status: 'idle',
    provider: server.provider,
    uri: server.uri ? replaceUriDatabase(server.uri, database) : undefined,
    filePath: server.filePath,
    authDatabase: server.authDatabase,
    folderId: server.folderId,
    tables: [],
  };
  saveConnections(userDataPath, [...connections, cloned]);
  copySecrets(userDataPath, server.id, id);
  return id;
}
