import { BrowserWindow } from 'electron';
import type {
  ColumnOrField,
  Connection,
  ConnectionConfig,
  DbEngine,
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
  isAbortError,
  raceAbort,
  throwIfAborted,
  type CloneJobOpts,
  type CloneJobSession,
  type DbAdapter,
  type LoadSession,
  type PackedWrite,
  type PrepareOpts,
  type SourceJobSession,
  type TargetJobSession,
  type WriteOpts,
} from '../adapters/types';
import { loadConnections, saveConnections } from '../store/connections';
import { copySecrets } from '../store/secrets';
import { columnsFromRows, isSqlEngine, mapRow } from './mapper';
import { collectUpTo, createMutex, isSmallTable, prependRows, runCopyPipeline, TablePack, WRITE_BATCH } from './pipeline';

/** Max concurrent table workers for cross-engine (mapper) syncs. */
const MAPPER_CONCURRENCY = 4;

/** Minimum interval between intermediate `sync:progress` IPC events. */
const PROGRESS_THROTTLE_MS = 80;

/** Local file-backed targets that serialize writes on a single connection. */
const SINGLE_WRITER_ENGINES = new Set<DbEngine>(['sqlite', 'duckdb']);

/** File-backed sources whose embedded handle should not be opened concurrently. */
const SINGLE_READER_ENGINES = new Set<DbEngine>(['duckdb']);

type TargetLock = <T>(fn: () => Promise<T>) => Promise<T>;
const passthroughLock: TargetLock = (fn) => fn();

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
    await raceAbort(srcAdapter.test(srcCfg), signal);
    log(`● source ready (${srcAdapter.label})`, 'success');

    if (options.clone) {
      if (!tgtAdapter.ensureDatabase) {
        throw new Error(`${tgtAdapter.label} cannot create a database on the server`);
      }
      cloneName = assertDatabaseName(options.cloneDatabase ?? '');
      log(`→ creating database ${cloneName} on local server (if missing)`);
      await raceAbort(tgtAdapter.ensureDatabase(tgtCfg, cloneName), signal);
      tgtCfg = withDatabase(tgtCfg, cloneName);
      log(`● database ready (${cloneName})`, 'success');
    }

    log('→ opening target connection');
    log(`  ${redactUri(target.engine, target.username, target.host, target.port, tgtCfg.database, target.ssl)}`, 'muted');
    await raceAbort(tgtAdapter.test(tgtCfg), signal);
    log(`● target ready (${tgtAdapter.label})`, 'success');
    log('');
    // Redis has no tables to drop — Clear data is a single FLUSHDB on the selected DB.
    if (options.dropExisting && tgtAdapter.clearData) {
      if (target.kind !== 'local') {
        throw new Error('Clear data is only allowed on a local Redis target');
      }
      log('! clearing Redis data (FLUSHDB on selected DB)', 'warn');
      await raceAbort(tgtAdapter.clearData(tgtCfg), signal);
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
    // Job totals start from introspected row counts; COUNT(*) / actual writes refine them.
    const job: JobProgress = {
      completedRows: 0,
      expectedRows: options.resources.reduce((sum, spec) => sum + (spec.rows ?? 0), 0),
      estimates: options.resources.map((spec) => spec.rows ?? 0),
      inFlight: new Map(),
      lastSentAt: 0,
    };
    const indexByKey = new Map<string, number>();

    /**
     * Writes buffered small-table groups and records per-table progress.
     *
     * @param writePacked - Clone or mapper packed writer.
     * @param method - Log label for this flush.
     * @param pack - TablePack holding buffered small-table groups.
     * @param finalize - Optional post-flush hook (used by clone jobs).
     * @param groups - Optional pre-taken groups.
     */
    const flushPack = async (
      writePacked: CloneJobSession['writePacked'],
      method: string,
      pack: TablePack,
      finalize?: (ok: SyncResource[]) => Promise<void>,
      groups?: PackedWrite[],
    ) => {
      const toWrite = groups ?? pack.take();
      if (!toWrite.length) return;
      const tableCount = toWrite.length;
      const rowCount = toWrite.reduce((sum, g) => sum + g.rows.length, 0);
      log(`        → ${method} (${tableCount} table${tableCount === 1 ? '' : 's'}, ${rowCount.toLocaleString()} rows)`, 'muted');
      const results = await writePacked(toWrite);
      const ok = results.filter((r) => !r.error).map((r) => r.resource);
      if (ok.length && finalize) await finalize(ok);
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
        log(`        ● ${resultLabel}: copied ${result.rowsWritten.toLocaleString()} rows`, 'success');
      }
    };

    if (sameEngine && srcAdapter.beginCloneJob) {
      const cloneJobPromise = srcAdapter.beginCloneJob(srcCfg, tgtCfg, jobOpts);
      const cloneJob = await raceAbort(cloneJobPromise, signal).catch((err) => {
        void cloneJobPromise.then((j) => j.abort().catch(() => undefined), () => undefined);
        throw err;
      });
      log(`→ job session — ${cloneJob.packMethod} for small tables, ${cloneJob.largeMethod} for large`, 'muted');
      const pack = new TablePack();
      const finalize = cloneJob.finalizeTables ? (ok: SyncResource[]) => cloneJob.finalizeTables!(ok) : undefined;
      try {
        for (let i = 0; i < total; i += 1) {
          throwIfAborted(signal);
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
          sendJobProgress(sender, job, { resource: label, index: i, total, copied: 0, rowsTotal: resource.rows }, true);

          try {
            const copied = await syncCloneResource({
              session: cloneJob,
              pack,
              flushPack: (groups) =>
                flushPack((batches) => cloneJob.writePacked(batches), cloneJob.packMethod, pack, finalize, groups),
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
          } catch (error) {
            if (signal.aborted || isAbortError(error)) throw error;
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

        throwIfAborted(signal);
        await flushPack((batches) => cloneJob.writePacked(batches), cloneJob.packMethod, pack, finalize);
        throwIfAborted(signal);
        await cloneJob.finish();
      } catch (error) {
        await cloneJob.abort().catch(() => undefined);
        throw error;
      }
    } else {
      const workerCount = SINGLE_READER_ENGINES.has(source.engine)
        ? 1
        : Math.min(MAPPER_CONCURRENCY, Math.max(1, total));
      const singleWriter = SINGLE_WRITER_ENGINES.has(target.engine);
      const withTargetLock: TargetLock = singleWriter ? createMutex() : passthroughLock;
      const jobAbort = new AbortController();
      const onUserAbort = () => jobAbort.abort();
      signal.addEventListener('abort', onUserAbort, { once: true });

      const workerSignal = jobAbort.signal;
      const workerJobOpts: CloneJobOpts = { ...jobOpts, signal: workerSignal };
      let sharedTgtJob: TargetJobSession | undefined;
      let nextIndex = 0;
      let fatalError: unknown;

      if (singleWriter && tgtAdapter.beginTargetJob) {
        const tgtPromise = tgtAdapter.beginTargetJob(tgtCfg, workerJobOpts);
        sharedTgtJob = await raceAbort(tgtPromise, workerSignal).catch((err) => {
          void tgtPromise.then((j) => j.abort().catch(() => undefined), () => undefined);
          throw err;
        });
      }

      const modeDesc =
        workerCount > 1
          ? singleWriter
            ? `${workerCount} parallel readers → serialized ${tgtAdapter.label} writer`
            : `${workerCount} parallel table workers`
          : 'reuse connections';
      log(`→ mapper pipeline — ${modeDesc}; 20k/16MB batches`, 'muted');

      const runWorker = async () => {
        let srcJob: SourceJobSession | undefined;
        let tgtJob: TargetJobSession | undefined = sharedTgtJob;
        const pack = new TablePack();
        try {
          if (srcAdapter.beginSourceJob) {
            const srcPromise = srcAdapter.beginSourceJob(srcCfg, { signal: workerSignal });
            srcJob = await raceAbort(srcPromise, workerSignal).catch((err) => {
              void srcPromise.then((j) => j.abort().catch(() => undefined), () => undefined);
              throw err;
            });
          }
          if (!singleWriter && tgtAdapter.beginTargetJob) {
            const tgtPromise = tgtAdapter.beginTargetJob(tgtCfg, workerJobOpts);
            tgtJob = await raceAbort(tgtPromise, workerSignal).catch((err) => {
              void tgtPromise.then((j) => j.abort().catch(() => undefined), () => undefined);
              throw err;
            });
          }

          while (!workerSignal.aborted) {
            const i = nextIndex;
            if (i >= total) break;
            nextIndex += 1;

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
            sendJobProgress(sender, job, { resource: label, index: i, total, copied: 0, rowsTotal: resource.rows }, true);

            try {
              const flushWorkerPack = async (groups?: PackedWrite[]) => {
                if (!tgtJob) return;
                await withTargetLock(() =>
                  flushPack((batches) => tgtJob!.writePacked(batches), 'packed INSERT', pack, undefined, groups),
                );
              };

              if ((srcJob || tgtJob) && tgtJob && isSmallTable(resource)) {
                const copied = await syncMapperSmall({
                  srcAdapter,
                  tgtAdapter,
                  srcCfg,
                  tgtCfg,
                  srcJob,
                  tgtJob,
                  pack,
                  flushPack: flushWorkerPack,
                  withTargetLock,
                  resource,
                  options,
                  signal: workerSignal,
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
                  log(`        ● ${label}: copied ${copied.toLocaleString()} rows`, 'success');
                }
                continue;
              }

              if (tgtJob && pack.size > 0) {
                await withTargetLock(() =>
                  flushPack((batches) => tgtJob!.writePacked(batches), 'packed INSERT', pack),
                );
              }

              const copied = await syncOneResource({
                srcAdapter,
                tgtAdapter,
                srcCfg,
                tgtCfg,
                srcJob,
                tgtJob,
                withTargetLock,
                resource,
                options,
                sameEngine,
                signal: workerSignal,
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
              log(`        ● ${label}: copied ${copied.toLocaleString()} rows`, 'success');
            } catch (error) {
              if (signal.aborted || workerSignal.aborted || isAbortError(error)) {
                throw error;
              }
              const message = error instanceof Error ? error.message : String(error);
              if (options.continueOnError) {
                log(`        ✗ ${label}: ${message}`, 'error');
                log(`        ! continue on error — skip ${label}`, 'warn');
                skipResource(job, sender, { label, index: i, total });
                continue;
              }
              if (!fatalError) fatalError = error;
              jobAbort.abort();
              throw error;
            }
          }

          throwIfAborted(workerSignal);
          if (tgtJob && pack.size > 0) {
            await withTargetLock(() =>
              flushPack((batches) => tgtJob!.writePacked(batches), 'packed INSERT', pack),
            );
          }

          throwIfAborted(workerSignal);
          if (srcJob) await srcJob.finish();
          if (!singleWriter && tgtJob) await tgtJob.finish();
        } catch (error) {
          await srcJob?.abort().catch(() => undefined);
          if (!singleWriter && tgtJob) await tgtJob.abort().catch(() => undefined);
          if (!fatalError && !signal.aborted && !isAbortError(error)) {
            fatalError = error;
            jobAbort.abort();
          }
          throw error;
        }
      };

      try {
        await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
        if (signal.aborted) throw abortError();
        if (sharedTgtJob) await sharedTgtJob.finish();
      } catch (error) {
        await sharedTgtJob?.abort().catch(() => undefined);
        if (signal.aborted) throw abortError();
        throw fatalError ?? error;
      } finally {
        signal.removeEventListener('abort', onUserAbort);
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
  srcJob?: SourceJobSession;
  tgtJob?: TargetJobSession;
  withTargetLock: TargetLock;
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
  /** Active per-resource in-flight row counts (summed across parallel workers). */
  inFlight: Map<number, number>;
  /** Last timestamp (ms) an IPC progress event was emitted. */
  lastSentAt: number;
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
  job.inFlight.delete(index);
  const previous = job.estimates[index] ?? 0;
  job.expectedRows = Math.max(job.completedRows + copied, job.expectedRows - previous + copied);
  job.estimates[index] = copied;
  job.completedRows += copied;
  sendJobProgress(sender, job, { resource: label, index, total, copied: 0, rowsTotal: copied }, true);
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
  job.inFlight.delete(index);
  const skipped = job.estimates[index] ?? 0;
  job.expectedRows = Math.max(job.completedRows, job.expectedRows - skipped);
  job.estimates[index] = 0;
  sendJobProgress(sender, job, { resource: label, index, total, copied: 0, rowsTotal: 0 }, true);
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
  throwIfAborted(signal);
  await raceAbort(session.prepareTable(resource), signal);

  if (isSmallTable(resource)) {
    const { rows, rest } = await collectUpTo(session.streamRows(resource), WRITE_BATCH, signal);
    throwIfAborted(signal);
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
 * Reads source column metadata (or infers from up to 20 sampled rows) and
 * returns the mapped row stream without holding any target lock.
 */
async function resolveMapperSource(args: {
  srcAdapter: DbAdapter;
  tgtAdapter: DbAdapter;
  srcCfg: ConnectionConfig;
  srcJob?: SourceJobSession;
  resource: SyncResource;
  includeSchema: boolean;
  signal: AbortSignal;
}): Promise<{ source: AsyncIterable<Record<string, unknown>>; columns: ColumnOrField[] }> {
  const { srcAdapter, tgtAdapter, srcCfg, srcJob, resource, includeSchema, signal } = args;
  let columns: ColumnOrField[] | undefined;
  if (includeSchema) {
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

  if ((!columns || !columns.length) && includeSchema) {
    const iterator = mapped[Symbol.asyncIterator]();
    const sample: Record<string, unknown>[] = [];
    try {
      while (sample.length < 20) {
        const next = await raceAbort(iterator.next(), signal);
        if (next.done) break;
        sample.push(next.value);
      }
    } catch (error) {
      await iterator.return(undefined).catch(() => undefined);
      throw error;
    }
    columns = sample.length ? columnsFromRows(sample, tgtAdapter.id) : [];
    source = prependRows(sample, iterator);
  }

  return { source, columns: columns ?? [] };
}

/**
 * Streams a mapped source into the target load session using `runCopyPipeline`.
 * Acquires `withTargetLock` only when the first batch (or EOF) arrives, so
 * parallel readers can pre-buffer batches while a single-writer target commits.
 */
async function runTargetLoad(args: {
  source: AsyncIterable<Record<string, unknown>>;
  tgtAdapter: DbAdapter;
  tgtCfg: ConnectionConfig;
  tgtJob?: TargetJobSession;
  resource: SyncResource;
  writeOpts: WriteOpts;
  columns: ColumnOrField[];
  prepareOpts?: PrepareOpts;
  withTargetLock: TargetLock;
  onProgress: (copied: number) => void;
  onMethod: (method: string) => void;
  signal: AbortSignal;
}): Promise<number> {
  const {
    source,
    tgtAdapter,
    tgtCfg,
    tgtJob,
    resource,
    writeOpts,
    columns,
    prepareOpts,
    withTargetLock,
    onProgress,
    onMethod,
    signal,
  } = args;

  const prepare = async () => {
    if (!prepareOpts) return;
    if (tgtJob) await tgtJob.prepareTarget(resource, prepareOpts);
    else await tgtAdapter.prepareTarget(tgtCfg, resource, prepareOpts);
  };

  let methodLogged = false;
  const logOnce = (method: string) => {
    if (methodLogged) return;
    methodLogged = true;
    onMethod(method);
  };

  return runCopyPipeline({
    source,
    writeBatch: async () => undefined,
    onProgress,
    signal,
    consumeWith: async (firstBatch, drain) => {
      await withTargetLock(async () => {
        throwIfAborted(signal);
        await prepare();
        if (!firstBatch) return;
        const session: LoadSession = tgtJob
          ? await tgtJob.beginLoad(resource, { ...writeOpts, columns })
          : tgtAdapter.beginLoad
            ? await tgtAdapter.beginLoad(tgtCfg, resource, { ...writeOpts, columns })
            : writeRowsSession(tgtAdapter, tgtCfg, resource, writeOpts);
        logOnce(session.method);
        try {
          await drain((rows) => session.writeBatch(rows));
          await session.finish();
        } catch (error) {
          await session.abort().catch(() => undefined);
          throw error;
        }
      });
    },
  });
}

/**
 * Mapper-path small table: prepare once, buffer rows, pack until 5k.
 * If the table exceeds 5k rows, streams the overflow through `runTargetLoad`
 * without buffering the entire table in memory.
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
  withTargetLock: TargetLock;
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
    withTargetLock,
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

  const { source, columns } = await resolveMapperSource({
    srcAdapter,
    tgtAdapter,
    srcCfg,
    srcJob,
    resource,
    includeSchema: options.includeSchema,
    signal,
  });

  const prepareOpts: PrepareOpts = {
    dropExisting: options.dropExisting,
    disableFk: options.disableFk,
    includeSchema: options.includeSchema,
    columns,
  };
  await withTargetLock(async () => {
    throwIfAborted(signal);
    if (tgtJob) await tgtJob.prepareTarget(resource, prepareOpts);
    else await tgtAdapter.prepareTarget(tgtCfg, resource, prepareOpts);
  });

  const { rows, rest } = await collectUpTo(source, WRITE_BATCH, signal);
  if (rest) {
    await flushPack();
    const overflowSource = prependRows(rows, rest[Symbol.asyncIterator]());
    const copied = await runTargetLoad({
      source: overflowSource,
      tgtAdapter,
      tgtCfg,
      tgtJob,
      resource,
      writeOpts: { signal, disableFk: options.disableFk },
      columns,
      withTargetLock,
      onProgress: (n) => sendJobProgress(sender, job, { resource: label, index, total, copied: n, rowsTotal: resource.rows }),
      onMethod: (method) => log(`        → ${label}: ${method}`, 'muted'),
      signal,
    });
    sendJobProgress(sender, job, { resource: label, index, total, copied, rowsTotal: resource.rows }, true);
    return copied;
  }

  if (!rows.length) return 0;
  const ready = pack.push(resource, rows);
  if (ready) await flushPack(ready);
  return null;
}

/**
 * Pushes overall copy progress to the renderer. Percent stays under 100% until
 * `sync:done` so a finished log line cannot fill the bar while tables remain.
 *
 * @param sender - Window that opened the sync view.
 * @param job - Shared job totals (mutated when a better COUNT is known).
 * @param args - Current resource and rows written so far for it.
 * @param force - Bypass throttle for table boundaries.
 */
function sendJobProgress(
  sender: BrowserWindow,
  job: JobProgress,
  args: { resource: string; index: number; total: number; copied: number; rowsTotal?: number },
  force = false,
): void {
  if (sender.isDestroyed()) return;
  const { resource, index, total, copied, rowsTotal } = args;
  const estimate = job.estimates[index] ?? 0;
  // Prefer COUNT(*) / live totals over stale introspection estimates.
  if (typeof rowsTotal === 'number' && rowsTotal >= 0 && rowsTotal !== estimate) {
    job.expectedRows = Math.max(0, job.expectedRows - estimate + rowsTotal);
    job.estimates[index] = rowsTotal;
  }
  if (copied > 0) {
    job.inFlight.set(index, copied);
  }
  let inFlightRows = 0;
  for (const n of job.inFlight.values()) inFlightRows += n;
  const jobRowsCopied = job.completedRows + inFlightRows;
  if (jobRowsCopied > job.expectedRows) {
    job.expectedRows = jobRowsCopied;
  }
  const now = Date.now();
  if (!force && now - job.lastSentAt < PROGRESS_THROTTLE_MS) return;
  job.lastSentAt = now;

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
    withTargetLock,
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
   * @param force - Bypass IPC throttle.
   */
  const reportProgress = (copied: number, rowsTotal?: number, force = false) => {
    sendJobProgress(sender, job, { resource: label, index, total, copied, rowsTotal }, force);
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

  const { source, columns } = await resolveMapperSource({
    srcAdapter,
    tgtAdapter,
    srcCfg,
    srcJob,
    resource,
    includeSchema: options.includeSchema,
    signal,
  });

  const copied = await runTargetLoad({
    source,
    tgtAdapter,
    tgtCfg,
    tgtJob,
    resource,
    writeOpts: { signal, disableFk: options.disableFk },
    columns,
    prepareOpts: {
      dropExisting: options.dropExisting,
      disableFk: options.disableFk,
      includeSchema: options.includeSchema,
      columns,
    },
    withTargetLock,
    onProgress: (n) => reportProgress(n, resource.rows),
    onMethod: (method) => log(`        → ${label}: ${method}`, 'muted'),
    signal,
  });
  reportProgress(copied, resource.rows, true);
  return copied;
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
