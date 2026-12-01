import type {
  Connection,
  ConnectionFolder,
  ConnectionInput,
  IntrospectResult,
  ListDatabasesResult,
  MappingWarning,
  OpenFileFilter,
  SyncDone,
  SyncJobOptions,
  SyncProgress,
  TermLine,
  TestConnectionResult,
  UpdateState,
} from './types';

/**
 * Typed surface exposed to the renderer through contextBridge.
 */
export type ElectronAPI = {
  platform: NodeJS.Platform;
  windowControls: {
    minimize: () => void;
    maximize: () => void;
    close: () => void;
  };
  dialog: {
    openFile: (filters?: OpenFileFilter[]) => Promise<string | null>;
  };
  connections: {
    list: () => Promise<Connection[]>;
    save: (input: ConnectionInput) => Promise<Connection>;
    delete: (id: string) => Promise<void>;
    test: (input: ConnectionInput) => Promise<TestConnectionResult>;
    introspect: (id: string) => Promise<IntrospectResult>;
    clearData: (id: string) => Promise<TestConnectionResult>;
    listDatabases: (input: ConnectionInput) => Promise<ListDatabasesResult>;
  };
  folders: {
    list: () => Promise<ConnectionFolder[]>;
    save: (folder: ConnectionFolder) => Promise<ConnectionFolder>;
    delete: (id: string) => Promise<void>;
  };
  sync: {
    start: (options: SyncJobOptions) => Promise<{ ok: boolean; error?: string }>;
    cancel: () => Promise<void>;
    mappingWarning: (sourceId: string, targetId: string) => Promise<MappingWarning>;
    onLog: (callback: (line: TermLine) => void) => () => void;
    onProgress: (callback: (progress: SyncProgress) => void) => () => void;
    onDone: (callback: (done: SyncDone) => void) => () => void;
  };
  updates: {
    getState: () => Promise<UpdateState>;
    check: () => Promise<UpdateState>;
    download: () => Promise<void>;
    install: () => Promise<void>;
    openRelease: () => Promise<void>;
    onStateChange: (callback: (state: UpdateState) => void) => () => void;
    onOpenDialog: (callback: () => void) => () => void;
  };
};

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
