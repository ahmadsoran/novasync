'use client'

import { useState } from 'react'
import { TitleBar } from '@/components/title-bar'
import { AppSidebar } from '@/components/app-sidebar'
import { WelcomeView } from '@/components/welcome-view'
import { AddConnectionView } from '@/components/add-connection-view'
import { ConnectionDetailView } from '@/components/connection-detail-view'
import { SyncDialog } from '@/components/sync-dialog'
import { INITIAL_CONNECTIONS, type Connection } from '@/lib/db-data'

type View = { kind: 'welcome' } | { kind: 'add' } | { kind: 'detail'; id: string }

export default function Page() {
  const [connections, setConnections] = useState<Connection[]>(INITIAL_CONNECTIONS)
  const [view, setView] = useState<View>({ kind: 'welcome' })
  const [syncOpen, setSyncOpen] = useState(false)
  const [syncSource, setSyncSource] = useState<string | undefined>(undefined)

  const activeId = view.kind === 'detail' ? view.id : null
  const active = connections.find((c) => c.id === activeId)

  function openSync(sourceId?: string) {
    setSyncSource(sourceId)
    setSyncOpen(true)
  }

  function addConnection(connection: Connection) {
    setConnections((prev) => [...prev, connection])
    setView({ kind: 'detail', id: connection.id })
  }

  const subtitle =
    view.kind === 'add'
      ? 'new connection'
      : active
        ? `${active.database}`
        : 'ready'

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-background text-foreground">
      <TitleBar subtitle={subtitle} />
      <div className="flex min-h-0 flex-1">
        <AppSidebar
          connections={connections}
          activeId={activeId}
          onSelect={(id) => setView({ kind: 'detail', id })}
          onAdd={() => setView({ kind: 'add' })}
          onSync={() => openSync()}
        />
        <main className="min-w-0 flex-1 bg-background">
          {view.kind === 'add' ? (
            <AddConnectionView
              onCancel={() => setView({ kind: 'welcome' })}
              onSave={addConnection}
            />
          ) : active ? (
            <ConnectionDetailView connection={active} onSync={(id) => openSync(id)} />
          ) : (
            <WelcomeView onAdd={() => setView({ kind: 'add' })} onSync={() => openSync()} />
          )}
        </main>
      </div>

      <SyncDialog
        open={syncOpen}
        onOpenChange={setSyncOpen}
        connections={connections}
        initialSourceId={syncSource}
      />
    </div>
  )
}
