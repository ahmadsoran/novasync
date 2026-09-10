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
import {
  abortError,
  throwIfAborted,
  type CloneJobOpts,
  type CloneJobSession,
  type DbAdapter,
  type LoadSession,
  type PackedWrite,
  type SourceJobSession,
  type TargetJobSession,
  type WriteOpts,
} from '../adapters/types';
import { loadConnections, saveConnections } from '../store/connections';
import { copySecrets } from '../store/secrets';
import { columnsFromRows, isSqlEngine, mapRow } from './mapper';
import { collectUpTo, isSmallTable, prependRows, runCopyPipeline, TablePack, WRITE_BATCH } from './pipeline';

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
      log('→ same engine — native DDL + bulk load (COPY / LOAD DATA / streamed INSERT)', 'muted');
    } else if (source.engine !== target.engine) {
      log(`! heterogeneous sync — rows pass through a JSON mapper`, 'warn');
    }
    log(`→ transferring ${options.resources.length} object${options.resources.length === 1 ? '' : 's'}`);
    log('');

    const total = options.resources.length;
    const sameEngine = source.engine === target.engine;
    const jobOpts: CloneJobOpts = {
      dropExisting: options.dropExisting,
      disableFk: options.disableFk,
      includeSchema: options.includeSchema,
      signal,
      continueOnError: options.continueOnError,
    };
    // Shared sockets for the whole job: clone pair, or mapper source/target sessions.
    let cloneJob: CloneJobSession | undefined;
    let srcJob: SourceJobSession | undefined;
    let tgtJob: TargetJobSession | undefined;
    if (sameEngine && srcAdapter.beginCloneJob) {
      cloneJob = await srcAdapter.beginCloneJob(srcCfg, tgtCfg, jobOpts);
      log(`→ job session — ${cloneJob.packMethod} for small tables, ${cloneJob.largeMethod} for large`, 'muted');
    } else {
      srcJob = srcAdapter.beginSourceJob ? await srcAdapter.beginSourceJob(srcCfg, { signal }) : undefined;
      tgtJob = tgtAdapter.beginTargetJob ? await tgtAdapter.beginTargetJob(tgtCfg, jobOpts) : undefined;
      if (srcJob || tgtJob) {
        log('→ job session — reuse connections; pack tables under 5k rows', 'muted');
      }
    }
    // Job totals start from introspected row counts; COUNT(*) / actual writes refine them.
    const job: JobProgress = {
      completedRows: 0,
      expectedRows: options.resources.reduce((sum, spec) => sum + (spec.rows ?? 0), 0),
      estimates: options.resources.map((spec) => spec.rows ?? 0),
    };
    const pack = new TablePack();
    const indexByKey = new Map<string, number>();

    /**
     * Writes buffered small-table groups and records per-table progress.
     *
     * @param writePacked - Clone or mapper packed writer.
     * @param method - Log label for this flush.
     */
    const flushPack = async (
      writePacked: CloneJobSession['writePacked'],
      method: string,
      groups?: PackedWrite[],
    ) => {
      const toWrite = groups ?? pack.take();
      if (!toWrite.length) return;
      const tableCount = toWrite.length;
      const rowCount = toWrite.reduce((sum, g) => sum + g.rows.length, 0);
      log(`        → ${method} (${tableCount} table${tableCount === 1 ? '' : 's'}, ${rowCount.toLocaleString()} rows)`, 'muted');
      const results = await writePacked(toWrite);
      const ok = results.filter((r) => !r.error).map((r) => r.resource);
      if (ok.length) await cloneJob?.finalizeTables?.(ok);
      for (const result of results) {
        const key = resourceKey(result.resource);
        const i = indexByKey.get(key) ?? 0;
        const resultLabel = resourceLabel(result.resource);
        if (result.error) {
          log(`        ✗ ${resultLabel}: ${result.error}`, 'error');
          if (options.continueOnError) {
            log(`        ! continue on error — skip ${resultLabel}`, 'warn');
            skipResource(job, sender, { label: resultLabel, index: i, total });
            continue;
          }
          throw new Error(result.error);
        }
        completeResource(job, sender, { label: resultLabel, index: i, total, copied: result.rowsWritten });
        rowsCopied += result.rowsWritten;
        resourcesSynced += 1;
        log(`        ● copied ${result.rowsWritten.toLocaleString()} rows`, 'success');
      }
    };

    try {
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
        const label = resourceLabel(resource);
        indexByKey.set(resourceKey(resource), i);
        const n = String(i + 1).padStart(2, '0');
        const tot = String(total).padStart(2, '0');
        log(`[${n}/${tot}] ${label}`);
        sendJobProgress(sender, job, { resource: label, index: i, total, copied: 0, rowsTotal: resource.rows });

        try {
          const writer: { writePacked: CloneJobSession['writePacked']; method: string } | undefined = cloneJob
            ? { writePacked: (batches) => cloneJob.writePacked(batches), method: cloneJob.packMethod }
            : tgtJob
              ? { writePacked: (batches) => tgtJob.writePacked(batches), method: 'packed INSERT' }
              : undefined;

          if (cloneJob && writer) {
            const copied = await syncCloneResource({
              session: cloneJob,
              pack,
              flushPack: (groups) => flushPack(writer.writePacked, writer.method, groups),
              resource,
              signal,
              sender,
              label,
              index: i,
              total,
              job,
              log,
            });
            if (copied != null) {
              rowsCopied += copied;
              resourcesSynced += 1;
              completeResource(job, sender, { label, index: i, total, copied });
              log(`        ● copied ${copied.toLocaleString()} rows`, 'success');
            }
            continue;
          }

          if (writer && (srcJob || tgtJob) && isSmallTable(resource)) {
            const copied = await syncMapperSmall({
              srcAdapter,
              tgtAdapter,
              srcCfg,
              tgtCfg,
              srcJob,
              tgtJob,
              pack,
              flushPack: (groups) => flushPack(writer.writePacked, writer.method, groups),
              resource,
              options,
              signal,
              sender,
              label,
              index: i,
              total,
              job,
              log,
            });
            if (copied != null) {
              rowsCopied += copied;
              resourcesSynced += 1;
              completeResource(job, sender, { label, index: i, total, copied });
              log(`        ● copied ${copied.toLocaleString()} rows`, 'success');
            }
            continue;
          }

          if (writer) await flushPack(writer.writePacked, writer.method);

          const copied = await syncOneResource({
            srcAdapter,
            tgtAdapter,
            srcCfg,
            tgtCfg,
            srcJob,
            tgtJob,
            resource,
            options,
            sameEngine,
            signal,
            sender,
            label,
            index: i,
            total,
            job,
            log,
          });
          rowsCopied += copied;
          resourcesSynced += 1;
          completeResource(job, sender, { label, index: i, total, copied });
          log(`        ● copied ${copied.toLocaleString()} rows`, 'success');
        } catch (error) {
          if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
          const message = error instanceof Error ? error.message : String(error);
          if (options.continueOnError) {
            log(`        ✗ ${message}`, 'error');
            log(`        ! continue on error — skip ${label}`, 'warn');
            skipResource(job, sender, { label, index: i, total });
            continue;
          }
          throw error;
        }
      }

      const endWriter: { writePacked: CloneJobSession['writePacked']; method: string } | undefined = cloneJob
        ? { writePacked: (batches) => cloneJob.writePacked(batches), method: cloneJob.packMethod }
        : tgtJob
          ? { writePacked: (batches) => tgtJob.writePacked(batches), method: 'packed INSERT' }
          : undefined;
      if (endWriter) await flushPack(endWriter.writePacked, endWriter.method);

      if (cloneJob) await cloneJob.finish();
      else {
        if (srcJob) await srcJob.finish();
        if (tgtJob) await tgtJob.finish();
      }
    } catch (error) {
      await cloneJob?.abort().catch(() => undefined);
      await srcJob?.abort().catch(() => undefined);
      await tgtJob?.abort().catch(() => undefined);
      throw error;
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
  srcJob?: SourceJobSession;
  tgtJob?: TargetJobSession;
  resource: SyncResource;
  options: SyncJobOptions;
  sameEngine: boolean;
  signal: AbortSignal;
  sender: BrowserWindow;
  label: string;
  index: number;
  total: number;
  job: JobProgress;
  log: (text: string, tone?: TermLine['tone']) => void;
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
 * Stable key for matching packed writes back to job progress indexes.
 *
 * @param resource - Table or collection.
 * @returns schema.name or name.
 */
function resourceKey(resource: SyncResource): string {
  return resource.schema ? `${resource.schema}.${resource.name}` : resource.name;
}

/**
 * Human-readable table label for logs and progress.
 *
 * @param resource - Table or collection.
 * @returns schema.name or name.
 */
function resourceLabel(resource: SyncResource): string {
  return resourceKey(resource);
}

/**
 * Records a successful table copy in job totals and pushes progress.
 *
 * @param job - Shared job totals.
 * @param sender - Window that opened the sync view.
 * @param args - Table identity and actual rows written.
 */
function completeResource(
  job: JobProgress,
  sender: BrowserWindow,
  args: { label: string; index: number; total: number; copied: number },
): void {
  const { label, index, total, copied } = args;
  const previous = job.estimates[index] ?? 0;
  job.expectedRows = Math.max(job.completedRows + copied, job.expectedRows - previous + copied);
  job.estimates[index] = copied;
  job.completedRows += copied;
  sendJobProgress(sender, job, { resource: label, index, total, copied: 0, rowsTotal: copied });
}

/**
 * Drops a skipped table from remaining so the bar does not stall.
 *
 * @param job - Shared job totals.
 * @param sender - Window that opened the sync view.
 * @param args - Table identity.
 */
function skipResource(
  job: JobProgress,
  sender: BrowserWindow,
  args: { label: string; index: number; total: number },
): void {
  const { label, index, total } = args;
  const skipped = job.estimates[index] ?? 0;
  job.expectedRows = Math.max(job.completedRows, job.expectedRows - skipped);
  job.estimates[index] = 0;
  sendJobProgress(sender, job, { resource: label, index, total, copied: 0, rowsTotal: 0 });
}

/**
 * Same-engine copy through a job session. Small tables stay in `pack` until a
 * 5k flush; large tables use native COPY / LOAD DATA on the shared sockets.
 *
 * @param args - Session, pack, and progress context.
 * @returns Rows written immediately, or `null` when the table is still packed.
 */
async function syncCloneResource(args: {
  session: CloneJobSession;
  pack: TablePack;
  flushPack: (groups?: PackedWrite[]) => Promise<void>;
  resource: SyncResource;
  signal: AbortSignal;
  sender: BrowserWindow;
  label: string;
  index: number;
  total: number;
  job: JobProgress;
  log: (text: string, tone?: TermLine['tone']) => void;
}): Promise<number | null> {
  const { session, pack, flushPack, resource, signal, sender, label, index, total, job, log } = args;
  await session.prepareTable(resource);

  if (isSmallTable(resource)) {
    const { rows, rest } = await collectUpTo(session.streamRows(resource), WRITE_BATCH);
    if (!rest) {
      if (!rows.length) {
        await session.finalizeTables?.([resource]);
        return 0;
      }
      const ready = pack.push(resource, rows);
      if (ready) await flushPack(ready);
      return null;
    }
    // Estimate was low — table is actually large. Flush leftovers, then chunk-write.
    await flushPack();
    log(`        → ${session.packMethod}`, 'muted');
    let copied = rows.length;
    await session.writePacked([{ resource, rows }]);
    sendJobProgress(sender, job, { resource: label, index, total, copied, rowsTotal: resource.rows });
    let chunk: Record<string, unknown>[] = [];
    for await (const row of rest) {
      throwIfAborted(signal);
      chunk.push(row);
      if (chunk.length >= WRITE_BATCH) {
        await session.writePacked([{ resource, rows: chunk }]);
        copied += chunk.length;
        sendJobProgress(sender, job, { resource: label, index, total, copied, rowsTotal: resource.rows });
        chunk = [];
      }
    }
    if (chunk.length) {
      await session.writePacked([{ resource, rows: chunk }]);
      copied += chunk.length;
    }
    await session.finalizeTables?.([resource]);
    return copied;
  }

  await flushPack();
  log(`        → ${session.largeMethod}`, 'muted');
  const stats = await session.copyLarge(resource, {
    onProgress: (copied, rowsTotal) => {
      sendJobProgress(sender, job, { resource: label, index, total, copied, rowsTotal });
    },
  });
  return stats.rowsWritten;
}

/**
 * Mapper-path small table: prepare once, buffer rows, pack until 5k.
 *
 * @param args - Adapters/jobs, pack, and resource.
 */
async function syncMapperSmall(args: {
  srcAdapter: DbAdapter;
  tgtAdapter: DbAdapter;
  srcCfg: ConnectionConfig;
  tgtCfg: ConnectionConfig;
  srcJob?: SourceJobSession;
  tgtJob?: TargetJobSession;
  pack: TablePack;
  flushPack: (groups?: PackedWrite[]) => Promise<void>;
  resource: SyncResource;
  options: SyncJobOptions;
  signal: AbortSignal;
  sender: BrowserWindow;
  label: string;
  index: number;
  total: number;
  job: JobProgress;
  log: (text: string, tone?: TermLine['tone']) => void;
}): Promise<number | null> {
  const {
    srcAdapter,
    tgtAdapter,
    srcCfg,
    tgtCfg,
    srcJob,
    tgtJob,
    pack,
    flushPack,
    resource,
    options,
    signal,
    sender,
    label,
    index,
    total,
    job,
    log,
  } = args;

  let columns: ColumnOrField[] | undefined;
  if (options.includeSchema) {
    if (srcJob?.readSchema) {
      try {
        columns = await srcJob.readSchema(resource);
      } catch {
        columns = undefined;
      }
    } else if (srcAdapter.readSchema) {
      try {
        columns = await srcAdapter.readSchema(srcCfg, resource);
      } catch {
        columns = undefined;
      }
    }
  }

  const sqlTarget = isSqlEngine(tgtAdapter.id);
  const raw = srcJob ? srcJob.streamRows(resource, { signal }) : srcAdapter.streamRows(srcCfg, resource, { signal });
  const mapped = mapSourceRows(raw, sqlTarget);
  let source: AsyncIterable<Record<string, unknown>> = mapped;
  const haveSchema = Boolean(columns && columns.length);

  if (!haveSchema && options.includeSchema) {
    const iterator = mapped[Symbol.asyncIterator]();
    const sample: Record<string, unknown>[] = [];
    while (sample.length < 20) {
      const next = await iterator.next();
      if (next.done) break;
      sample.push(next.value);
    }
    columns = sample.length ? columnsFromRows(sample, tgtAdapter.id) : [];
    source = prependRows(sample, iterator);
  }

  const prepareOpts = {
    dropExisting: options.dropExisting,
    disableFk: options.disableFk,
    includeSchema: options.includeSchema,
    columns: columns ?? [],
  };
  if (tgtJob) await tgtJob.prepareTarget(resource, prepareOpts);
  else await tgtAdapter.prepareTarget(tgtCfg, resource, prepareOpts);

  const { rows, rest } = await collectUpTo(source, WRITE_BATCH);
  if (rest) {
    await flushPack();
    log(`        → packed INSERT`, 'muted');
    const writeOpts: WriteOpts = { signal, disableFk: options.disableFk };
    /**
     * Writes one overflow chunk through the job session or a fresh writeRows.
     *
     * @param chunk - Rows sharing this table's schema.
     */
    const writeChunk = async (chunk: Record<string, unknown>[]) => {
      if (!chunk.length) return;
      if (tgtJob) await tgtJob.writePacked([{ resource, rows: chunk }]);
      else await tgtAdapter.writeRows(tgtCfg, resource, chunk, writeOpts);
    };
    let copied = rows.length;
    await writeChunk(rows);
    sendJobProgress(sender, job, { resource: label, index, total, copied, rowsTotal: resource.rows });
    for (const chunk of await drainChunks(rest, WRITE_BATCH)) {
      await writeChunk(chunk);
      copied += chunk.length;
      sendJobProgress(sender, job, { resource: label, index, total, copied, rowsTotal: resource.rows });
    }
    return copied;
  }

  if (!rows.length) return 0;
  const ready = pack.push(resource, rows);
  if (ready) await flushPack(ready);
  return null;
}

/**
 * Drains a leftover iterator into WRITE_BATCH chunks.
 *
 * @param source - Remaining rows after collectUpTo overflow.
 * @param batchSize - Chunk size.
 * @returns Chunks in order (last may be short).
 */
async function drainChunks(source: AsyncIterable<Record<string, unknown>>, batchSize: number): Promise<Record<string, unknown>[][]> {
  const chunks: Record<string, unknown>[][] = [];
  let batch: Record<string, unknown>[] = [];
  for await (const row of source) {
    batch.push(row);
    if (batch.length >= batchSize) {
      chunks.push(batch);
      batch = [];
    }
  }
  if (batch.length) chunks.push(batch);
  return chunks;
}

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
 * Syncs a single table/collection. Same-engine adapters with `cloneResource`
 * use native DDL + bulk load. Other pairs stream through the JSON mapper into
 * a bounded producer-consumer pipeline.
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
    srcJob,
    tgtJob,
    resource,
    options,
    sameEngine,
    signal,
    sender,
    label,
    index,
    total,
    job,
    log,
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
  // Job-session clone is handled by syncCloneResource; this is the one-table fallback.
  if (sameEngine && srcAdapter.cloneResource && !srcAdapter.beginCloneJob) {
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
  if (options.includeSchema) {
    if (srcJob?.readSchema) {
      try {
        columns = await srcJob.readSchema(resource);
      } catch {
        columns = undefined;
      }
    } else if (srcAdapter.readSchema) {
      try {
        columns = await srcAdapter.readSchema(srcCfg, resource);
      } catch {
        columns = undefined;
      }
    }
  }

  const sqlTarget = isSqlEngine(tgtAdapter.id);
  const writeOpts: WriteOpts = { signal, disableFk: options.disableFk };
  const raw = srcJob ? srcJob.streamRows(resource, { signal }) : srcAdapter.streamRows(srcCfg, resource, { signal });
  const mapped = mapSourceRows(raw, sqlTarget);

  let source: AsyncIterable<Record<string, unknown>> = mapped;
  const haveSchema = Boolean(columns && columns.length);

  if (!haveSchema && options.includeSchema) {
    const iterator = mapped[Symbol.asyncIterator]();
    const sample: Record<string, unknown>[] = [];
    while (sample.length < 20) {
      const next = await iterator.next();
      if (next.done) break;
      sample.push(next.value);
    }
    columns = sample.length ? columnsFromRows(sample, tgtAdapter.id) : [];
    source = prependRows(sample, iterator);
  }

  const prepareOpts = {
    dropExisting: options.dropExisting,
    disableFk: options.disableFk,
    includeSchema: options.includeSchema,
    columns: columns ?? [],
  };
  if (tgtJob) await tgtJob.prepareTarget(resource, prepareOpts);
  else await tgtAdapter.prepareTarget(tgtCfg, resource, prepareOpts);

  const session: LoadSession = tgtJob
    ? await tgtJob.beginLoad(resource, { ...writeOpts, columns })
    : tgtAdapter.beginLoad
      ? await tgtAdapter.beginLoad(tgtCfg, resource, { ...writeOpts, columns })
      : writeRowsSession(tgtAdapter, tgtCfg, resource, writeOpts);
  log(`        → ${session.method}`, 'muted');

  try {
    const copied = await runCopyPipeline({
      source,
      writeBatch: (rows) => session.writeBatch(rows),
      onProgress: (n) => reportProgress(n, resource.rows),
      signal,
      batchSize: WRITE_BATCH,
    });
    await session.finish();
    reportProgress(copied, resource.rows);
    return copied;
  } catch (error) {
    await session.abort().catch(() => undefined);
    throw error;
  }
}

/**
 * Maps source rows through the JSON mapper as they stream in.
 *
 * @param rows - Source adapter row stream.
 * @param sqlTarget - Whether nested objects must flatten for SQL columns.
 * @returns Mapped row iterable.
 */
async function* mapSourceRows(
  rows: AsyncIterable<Record<string, unknown>>,
  sqlTarget: boolean,
): AsyncGenerator<Record<string, unknown>> {
  for await (const row of rows) {
    yield mapRow(row, sqlTarget);
  }
}

/**
 * Fallback load session that reconnects per batch via `writeRows`.
 *
 * @param adapter - Target adapter without `beginLoad`.
 * @param cfg - Target config.
 * @param resource - Destination object.
 * @param opts - Write options.
 * @returns Session wrapping `writeRows`.
 */
function writeRowsSession(
  adapter: DbAdapter,
  cfg: ConnectionConfig,
  resource: SyncResource,
  opts: WriteOpts,
): LoadSession {
  return {
    method: 'batched INSERT',
    writeBatch: (rows) => adapter.writeRows(cfg, resource, rows, opts),
    finish: async () => undefined,
    abort: async () => undefined,
  };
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
