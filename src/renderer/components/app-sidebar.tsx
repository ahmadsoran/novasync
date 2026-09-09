import { useState, type MouseEvent, type ReactNode } from 'react';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  PlusIcon,
  RefreshCwIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { ENGINE_LABELS } from '@shared/engines';
import { FOLDER_COLOR_PALETTE } from '@shared/uri';
import type { Connection, ConnectionFolder, ConnectionKind } from '@shared/types';
import { KindGlyph, StatusDot } from '@/components/db-visuals';
import {
  ContextMenu,
  type ContextMenuItem,
} from '@/components/context-menu';

/**
 * Sidebar row for a single saved connection.
 *
 * @param connection - Connection to render.
 * @param active - Whether this row is selected.
 * @param onSelect - Selection handler.
 * @param onContextMenu - Right-click handler.
 */
function ConnectionButton({
  connection,
  active,
  onSelect,
  onContextMenu,
}: {
  connection: Connection;
  active: boolean;
  onSelect: () => void;
  onContextMenu: (event: MouseEvent) => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      onContextMenu={onContextMenu}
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
 * @param onContextMenu - Right-click to create a folder in this kind.
 * @param children - Folder and connection rows.
 */
function Group({
  label,
  count,
  onContextMenu,
  children,
}: {
  label: string;
  count: number;
  onContextMenu: (event: MouseEvent) => void;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1" onContextMenu={onContextMenu}>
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
 * Collapsible colored folder with nested connections.
 *
 * @param folder - Folder record.
 * @param connections - Connections assigned to this folder.
 * @param activeId - Selected connection id.
 * @param renaming - Whether the name is being edited.
 * @param onSelect - Opens a connection.
 * @param onRename - Commits a new folder name.
 * @param onToggle - Persists collapsed state.
 * @param onFolderMenu - Folder context menu.
 * @param onConnectionMenu - Child connection context menu.
 */
function FolderBlock({
  folder,
  connections,
  activeId,
  renaming,
  onSelect,
  onRename,
  onToggle,
  onFolderMenu,
  onConnectionMenu,
}: {
  folder: ConnectionFolder;
  connections: Connection[];
  activeId: string | null;
  renaming: boolean;
  onSelect: (id: string) => void;
  onRename: (name: string) => void;
  onToggle: () => void;
  onFolderMenu: (event: MouseEvent) => void;
  onConnectionMenu: (event: MouseEvent, connection: Connection) => void;
}) {
  const [draft, setDraft] = useState(folder.name);
  const open = !folder.collapsed;

  return (
    <div className="flex flex-col">
      <div
        className="flex items-center gap-1 rounded-md px-1 py-1 hover:bg-sidebar-accent/40"
        onContextMenu={onFolderMenu}>
        <button
          type="button"
          onClick={onToggle}
          className="flex size-6 items-center justify-center text-muted-foreground"
          aria-label={open ? 'Collapse folder' : 'Expand folder'}>
          {open ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
        </button>
        <FolderIcon className="size-3.5 shrink-0" style={{ color: folder.color }} />
        {renaming ? (
          <Input
            autoFocus
            value={draft}
            className="h-6 px-1 text-xs"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => onRename(draft)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onRename(draft);
              if (e.key === 'Escape') onRename(folder.name);
            }}
          />
        ) : (
          <button
            type="button"
            onClick={onToggle}
            className="min-w-0 flex-1 truncate text-left text-xs font-medium">
            {folder.name}
          </button>
        )}
        <span
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: folder.color }}
        />
        <span className="font-mono text-[0.65rem] text-muted-foreground/70">
          {connections.length}
        </span>
      </div>
      {open && (
        <div className="ml-3 flex flex-col gap-0.5 border-l border-border pl-1">
          {connections.length === 0 ? (
            <p className="px-2 py-1 text-xs text-muted-foreground">Empty folder</p>
          ) : (
            connections.map((c) => (
              <ConnectionButton
                key={c.id}
                connection={c}
                active={c.id === activeId}
                onSelect={() => onSelect(c.id)}
                onContextMenu={(event) => onConnectionMenu(event, c)}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Left rail listing saved cloud and local connections, grouped into folders.
 *
 * @param connections - Saved connections.
 * @param folders - User folders nested under Cloud / Local.
 * @param activeId - Currently selected connection id.
 * @param onSelect - Opens a connection detail view.
 * @param onAdd - Opens the add-connection form.
 * @param onSync - Opens the sync page.
 * @param syncActive - Whether the sync page is currently showing.
 * @param onCreateFolder - Creates a folder under Cloud or Local.
 * @param onUpdateFolder - Renames, recolors, or collapses a folder.
 * @param onDeleteFolder - Removes a folder and ungroups its connections.
 * @param onMoveConnection - Assigns a connection to a folder, or null to ungroup.
 */
export function AppSidebar({
  connections,
  folders,
  activeId,
  syncActive,
  onSelect,
  onAdd,
  onSync,
  onCreateFolder,
  onUpdateFolder,
  onDeleteFolder,
  onMoveConnection,
}: {
  connections: Connection[];
  folders: ConnectionFolder[];
  activeId: string | null;
  syncActive?: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onSync: () => void;
  onCreateFolder: (kind: ConnectionKind) => Promise<string>;
  onUpdateFolder: (folder: ConnectionFolder) => Promise<void> | void;
  onDeleteFolder: (id: string) => Promise<void> | void;
  onMoveConnection: (id: string, folderId: string | null) => Promise<void> | void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(
    null,
  );
  const [renamingId, setRenamingId] = useState<string | null>(null);

  const cloud = connections.filter((c) => c.kind === 'cloud');
  const local = connections.filter((c) => c.kind === 'local');

  /**
   * Opens the in-app context menu at the pointer.
   *
   * @param event - Mouse event.
   * @param items - Menu entries.
   */
  function openMenu(event: MouseEvent, items: ContextMenuItem[]) {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ x: event.clientX, y: event.clientY, items });
  }

  /**
   * Menu for a Cloud or Local section (new folder).
   *
   * @param kind - Section kind.
   * @returns Menu items.
   */
  function groupMenu(kind: ConnectionKind): ContextMenuItem[] {
    return [
      {
        type: 'item',
        label: 'New folder',
        onSelect: () => {
          void onCreateFolder(kind).then((id) => setRenamingId(id));
        },
      },
    ];
  }

  /**
   * Menu for a folder row.
   *
   * @param folder - Target folder.
   * @returns Menu items.
   */
  function folderMenu(folder: ConnectionFolder): ContextMenuItem[] {
    return [
      { type: 'item', label: 'Rename', onSelect: () => setRenamingId(folder.id) },
      { type: 'label', label: 'Color' },
      {
        type: 'colors',
        value: folder.color,
        colors: FOLDER_COLOR_PALETTE,
        onSelect: (color) => {
          void onUpdateFolder({ ...folder, color });
        },
      },
      {
        type: 'item',
        label: folder.collapsed ? 'Expand' : 'Collapse',
        onSelect: () => {
          void onUpdateFolder({ ...folder, collapsed: !folder.collapsed });
        },
      },
      { type: 'separator' },
      {
        type: 'item',
        label: 'Delete folder',
        danger: true,
        onSelect: () => {
          void onDeleteFolder(folder.id);
        },
      },
    ];
  }

  /**
   * Menu for a connection row (move / ungroup).
   *
   * @param connection - Target connection.
   * @returns Menu items.
   */
  function connectionMenu(connection: Connection): ContextMenuItem[] {
    const kindFolders = folders.filter((f) => f.kind === connection.kind);
    const moveItems: ContextMenuItem[] =
      kindFolders.length === 0
        ? [{ type: 'item', label: 'No folders yet', disabled: true, onSelect: () => undefined }]
        : kindFolders.map((f) => ({
            type: 'item' as const,
            label: f.name,
            onSelect: () => {
              void onMoveConnection(connection.id, f.id);
            },
          }));
    return [
      { type: 'submenu', label: 'Move to folder', items: moveItems },
      {
        type: 'item',
        label: 'Remove from folder',
        disabled: !connection.folderId,
        onSelect: () => {
          void onMoveConnection(connection.id, null);
        },
      },
    ];
  }

  /**
   * Renders folders then ungrouped connections for one kind.
   *
   * @param kind - Cloud or local.
   * @param list - Connections of that kind.
   * @returns Sidebar nodes.
   */
  function renderKind(kind: ConnectionKind, list: Connection[]): ReactNode {
    const kindFolders = folders.filter((f) => f.kind === kind);
    const ungrouped = list.filter(
      (c) => !c.folderId || !kindFolders.some((f) => f.id === c.folderId),
    );
    return (
      <>
        {kindFolders.map((folder) => (
          <FolderBlock
            key={folder.id}
            folder={folder}
            connections={list.filter((c) => c.folderId === folder.id)}
            activeId={activeId}
            renaming={renamingId === folder.id}
            onSelect={onSelect}
            onRename={(name) => {
              setRenamingId(null);
              const trimmed = name.trim() || folder.name;
              void onUpdateFolder({ ...folder, name: trimmed });
            }}
            onToggle={() => {
              void onUpdateFolder({ ...folder, collapsed: !folder.collapsed });
            }}
            onFolderMenu={(event) => openMenu(event, folderMenu(folder))}
            onConnectionMenu={(event, connection) =>
              openMenu(event, connectionMenu(connection))
            }
          />
        ))}
        {list.length === 0 && kindFolders.length === 0 ? (
          <p className="px-2 py-1 text-xs text-muted-foreground">
            {kind === 'cloud' ? 'No cloud sources yet.' : 'No local targets yet.'}
          </p>
        ) : (
          ungrouped.map((c) => (
            <ConnectionButton
              key={c.id}
              connection={c}
              active={c.id === activeId}
              onSelect={() => onSelect(c.id)}
              onContextMenu={(event) => openMenu(event, connectionMenu(c))}
            />
          ))
        )}
      </>
    );
  }

  return (
    <aside className="flex h-full min-h-0 w-64 shrink-0 flex-col border-r border-border bg-sidebar">
      <div
        className="flex items-center justify-between px-3 py-3"
        onContextMenu={(event) =>
          openMenu(event, [
            {
              type: 'item',
              label: 'New cloud folder',
              onSelect: () => {
                void onCreateFolder('cloud').then((id) => setRenamingId(id));
              },
            },
            {
              type: 'item',
              label: 'New local folder',
              onSelect: () => {
                void onCreateFolder('local').then((id) => setRenamingId(id));
              },
            },
          ])
        }>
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
          <Group
            label="Cloud"
            count={cloud.length}
            onContextMenu={(event) => openMenu(event, groupMenu('cloud'))}>
            {renderKind('cloud', cloud)}
          </Group>
          <Group
            label="Local"
            count={local.length}
            onContextMenu={(event) => openMenu(event, groupMenu('local'))}>
            {renderKind('local', local)}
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

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          onClose={() => setMenu(null)}
        />
      )}
    </aside>
  );
}
