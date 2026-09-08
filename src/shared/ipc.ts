import type {
  Connection,
  ConnectionInput,
  IntrospectResult,
  MappingWarning,
  OpenFileFilter,
  SyncDone,
  SyncJobOptions,
  SyncProgress,
  TermLine,
  TestConnectionResult,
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
  };
  sync: {
    start: (options: SyncJobOptions) => Promise<{ ok: boolean; error?: string }>;
    cancel: () => Promise<void>;
    mappingWarning: (sourceId: string, targetId: string) => Promise<MappingWarning>;
    onLog: (callback: (line: TermLine) => void) => () => void;
    onProgress: (callback: (progress: SyncProgress) => void) => () => void;
    onDone: (callback: (done: SyncDone) => void) => () => void;
  };
};

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
