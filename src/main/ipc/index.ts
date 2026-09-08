import { BrowserWindow, ipcMain } from 'electron';
import type { Connection, ConnectionInput, SyncJobOptions } from '@shared/types';
import { getAdapter } from '../adapters/registry';
import { toConfig } from '../adapters/config';
import { loadConnections, saveConnections } from '../store/connections';
import { deleteSecrets, setSecret } from '../store/secrets';
import { mappingWarning } from '../sync/mapper';
import { cancelSync, runSync } from '../sync/runner';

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
 * Registers connection, sync, and window IPC handlers.
 *
 * @param userDataPath - Electron userData directory.
 * @param getWindow - Returns the current BrowserWindow.
 */
export function registerIpc(userDataPath: string, getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('connections:list', async () => loadConnections(userDataPath));

  ipcMain.handle('connections:save', async (_event, input: ConnectionInput) => {
    const connections = loadConnections(userDataPath);
    const existing = connections.find((c) => c.id === input.id);
    const saved: Connection = {
      id: input.id,
      name: input.name,
      kind: input.kind,
      engine: input.engine,
      host: input.host,
      port: input.port,
      database: input.database,
      username: input.username,
      ssl: input.ssl,
      status: existing?.status ?? 'idle',
      provider: input.provider,
      uri: input.uri,
      filePath: input.filePath,
      authDatabase: input.authDatabase,
      redisDb: input.redisDb,
      tables: existing?.tables ?? [],
    };
    setSecret(userDataPath, input.id, 'password', input.password);
    setSecret(userDataPath, input.id, 'apiKey', input.apiKey);
    setSecret(userDataPath, input.id, 'accessKeyId', input.accessKeyId);
    setSecret(userDataPath, input.id, 'secretAccessKey', input.secretAccessKey);
    const next = existing
      ? connections.map((c) => (c.id === input.id ? { ...saved, tables: c.tables, status: c.status } : c))
      : [...connections, saved];
    saveConnections(userDataPath, next);
    return next.find((c) => c.id === input.id) ?? saved;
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
      const updated = connections.map((c) =>
        c.id === id ? { ...c, tables: resources, status: 'connected' as const, lastError: undefined } : c,
      );
      saveConnections(userDataPath, updated);
      return { ok: true, resources };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const updated = connections.map((c) =>
        c.id === id ? { ...c, status: 'error' as const, lastError: message } : c,
      );
      saveConnections(userDataPath, updated);
      return { ok: false, resources: [], error: message };
    }
  });

  ipcMain.handle('connections:clearData', async (_event, id: string) =>
    clearLocalRedisData(userDataPath, id),
  );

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
