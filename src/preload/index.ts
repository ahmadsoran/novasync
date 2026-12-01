import { contextBridge, ipcRenderer } from 'electron';
import type { ElectronAPI } from '@shared/ipc';
import type {
  ConnectionFolder,
  ConnectionInput,
  OpenFileFilter,
  SyncDone,
  SyncJobOptions,
  SyncProgress,
  TermLine,
  UpdateState,
} from '@shared/types';

/**
 * Exposes a tightly-whitelisted API to the renderer. Node integration stays off.
 */
const api: ElectronAPI = {
  platform: process.platform,
  windowControls: {
    minimize: () => ipcRenderer.send('window:minimize'),
    maximize: () => ipcRenderer.send('window:maximize'),
    close: () => ipcRenderer.send('window:close'),
  },
  dialog: {
    openFile: (filters?: OpenFileFilter[]) => ipcRenderer.invoke('dialog:openFile', filters),
  },
  connections: {
    list: () => ipcRenderer.invoke('connections:list'),
    save: (input: ConnectionInput) => ipcRenderer.invoke('connections:save', input),
    delete: (id: string) => ipcRenderer.invoke('connections:delete', id),
    test: (input: ConnectionInput) => ipcRenderer.invoke('connections:test', input),
    introspect: (id: string) => ipcRenderer.invoke('connections:introspect', id),
    clearData: (id: string) => ipcRenderer.invoke('connections:clearData', id),
    listDatabases: (input: ConnectionInput) =>
      ipcRenderer.invoke('connections:listDatabases', input),
  },
  folders: {
    list: () => ipcRenderer.invoke('folders:list'),
    save: (folder: ConnectionFolder) => ipcRenderer.invoke('folders:save', folder),
    delete: (id: string) => ipcRenderer.invoke('folders:delete', id),
  },
  sync: {
    start: (options: SyncJobOptions) => ipcRenderer.invoke('sync:start', options),
    cancel: () => ipcRenderer.invoke('sync:cancel'),
    mappingWarning: (sourceId: string, targetId: string) =>
      ipcRenderer.invoke('sync:mappingWarning', sourceId, targetId),
    onLog: (callback) => {
      const listener = (_event: unknown, line: TermLine) => callback(line);
      ipcRenderer.on('sync:log', listener);
      return () => ipcRenderer.removeListener('sync:log', listener);
    },
    onProgress: (callback) => {
      const listener = (_event: unknown, progress: SyncProgress) => callback(progress);
      ipcRenderer.on('sync:progress', listener);
      return () => ipcRenderer.removeListener('sync:progress', listener);
    },
    onDone: (callback) => {
      const listener = (_event: unknown, done: SyncDone) => callback(done);
      ipcRenderer.on('sync:done', listener);
      return () => ipcRenderer.removeListener('sync:done', listener);
    },
  },
  updates: {
    getState: () => ipcRenderer.invoke('updates:getState'),
    check: () => ipcRenderer.invoke('updates:check'),
    download: () => ipcRenderer.invoke('updates:download'),
    install: () => ipcRenderer.invoke('updates:install'),
    openRelease: () => ipcRenderer.invoke('updates:openRelease'),
    onStateChange: (callback) => {
      const listener = (_event: unknown, state: UpdateState) => callback(state);
      ipcRenderer.on('updates:state', listener);
      return () => ipcRenderer.removeListener('updates:state', listener);
    },
    onOpenDialog: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('updates:open', listener);
      return () => ipcRenderer.removeListener('updates:open', listener);
    },
  },
};

contextBridge.exposeInMainWorld('electronAPI', api);
