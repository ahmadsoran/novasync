'use client'

import { PlusIcon, RefreshCwIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'
import { ENGINE_LABELS, type Connection } from '@/lib/db-data'
import { KindGlyph, StatusDot } from '@/components/db-visuals'

function ConnectionButton({
  connection,
  active,
  onSelect,
}: {
  connection: Connection
  active: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'group flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors',
        active
          ? 'bg-sidebar-accent text-sidebar-accent-foreground'
          : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground',
      )}
    >
      <KindGlyph kind={connection.kind} className="size-7" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-sm font-medium">{connection.name}</span>
          <StatusDot status={connection.status} />
        </span>
        <span className="block truncate font-mono text-xs text-muted-foreground">
          {connection.provider ?? ENGINE_LABELS[connection.engine]} · {connection.database}
        </span>
      </span>
    </button>
  )
}

function Group({
  label,
  count,
  children,
}: {
  label: string
  count: number
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between px-2 py-1">
        <span className="font-mono text-[0.65rem] font-medium tracking-widest text-muted-foreground uppercase">
          {label}
        </span>
        <span className="font-mono text-[0.65rem] text-muted-foreground/70">{count}</span>
      </div>
      <div className="flex flex-col gap-0.5">{children}</div>
    </div>
  )
}

export function AppSidebar({
  connections,
  activeId,
  onSelect,
  onAdd,
  onSync,
}: {
  connections: Connection[]
  activeId: string | null
  onSelect: (id: string) => void
  onAdd: () => void
  onSync: () => void
}) {
  const cloud = connections.filter((c) => c.kind === 'cloud')
  const local = connections.filter((c) => c.kind === 'local')

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-sidebar">
      <div className="flex items-center justify-between px-3 py-3">
        <div className="flex flex-col">
          <span className="text-sm font-semibold text-sidebar-foreground">Connections</span>
          <span className="font-mono text-xs text-muted-foreground">
            {connections.length} databases
          </span>
        </div>
        <Button size="icon-sm" variant="ghost" onClick={onAdd} aria-label="Add connection">
          <PlusIcon />
        </Button>
      </div>

      <ScrollArea className="flex-1">
        <div className="flex flex-col gap-4 px-2 pb-2">
          <Group label="Cloud" count={cloud.length}>
            {cloud.map((c) => (
              <ConnectionButton
                key={c.id}
                connection={c}
                active={c.id === activeId}
                onSelect={() => onSelect(c.id)}
              />
            ))}
          </Group>
          <Group label="Local" count={local.length}>
            {local.map((c) => (
              <ConnectionButton
                key={c.id}
                connection={c}
                active={c.id === activeId}
                onSelect={() => onSelect(c.id)}
              />
            ))}
          </Group>

          <button
            type="button"
            onClick={onAdd}
            className="flex items-center justify-center gap-1.5 rounded-md border border-dashed border-border px-2 py-2 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
          >
            <PlusIcon className="size-3.5" />
            Add connection
          </button>
        </div>
      </ScrollArea>

      <div className="border-t border-border p-3">
        <Button className="w-full" onClick={onSync}>
          <RefreshCwIcon data-icon="inline-start" />
          Sync databases
        </Button>
      </div>
    </aside>
  )
}
