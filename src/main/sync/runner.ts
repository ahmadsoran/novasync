import { BrowserWindow } from 'electron';
import type {
  ColumnOrField,
  Connection,
  ConnectionConfig,
  SyncDone,
  SyncJobOptions,
  SyncResource,
  TermLine,
} from '@shared/types';
import { redactUri } from '@shared/engines';
import { getAdapter } from '../adapters/registry';
import { toConfig } from '../adapters/config';
import type { DbAdapter } from '../adapters/types';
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
 * Runs a cloud→local sync job and streams log lines to the renderer.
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
    const tgtCfg = toConfig(userDataPath, target);

    log(`$ novasync sync --source ${source.id} --target ${target.id}`, 'cmd');
    log(`novasync 0.1.0 · ${source.engine} → ${target.engine}`, 'muted');
    log('');
    log('→ opening source connection');
    log(`  ${redactUri(source.engine, source.username, source.host, source.port, source.database, source.ssl)}`, 'muted');
    await srcAdapter.test(srcCfg);
    log(`● source ready (${srcAdapter.label})`, 'success');
    log('→ opening target connection');
    log(`  ${redactUri(target.engine, target.username, target.host, target.port, target.database, target.ssl)}`, 'muted');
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
    for (let i = 0; i < total; i += 1) {
      if (signal.aborted) throw abortError();
      const spec = options.resources[i];
      const resource: SyncResource = {
        kind: spec.kind,
        schema: spec.schema,
        name: spec.name,
      };
      const label = resource.schema ? `${resource.schema}.${resource.name}` : resource.name;
      const n = String(i + 1).padStart(2, '0');
      const tot = String(total).padStart(2, '0');
      log(`[${n}/${tot}] ${label}`);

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
        });
        rowsCopied += copied;
        resourcesSynced += 1;
        log(`        ● copied ${copied.toLocaleString()} rows`, 'success');
      } catch (error) {
        if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
        const message = error instanceof Error ? error.message : String(error);
        if (options.continueOnError) {
          log(`        ✗ ${message}`, 'error');
          log(`        ! continue on error — skip ${label}`, 'warn');
          continue;
        }
        throw error;
      }
    }

    log('');
    log(`● sync complete — ${resourcesSynced} objects, ${rowsCopied.toLocaleString()} rows`, 'success');
    const done: SyncDone = { ok: true, resourcesSynced, rowsCopied };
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
};

/**
 * Syncs a single table/collection. Same-engine MySQL uses SHOW CREATE TABLE
 * (same algorithm as the snb-sync Go CLI). Other pairs use the JSON row mapper.
 *
 * @param args - Adapters, configs, resource, and progress context.
 * @returns Number of rows copied for this resource.
 */
async function syncOneResource(args: SyncOneArgs): Promise<number> {
  const { srcAdapter, tgtAdapter, srcCfg, tgtCfg, resource, options, sameEngine, signal, sender, label, index, total } =
    args;

  const reportProgress = (copied: number, rowsTotal?: number) => {
    if (sender.isDestroyed()) return;
    sender.webContents.send('sync:progress', {
      resource: label,
      index,
      total,
      rowsCopied: copied,
      rowsTotal,
    });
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
