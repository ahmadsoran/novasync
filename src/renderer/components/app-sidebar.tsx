import type { ReactNode } from 'react';
import { PlusIcon, RefreshCwIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { ENGINE_LABELS } from '@shared/engines';
import type { Connection } from '@shared/types';
import { KindGlyph, StatusDot } from '@/components/db-visuals';

/**
 * Sidebar row for a single saved connection.
 *
 * @param connection - Connection to render.
 * @param active - Whether this row is selected.
 * @param onSelect - Selection handler.
 */
function ConnectionButton({
  connection,
  active,
  onSelect,
}: {
  connection: Connection;
  active: boolean;
  onSelect: () => void;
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
          {connection.provider ?? ENGINE_LABELS[connection.engine]} · {connection.database || connection.host}
        </span>
      </span>
    </button>
  );
}

/**
 * Labeled connection group (Cloud / Local).
 *
 * @param label - Section title.
 * @param count - Number of items.
 * @param children - Connection buttons.
 */
function Group({
  label,
  count,
  children,
}: {
  label: string;
  count: number;
  children: ReactNode;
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
  );
}

/**
 * Left rail listing saved cloud and local connections.
 *
 * @param connections - Saved connections.
 * @param activeId - Currently selected connection id.
 * @param onSelect - Opens a connection detail view.
 * @param onAdd - Opens the add-connection form.
 * @param onSync - Opens the sync page.
 * @param syncActive - Whether the sync page is currently showing.
 */
export function AppSidebar({
  connections,
  activeId,
  syncActive,
  onSelect,
  onAdd,
  onSync,
}: {
  connections: Connection[];
  activeId: string | null;
  syncActive?: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onSync: () => void;
}) {
  const cloud = connections.filter((c) => c.kind === 'cloud');
  const local = connections.filter((c) => c.kind === 'local');

  return (
    <aside className="flex h-full min-h-0 w-64 shrink-0 flex-col border-r border-border bg-sidebar">
      <div className="flex items-center justify-between px-3 py-3">
        <div className="flex flex-col">
          <span className="text-sm font-semibold text-sidebar-foreground">Connections</span>
          <span className="font-mono text-xs text-muted-foreground">{connections.length} databases</span>
        </div>
        <Button size="icon-sm" variant="ghost" onClick={onAdd} aria-label="Add connection">
          <PlusIcon />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-4 px-2 pb-2">
          <Group label="Cloud" count={cloud.length}>
            {cloud.length === 0 ? (
              <p className="px-2 py-1 text-xs text-muted-foreground">No cloud sources yet.</p>
            ) : (
              cloud.map((c) => (
                <ConnectionButton
                  key={c.id}
                  connection={c}
                  active={c.id === activeId}
                  onSelect={() => onSelect(c.id)}
                />
              ))
            )}
          </Group>
          <Group label="Local" count={local.length}>
            {local.length === 0 ? (
              <p className="px-2 py-1 text-xs text-muted-foreground">No local targets yet.</p>
            ) : (
              local.map((c) => (
                <ConnectionButton
                  key={c.id}
                  connection={c}
                  active={c.id === activeId}
                  onSelect={() => onSelect(c.id)}
                />
              ))
            )}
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
      </div>

      <div className="border-t border-border p-3">
        <Button className="w-full" onClick={onSync} aria-current={syncActive ? 'page' : undefined}>
          <RefreshCwIcon data-icon="inline-start" />
          Sync databases
        </Button>
      </div>
    </aside>
  );
}
