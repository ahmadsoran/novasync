import { useCallback, useEffect, useState } from 'react';
import { TitleBar } from '@/components/title-bar';
import { AppSidebar } from '@/components/app-sidebar';
import { WelcomeView } from '@/components/welcome-view';
import { AddConnectionView } from '@/components/add-connection-view';
import { ConnectionDetailView } from '@/components/connection-detail-view';
import { SyncView } from '@/components/sync-view';
import type { Connection, ConnectionFolder, ConnectionInput, ConnectionKind } from '@shared/types';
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
 */
export function App() {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [folders, setFolders] = useState<ConnectionFolder[]>([]);
  const [view, setView] = useState<View>({ kind: 'welcome' });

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

  const activeId = view.kind === 'detail' ? view.id : null;
  const active = connections.find((c) => c.id === activeId);

  /**
   * Opens the sync page, optionally preselecting a cloud source.
   *
   * @param sourceId - Connection id to preselect as source.
   */
  function openSync(sourceId?: string) {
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
   * Moves a connection into a folder or out to the kind root.
   *
   * @param id - Connection id.
   * @param folderId - Destination folder, or null to ungroup.
   */
  async function moveConnection(id: string, folderId: string | null) {
    const connection = connections.find((c) => c.id === id);
    if (!connection) return;
    const { status: _status, tables: _tables, lastError: _lastError, ...rest } = connection;
    void _status;
    void _tables;
    void _lastError;
    await window.electronAPI.connections.save({
      ...rest,
      folderId: folderId ?? undefined,
    });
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

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-background text-foreground">
      <TitleBar subtitle={subtitle} />
      <div className="flex min-h-0 flex-1">
        <AppSidebar
          connections={connections}
          folders={folders}
          activeId={activeId}
          syncActive={view.kind === 'sync'}
          onSelect={(id) => setView({ kind: 'detail', id })}
          onAdd={() => setView({ kind: 'add' })}
          onSync={() => openSync()}
          onCreateFolder={(kind) => createFolder(kind)}
          onUpdateFolder={updateFolder}
          onDeleteFolder={deleteFolder}
          onMoveConnection={moveConnection}
        />
        <main className="min-h-0 min-w-0 flex-1 overflow-hidden bg-background">
          {view.kind === 'add' ? (
            <AddConnectionView onCancel={() => setView({ kind: 'welcome' })} onSave={addConnection} />
          ) : view.kind === 'sync' ? (
            <SyncView
              connections={connections}
              initialSourceId={view.sourceId}
              onClose={closeSync}
              onRefresh={refresh}
            />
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
            <WelcomeView onAdd={() => setView({ kind: 'add' })} onSync={() => openSync()} />
          )}
        </main>
      </div>
    </div>
  );
}
