import { BrowserWindow, ipcMain } from 'electron';
import type { Connection, ConnectionFolder, ConnectionInput, SyncJobOptions } from '@shared/types';
import { backfillFromUri, engineHasServerCatalog, filterSystemDatabases } from '@shared/uri';
import { getAdapter } from '../adapters/registry';
import { toConfig } from '../adapters/config';
import { loadConnections, saveConnections } from '../store/connections';
import { loadFolders, saveFolders } from '../store/folders';
import { deleteSecrets, setSecret } from '../store/secrets';
import { mappingWarning } from '../sync/mapper';
import { cancelSync, runSync } from '../sync/runner';
import {
  checkForUpdates,
  downloadUpdate,
  getUpdateState,
  installUpdate,
  openReleasePage,
} from '../updater';

/**
 * FLUSHDB a local Redis connection and refresh introspected key groups.
 *
 * @param userDataPath - Electron userData directory.
 * @param id - Saved connection id.
 * @returns Test-style result; never throws to the renderer.
 */
async function clearLocalRedisData(
  userDataPath: string,
  id: string,
): Promise<{ ok: boolean; error?: string }> {
  const connections = loadConnections(userDataPath);
  const connection = connections.find((c) => c.id === id);
  if (!connection) {
    return { ok: false, error: 'Connection not found' };
  }
  // Only local Redis may be flushed — never a cloud source.
  if (connection.kind !== 'local' || connection.engine !== 'redis') {
    return { ok: false, error: 'Clear data is only allowed on a local Redis connection' };
  }
  try {
    const adapter = getAdapter(connection.engine);
    if (!adapter.clearData) {
      return { ok: false, error: 'This engine does not support clear data' };
    }
    await adapter.clearData(toConfig(userDataPath, connection));
    const resources = await adapter.introspect(toConfig(userDataPath, connection));
    const updated = connections.map((c) =>
      c.id === id ? { ...c, tables: resources, status: 'connected' as const, lastError: undefined } : c,
    );
    saveConnections(userDataPath, updated);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Applies a state patch to one saved connection using the latest on-disk snapshot
 * so concurrent introspections do not overwrite one another.
 *
 * @param userDataPath - Electron userData directory.
 * @param id - Connection id to update.
 * @param patch - Fields to merge into the matching connection.
 */
function patchStoredConnection(
  userDataPath: string,
  id: string,
  patch: Partial<Connection>,
): void {
  const latest = loadConnections(userDataPath);
  const updated = latest.map((c) => (c.id === id ? { ...c, ...patch } : c));
  saveConnections(userDataPath, updated);
}

/**
 * Registers connection, sync, and window IPC handlers.
 *
 * @param userDataPath - Electron userData directory.
 * @param getWindow - Returns the current BrowserWindow.
 */
export function registerIpc(userDataPath: string, getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('connections:list', async () => loadConnections(userDataPath));

  ipcMain.handle('connections:save', async (_event, input: ConnectionInput) => {
    const filled = backfillFromUri(input);
    const connections = loadConnections(userDataPath);
    const existing = connections.find((c) => c.id === filled.id);
    const saved: Connection = {
      id: filled.id,
      name: filled.name,
      kind: filled.kind,
      engine: filled.engine,
      host: filled.host,
      port: filled.port,
      database: filled.database,
      username: filled.username,
      ssl: filled.ssl,
      status: existing?.status ?? 'idle',
      provider: filled.provider,
      uri: filled.uri,
      filePath: filled.filePath,
      authDatabase: filled.authDatabase,
      redisDb: filled.redisDb,
      folderId: filled.folderId || undefined,
      tables: existing?.tables ?? [],
    };
    setSecret(userDataPath, filled.id, 'password', filled.password);
    setSecret(userDataPath, filled.id, 'apiKey', filled.apiKey);
    setSecret(userDataPath, filled.id, 'accessKeyId', filled.accessKeyId);
    setSecret(userDataPath, filled.id, 'secretAccessKey', filled.secretAccessKey);
    const next = existing
      ? connections.map((c) =>
          c.id === filled.id ? { ...saved, tables: c.tables, status: c.status, lastError: c.lastError } : c,
        )
      : [...connections, saved];
    saveConnections(userDataPath, next);
    return next.find((c) => c.id === filled.id) ?? saved;
  });

  ipcMain.handle('connections:delete', async (_event, id: string) => {
    const connections = loadConnections(userDataPath).filter((c) => c.id !== id);
    saveConnections(userDataPath, connections);
    deleteSecrets(userDataPath, id);
  });

  ipcMain.handle('connections:test', async (_event, input: ConnectionInput) => {
    try {
      const adapter = getAdapter(input.engine);
      await adapter.test(toConfig(userDataPath, input));
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('connections:introspect', async (_event, id: string) => {
    const connections = loadConnections(userDataPath);
    const connection = connections.find((c) => c.id === id);
    if (!connection) {
      return { ok: false, resources: [], error: 'Connection not found' };
    }
    try {
      const adapter = getAdapter(connection.engine);
      const resources = await adapter.introspect(toConfig(userDataPath, connection));
      patchStoredConnection(userDataPath, id, {
        tables: resources,
        status: 'connected',
        lastError: undefined,
      });
      return { ok: true, resources };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      patchStoredConnection(userDataPath, id, {
        status: 'error',
        lastError: message,
      });
      return { ok: false, resources: [], error: message };
    }
  });

  ipcMain.handle('connections:clearData', async (_event, id: string) =>
    clearLocalRedisData(userDataPath, id),
  );

  ipcMain.handle('connections:listDatabases', async (_event, input: ConnectionInput) => {
    const filled = backfillFromUri(input);
    if (!engineHasServerCatalog(filled.engine)) {
      return { ok: false, databases: [], error: 'This engine does not list server databases' };
    }
    try {
      const adapter = getAdapter(filled.engine);
      if (!adapter.listDatabases) {
        return { ok: false, databases: [], error: 'This engine does not list server databases' };
      }
      const names = await adapter.listDatabases(toConfig(userDataPath, filled));
      return { ok: true, databases: filterSystemDatabases(filled.engine, names) };
    } catch (error) {
      return {
        ok: false,
        databases: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  ipcMain.handle('folders:list', async () => loadFolders(userDataPath));

  ipcMain.handle('folders:save', async (_event, folder: ConnectionFolder) => {
    const folders = loadFolders(userDataPath);
    const existing = folders.find((f) => f.id === folder.id);
    const next = existing
      ? folders.map((f) => (f.id === folder.id ? folder : f))
      : [...folders, folder];
    saveFolders(userDataPath, next);
    return folder;
  });

  ipcMain.handle('folders:delete', async (_event, id: string) => {
    saveFolders(
      userDataPath,
      loadFolders(userDataPath).filter((f) => f.id !== id),
    );
    const connections = loadConnections(userDataPath).map((c) =>
      c.folderId === id ? { ...c, folderId: undefined } : c,
    );
    saveConnections(userDataPath, connections);
  });

  ipcMain.handle('sync:mappingWarning', async (_event, sourceId: string, targetId: string) => {
    const connections = loadConnections(userDataPath);
    const source = connections.find((c) => c.id === sourceId);
    const target = connections.find((c) => c.id === targetId);
    if (!source || !target) {
      return { lossy: false, summary: 'Select both connections to see mapping details.' };
    }
    return mappingWarning(source.engine, target.engine);
  });

  ipcMain.handle('sync:start', async (event, options: SyncJobOptions) => {
    const win = BrowserWindow.fromWebContents(event.sender) ?? getWindow();
    if (!win) return { ok: false, error: 'No window' };
    const connections = loadConnections(userDataPath);
    void runSync(userDataPath, connections, options, win);
    return { ok: true };
  });

  ipcMain.handle('sync:cancel', async () => {
    cancelSync();
  });

  ipcMain.handle('updates:getState', async () => getUpdateState());
  ipcMain.handle('updates:check', async () => checkForUpdates(true));
  ipcMain.handle('updates:download', async () => downloadUpdate());
  ipcMain.handle('updates:install', async () => {
    installUpdate();
  });
  ipcMain.handle('updates:openRelease', async () => openReleasePage());

  ipcMain.on('window:minimize', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });
  ipcMain.on('window:maximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on('window:close', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });
}
