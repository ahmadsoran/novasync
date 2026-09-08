import { useCallback, useEffect, useState } from 'react';
import { TitleBar } from '@/components/title-bar';
import { AppSidebar } from '@/components/app-sidebar';
import { WelcomeView } from '@/components/welcome-view';
import { AddConnectionView } from '@/components/add-connection-view';
import { ConnectionDetailView } from '@/components/connection-detail-view';
import { SyncView } from '@/components/sync-view';
import type { Connection, ConnectionInput } from '@shared/types';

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
  const [view, setView] = useState<View>({ kind: 'welcome' });

  const refresh = useCallback(async () => {
    const list = await window.electronAPI.connections.list();
    setConnections(list);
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
   * Persists a connection, introspects it, and shows the detail view.
   *
   * @param input - Form payload including secrets.
   */
  async function addConnection(input: ConnectionInput) {
    const saved = await window.electronAPI.connections.save(input);
    const result = await window.electronAPI.connections.introspect(saved.id);
    await refresh();
    setView({ kind: 'detail', id: saved.id });
    if (!result.ok && result.error) {
      console.warn(result.error);
    }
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
          activeId={activeId}
          syncActive={view.kind === 'sync'}
          onSelect={(id) => setView({ kind: 'detail', id })}
          onAdd={() => setView({ kind: 'add' })}
          onSync={() => openSync()}
        />
        <main className="min-h-0 min-w-0 flex-1 overflow-hidden bg-background">
          {view.kind === 'add' ? (
            <AddConnectionView onCancel={() => setView({ kind: 'welcome' })} onSave={addConnection} />
          ) : view.kind === 'sync' ? (
            <SyncView
              connections={connections}
              initialSourceId={view.sourceId}
              onClose={closeSync}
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
