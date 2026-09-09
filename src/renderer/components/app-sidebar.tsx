import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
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

/** Current sidebar width (`w-64`); also the smallest allowed size. */
const SIDEBAR_MIN_WIDTH = 256;
/** Sidebar may grow up to this share of the window. */
const SIDEBAR_MAX_RATIO = 0.55;
/** localStorage key for the last dragged sidebar width. */
const SIDEBAR_WIDTH_KEY = 'novasync.sidebarWidth';

/**
 * Clamps a sidebar width between the current default (minimum) and a window-relative max.
 *
 * @param width - Requested pixel width.
 * @returns Width that fits the allowed range.
 */
function clampSidebarWidth(width: number): number {
  const max =
    typeof window === 'undefined'
      ? 560
      : Math.max(SIDEBAR_MIN_WIDTH, Math.floor(window.innerWidth * SIDEBAR_MAX_RATIO));
  return Math.min(max, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

/**
 * Reads the last sidebar width from localStorage, clamped to the allowed range.
 *
 * @returns Pixel width, or the default minimum when unset or invalid.
 */
function readStoredSidebarWidth(): number {
  try {
    const raw = localStorage.getItem(SIDEBAR_WIDTH_KEY);
    if (!raw) return SIDEBAR_MIN_WIDTH;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return SIDEBAR_MIN_WIDTH;
    return clampSidebarWidth(parsed);
  } catch {
    return SIDEBAR_MIN_WIDTH;
  }
}

/**
 * Persists the sidebar width so the next launch keeps the user's size.
 *
 * @param width - Pixel width to store.
 */
function persistSidebarWidth(width: number): void {
  try {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width));
  } catch {
    // Storage may be unavailable in locked-down sessions; width still works in-memory.
  }
}

/**
 * True when a connection's name, engine, host, or database matches the query.
 *
 * @param connection - Connection to test.
 * @param query - Lowercased trimmed search text.
 * @returns Whether the connection should stay visible.
 */
function connectionMatchesQuery(connection: Connection, query: string): boolean {
  if (!query) return true;
  const haystack = [
    connection.name,
    connection.database,
    connection.host,
    connection.username,
    connection.provider,
    connection.engine,
    ENGINE_LABELS[connection.engine],
    connection.filePath,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return haystack.includes(query);
}

/**
 * True when a folder name matches the query.
 *
 * @param folder - Folder to test.
 * @param query - Lowercased trimmed search text.
 * @returns Whether the folder name itself is a hit.
 */
function folderMatchesQuery(folder: ConnectionFolder, query: string): boolean {
  if (!query) return true;
  return folder.name.toLowerCase().includes(query);
}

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
 * @param forceOpen - When searching, keep the folder expanded so matches stay visible.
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
  forceOpen,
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
  forceOpen?: boolean;
}) {
  const [draft, setDraft] = useState(folder.name);
  const open = forceOpen || !folder.collapsed;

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
 * Width can grow from the current size via the right-edge drag handle.
 * One search field filters Cloud and Local together.
 *
 * @param connections - Saved connections.
 * @param folders - User folders nested under Cloud / Local.
 * @param activeId - Currently selected connection id.
 * @param onSelect - Opens a connection detail view.
 * @param onAdd - Opens the add-connection form.
 * @param onSync - Opens the sync page.
 * @param syncActive - Whether the sync page is currently showing.
 * @param syncRunning - Whether a sync job is in flight (may be on another page).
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
  syncRunning,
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
  syncRunning?: boolean;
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
  const [query, setQuery] = useState('');
  const [width, setWidth] = useState(readStoredSidebarWidth);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const widthRef = useRef(width);
  widthRef.current = width;

  const needle = query.trim().toLowerCase();
  const searching = needle.length > 0;

  const visible = useMemo(
    () => connections.filter((c) => connectionMatchesQuery(c, needle)),
    [connections, needle],
  );
  const cloud = visible.filter((c) => c.kind === 'cloud');
  const local = visible.filter((c) => c.kind === 'local');

  useEffect(() => {
    /**
     * Re-clamps the stored width if the window shrinks below the last size.
     */
    function onWindowResize() {
      setWidth((current) => {
        const next = clampSidebarWidth(current);
        if (next !== current) persistSidebarWidth(next);
        return next;
      });
    }
    window.addEventListener('resize', onWindowResize);
    return () => window.removeEventListener('resize', onWindowResize);
  }, []);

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
   * Starts a horizontal drag to grow or shrink the sidebar.
   *
   * @param event - Pointer down on the resize handle.
   */
  function onResizePointerDown(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startX: event.clientX, startWidth: widthRef.current };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }

  /**
   * Updates width while the resize handle is dragged. Cannot go below the original size.
   *
   * @param event - Pointer move after capture.
   */
  function onResizePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return;
    const next = clampSidebarWidth(
      dragRef.current.startWidth + (event.clientX - dragRef.current.startX),
    );
    setWidth(next);
  }

  /**
   * Ends the resize drag and remembers the new width.
   */
  function onResizePointerUp() {
    if (!dragRef.current) return;
    dragRef.current = null;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    persistSidebarWidth(widthRef.current);
  }

  /**
   * Renders folders then ungrouped connections for one kind.
   *
   * @param kind - Cloud or local.
   * @param list - Connections of that kind (already search-filtered).
   * @returns Sidebar nodes.
   */
  function renderKind(kind: ConnectionKind, list: Connection[]): ReactNode {
    const kindFolders = folders.filter((f) => {
      if (f.kind !== kind) return false;
      if (!searching) return true;
      if (folderMatchesQuery(f, needle)) return true;
      return list.some((c) => c.folderId === f.id);
    });
    const ungrouped = list.filter(
      (c) => !c.folderId || !folders.some((f) => f.kind === kind && f.id === c.folderId),
    );
    const emptyLabel = searching
      ? 'No matches.'
      : kind === 'cloud'
        ? 'No cloud sources yet.'
        : 'No local targets yet.';

    return (
      <>
        {kindFolders.map((folder) => {
          const inFolder = list.filter((c) => c.folderId === folder.id);
          // Folder-name hits keep every child visible so the user can browse the match.
          const folderConnections =
            searching && folderMatchesQuery(folder, needle)
              ? connections.filter((c) => c.folderId === folder.id)
              : inFolder;
          return (
            <FolderBlock
              key={folder.id}
              folder={folder}
              connections={folderConnections}
              activeId={activeId}
              renaming={renamingId === folder.id}
              forceOpen={searching}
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
          );
        })}
        {list.length === 0 && kindFolders.length === 0 ? (
          <p className="px-2 py-1 text-xs text-muted-foreground">{emptyLabel}</p>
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
    <aside
      className="relative flex h-full min-h-0 shrink-0 flex-col border-r border-border bg-sidebar"
      style={{ width }}
    >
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

      <div className="px-3 pb-2">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search connections"
            aria-label="Search local and cloud connections"
            className="h-8 pr-8 pl-8 text-xs"
          />
          {searching ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <XIcon className="size-3.5" />
            </button>
          ) : null}
        </div>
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
          <RefreshCwIcon
            data-icon="inline-start"
            className={cn(syncRunning && 'animate-spin')}
          />
          {syncRunning ? 'Sync in progress' : 'Sync databases'}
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

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        aria-valuemin={SIDEBAR_MIN_WIDTH}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={onResizePointerDown}
        onPointerMove={onResizePointerMove}
        onPointerUp={onResizePointerUp}
        onPointerCancel={onResizePointerUp}
        onKeyDown={(event) => {
          // Arrow keys nudge width so keyboard users can grow the rail too.
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          const delta = event.key === 'ArrowRight' ? 16 : -16;
          const next = clampSidebarWidth(widthRef.current + delta);
          setWidth(next);
          persistSidebarWidth(next);
        }}
        className="absolute inset-y-0 right-0 z-10 w-1.5 cursor-col-resize touch-none bg-transparent hover:bg-primary/30 active:bg-primary/50"
      />
    </aside>
  );
}
