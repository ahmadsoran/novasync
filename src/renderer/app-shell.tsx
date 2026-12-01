import { useCallback, useEffect, useState } from 'react';
import { TitleBar } from '@/components/title-bar';
import { AppSidebar } from '@/components/app-sidebar';
import { WelcomeView } from '@/components/welcome-view';
import { AddConnectionView } from '@/components/add-connection-view';
import { ConnectionDetailView } from '@/components/connection-detail-view';
import { SyncView, type SyncJobSnapshot } from '@/components/sync-view';
import { UpdateDialog } from '@/components/update-dialog';
import { cn } from '@/lib/utils';
import type {
  Connection,
  ConnectionFolder,
  ConnectionInput,
  ConnectionKind,
  UpdateState,
} from '@shared/types';
import {
  engineHasServerCatalog,
  FOLDER_COLOR_PALETTE,
  makeConnectionId,
  replaceUriDatabase,
} from '@shared/uri';

type View =
  | { kind: 'welcome' }
  | { kind: 'add' }
  | { kind: 'detail'; id: string }
  | { kind: 'sync'; sourceId?: string };

/**
 * Root desktop shell: sidebar plus the active main view.
 * A running sync stays mounted (hidden) so the title-bar chip can jump back.
 */
export function App() {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [folders, setFolders] = useState<ConnectionFolder[]>([]);
  const [view, setView] = useState<View>({ kind: 'welcome' });
  const [syncJob, setSyncJob] = useState<SyncJobSnapshot | null>(null);
  const [syncReturnSourceId, setSyncReturnSourceId] = useState<string | undefined>();
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);

  const refresh = useCallback(async () => {
    const [list, folderList] = await Promise.all([
      window.electronAPI.connections.list(),
      window.electronAPI.folders.list(),
    ]);
    setConnections(list);
    setFolders(folderList);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    let active = true;
    void window.electronAPI.updates.getState().then((initial) => {
      if (active) setUpdateState(initial);
    });
    const offState = window.electronAPI.updates.onStateChange((next) => {
      setUpdateState(next);
    });
    const offOpen = window.electronAPI.updates.onOpenDialog(() => {
      setUpdateDialogOpen(true);
    });
    return () => {
      active = false;
      offState();
      offOpen();
    };
  }, []);

  /**
   * Opens the update dialog and triggers a fresh check unless an update is already staged.
   */
  function openUpdateCheck() {
    setUpdateDialogOpen(true);
    if (
      updateState?.phase !== 'available' &&
      updateState?.phase !== 'downloading' &&
      updateState?.phase !== 'downloaded' &&
      updateState?.phase !== 'checking'
    ) {
      void window.electronAPI.updates.check();
    }
  }

  const activeId = view.kind === 'detail' ? view.id : null;
  const active = connections.find((c) => c.id === activeId);

  /**
   * Opens the sync page, optionally preselecting a cloud source.
   * If a job is already running or waiting to be dismissed, returns to that
   * same instance instead of remounting the form.
   *
   * @param sourceId - Connection id to preselect as source.
   */
  function openSync(sourceId?: string) {
    if (syncJob) {
      setView({ kind: 'sync', sourceId: syncReturnSourceId });
      return;
    }
    setSyncReturnSourceId(sourceId);
    setView({ kind: 'sync', sourceId });
  }

  /**
   * Leaves the sync page: back to the source connection if one was passed, else welcome.
   */
  function closeSync() {
    if (view.kind === 'sync' && view.sourceId) {
      setView({ kind: 'detail', id: view.sourceId });
      return;
    }
    setView({ kind: 'welcome' });
  }

  /**
   * Creates a sidebar folder under Cloud or Local and returns its id.
   *
   * @param kind - Section the folder belongs to.
   * @param name - Optional display name.
   * @returns New folder id.
   */
  async function createFolder(kind: ConnectionKind, name = 'New folder'): Promise<string> {
    const folder: ConnectionFolder = {
      id: makeConnectionId(name),
      name,
      color: FOLDER_COLOR_PALETTE[folders.filter((f) => f.kind === kind).length % FOLDER_COLOR_PALETTE.length],
      kind,
    };
    await window.electronAPI.folders.save(folder);
    await refresh();
    return folder.id;
  }

  /**
   * Persists a folder rename, color, or collapse change.
   *
   * @param folder - Updated folder record.
   */
  async function updateFolder(folder: ConnectionFolder) {
    await window.electronAPI.folders.save(folder);
    await refresh();
  }

  /**
   * Deletes a folder; connections stay and become ungrouped.
   *
   * @param id - Folder id.
   */
  async function deleteFolder(id: string) {
    await window.electronAPI.folders.delete(id);
    await refresh();
  }

  /**
   * Re-introspects one or more connections and reloads from disk.
   *
   * @param ids - Connection ids to refresh.
   */
  async function refreshConnections(ids: string[]) {
    if (ids.length === 0) return;
    await Promise.allSettled(
      ids.map((id) => window.electronAPI.connections.introspect(id)),
    );
    await refresh();
  }

  /**
   * Re-introspects every database inside a folder and reloads connections.
   *
   * @param folderId - Target folder id.
   */
  async function refreshFolder(folderId: string) {
    const ids = connections.filter((c) => c.folderId === folderId).map((c) => c.id);
    await refreshConnections(ids);
  }

  /**
   * Moves one or more connections into a folder or out to the kind root.
   *
   * @param ids - Connection ids to move.
   * @param folderId - Destination folder, or null to ungroup.
   */
  async function moveConnections(ids: string[], folderId: string | null) {
    const targets = connections.filter((c) => ids.includes(c.id));
    if (targets.length === 0) return;
    await Promise.all(
      targets.map((connection) => {
        const { status: _status, tables: _tables, lastError: _lastError, ...rest } = connection;
        void _status;
        void _tables;
        void _lastError;
        return window.electronAPI.connections.save({
          ...rest,
          folderId: folderId ?? undefined,
        });
      }),
    );
    await refresh();
  }

  /**
   * Renames a saved connection while preserving its secrets and status.
   *
   * @param id - Connection id.
   * @param name - New display name.
   */
  async function renameConnection(id: string, name: string) {
    const connection = connections.find((c) => c.id === id);
    const trimmed = name.trim();
    if (!connection || !trimmed || trimmed === connection.name) return;
    const { status: _status, tables: _tables, lastError: _lastError, ...rest } = connection;
    void _status;
    void _tables;
    void _lastError;
    await window.electronAPI.connections.save({
      ...rest,
      name: trimmed,
    });
    await refresh();
  }

  /**
   * Deletes one or more saved connections and returns to welcome if the active view was removed.
   *
   * @param ids - Connection ids to delete.
   */
  async function deleteConnections(ids: string[]) {
    if (ids.length === 0) return;
    await Promise.all(ids.map((id) => window.electronAPI.connections.delete(id)));
    if (view.kind === 'detail' && ids.includes(view.id)) {
      setView({ kind: 'welcome' });
    }
    await refresh();
  }

  /**
   * Saves one connection (and optional secrets), introspects it, and returns the row.
   *
   * @param input - Form payload including secrets.
   * @returns Saved connection.
   */
  async function saveOne(input: ConnectionInput): Promise<Connection> {
    const saved = await window.electronAPI.connections.save(input);
    await window.electronAPI.connections.introspect(saved.id);
    return saved;
  }

  /**
   * Persists a connection. Empty database on a server engine expands into
   * one connection per catalog inside a new folder.
   *
   * @param input - Form payload including secrets.
   */
  async function addConnection(input: ConnectionInput) {
    if (engineHasServerCatalog(input.engine) && !input.database.trim()) {
      const listed = await window.electronAPI.connections.listDatabases(input);
      if (!listed.ok) {
        console.warn(listed.error);
      }
      if (listed.ok && listed.databases.length > 0) {
        const folderId = await createFolder(input.kind, input.name.trim());
        let firstId = '';
        for (const database of listed.databases) {
          const child: ConnectionInput = {
            ...input,
            id: makeConnectionId(`${input.name}-${database}`),
            name: `${input.name.trim()} / ${database}`,
            database,
            folderId,
            uri: input.uri ? replaceUriDatabase(input.uri, database) : undefined,
          };
          const saved = await saveOne(child);
          if (!firstId) firstId = saved.id;
        }
        await refresh();
        setView({ kind: 'detail', id: firstId });
        return;
      }
      if (listed.ok && listed.databases.length === 0) {
        const saved = await saveOne(input);
        await refresh();
        setView({ kind: 'detail', id: saved.id });
        window.alert(
          'No user databases found on this server. Saved a server-only connection.',
        );
        return;
      }
    }

    const saved = await saveOne(input);
    await refresh();
    setView({ kind: 'detail', id: saved.id });
  }

  const subtitle =
    view.kind === 'add'
      ? 'new connection'
      : view.kind === 'sync'
        ? 'sync'
        : active
          ? `${active.database || active.name}`
          : 'ready';

  const jobActive = syncJob !== null;
  const showSyncView = view.kind === 'sync' || jobActive;

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-background text-foreground">
      <TitleBar
        subtitle={subtitle}
        job={syncJob}
        syncActive={view.kind === 'sync'}
        onOpenSync={() => openSync()}
        updateState={updateState}
        onOpenUpdate={() => setUpdateDialogOpen(true)}
      />
      <div className="flex min-h-0 flex-1">
        <AppSidebar
          connections={connections}
          folders={folders}
          activeId={activeId}
          syncActive={view.kind === 'sync'}
          syncRunning={syncJob?.phase === 'running'}
          onSelect={(id) => setView({ kind: 'detail', id })}
          onAdd={() => setView({ kind: 'add' })}
          onSync={(sourceId) => openSync(sourceId)}
          onCreateFolder={(kind) => createFolder(kind)}
          onUpdateFolder={updateFolder}
          onDeleteFolder={deleteFolder}
          onRefreshFolder={refreshFolder}
          onRefreshConnections={refreshConnections}
          onMoveConnections={moveConnections}
          onRenameConnection={renameConnection}
          onDeleteConnections={deleteConnections}
          updateState={updateState}
          onOpenUpdates={openUpdateCheck}
        />
        <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-background">
          {showSyncView ? (
            <div className={cn('h-full min-h-0', view.kind !== 'sync' && 'hidden')}>
              <SyncView
                connections={connections}
                initialSourceId={view.kind === 'sync' ? view.sourceId : syncReturnSourceId}
                onClose={closeSync}
                onRefresh={refresh}
                onJobChange={setSyncJob}
              />
            </div>
          ) : null}
          {view.kind !== 'sync' ? (
            <div className="h-full min-h-0">
              {view.kind === 'add' ? (
                <AddConnectionView onCancel={() => setView({ kind: 'welcome' })} onSave={addConnection} />
              ) : active ? (
                <ConnectionDetailView
                  connection={active}
                  onSync={(id) => openSync(id)}
                  onRefresh={refresh}
                  onDeleted={async () => {
                    await refresh();
                    setView({ kind: 'welcome' });
                  }}
                />
              ) : (
                <WelcomeView
                  hasConnections={connections.length > 0}
                  onAdd={() => setView({ kind: 'add' })}
                  onSync={() => openSync()}
                />
              )}
            </div>
          ) : null}
        </main>
      </div>
      <UpdateDialog
        open={updateDialogOpen}
        onOpenChange={setUpdateDialogOpen}
        state={updateState}
        onCheck={() => void window.electronAPI.updates.check()}
        onDownload={() => void window.electronAPI.updates.download()}
        onInstall={() => void window.electronAPI.updates.install()}
        onOpenRelease={() => void window.electronAPI.updates.openRelease()}
      />
    </div>
  );
}
