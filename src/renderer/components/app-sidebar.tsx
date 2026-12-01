import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  CheckIcon,
  CheckSquareIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloudIcon,
  DatabaseIcon,
  FolderIcon,
  FolderInputIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  HardDriveIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { ENGINE_LABELS } from '@shared/engines';
import { FOLDER_COLOR_PALETTE } from '@shared/uri';
import type { Connection, ConnectionFolder, ConnectionKind, UpdateState } from '@shared/types';
import { KindGlyph, StatusDot } from '@/components/db-visuals';
import { ContextMenu, type ContextMenuItem } from '@/components/context-menu';

/** Current sidebar width (`w-64`); also the smallest allowed size. */
const SIDEBAR_MIN_WIDTH = 256;
/** Sidebar may grow up to this share of the window. */
const SIDEBAR_MAX_RATIO = 0.55;
/** localStorage key for the last dragged sidebar width. */
const SIDEBAR_WIDTH_KEY = 'novasync.sidebarWidth';

type OpenMenuState = {
  x: number;
  y: number;
  items: ContextMenuItem[];
  source?: 'add' | 'move';
};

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
 * Sidebar row for a single saved connection with multi-select and inline rename support.
 */
function ConnectionButton({
  connection,
  active,
  selected,
  multiSelectMode,
  refreshing,
  renaming,
  onClick,
  onToggleCheck,
  onRename,
  onCancelRename,
  onContextMenu,
}: {
  connection: Connection;
  active: boolean;
  selected: boolean;
  multiSelectMode: boolean;
  refreshing: boolean;
  renaming: boolean;
  onClick: (event: MouseEvent) => void;
  onToggleCheck: () => void;
  onRename: (name: string) => void;
  onCancelRename: () => void;
  onContextMenu: (event: MouseEvent) => void;
}) {
  const [draft, setDraft] = useState(connection.name);
  const renameCancelledRef = useRef(false);

  useEffect(() => {
    if (renaming) {
      renameCancelledRef.current = false;
      setDraft(connection.name);
    }
  }, [renaming, connection.name]);

  if (renaming) {
    return (
      <div className="flex w-full items-center gap-2 rounded-md bg-sidebar-accent/70 px-2 py-1.5">
        <KindGlyph kind={connection.kind} className="size-7" />
        <Input
          autoFocus
          value={draft}
          className="h-7 flex-1 px-2 text-xs"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (renameCancelledRef.current) return;
            onRename(draft);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onRename(draft);
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              renameCancelledRef.current = true;
              onCancelRename();
            }
          }}
        />
      </div>
    );
  }

  return (
    <div
      onContextMenu={onContextMenu}
      className={cn(
        'group relative flex w-full items-center rounded-md transition-colors',
        selected
          ? 'bg-primary/14 text-sidebar-foreground ring-1 ring-inset ring-primary/40'
          : active
            ? 'bg-sidebar-accent text-sidebar-accent-foreground'
            : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground',
      )}
    >
      <button
        type="button"
        onClick={onClick}
        aria-current={active ? 'true' : undefined}
        title={
          connection.status === 'error' && connection.lastError
            ? connection.lastError
            : `${connection.name} (${connection.database || connection.host})`
        }
        className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 pr-1 pl-2 text-left"
      >
        <KindGlyph kind={connection.kind} className="size-7" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium">{connection.name}</span>
            {refreshing ? (
              <RefreshCwIcon className="size-3 shrink-0 animate-spin text-muted-foreground" />
            ) : (
              <StatusDot status={connection.status} />
            )}
          </span>
          <span className="block truncate font-mono text-xs text-muted-foreground">
            {connection.provider ?? ENGINE_LABELS[connection.engine]} ·{' '}
            {connection.database || connection.host}
          </span>
        </span>
      </button>
      <button
        type="button"
        role="checkbox"
        aria-checked={selected}
        aria-label={selected ? `Deselect ${connection.name}` : `Select ${connection.name}`}
        title={selected ? 'Deselect (⌘/Ctrl+Click)' : 'Select for bulk actions (⌘/Ctrl+Click)'}
        onClick={(e) => {
          e.stopPropagation();
          onToggleCheck();
        }}
        className={cn(
          'mr-1.5 flex size-5 shrink-0 items-center justify-center rounded transition-opacity',
          selected || multiSelectMode
            ? 'opacity-100'
            : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
        )}
      >
        <span
          className={cn(
            'flex size-3.5 items-center justify-center rounded-[4px] border transition-colors',
            selected
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-muted-foreground/45 bg-background/40 hover:border-foreground/70',
          )}
        >
          {selected ? <CheckIcon className="size-2.5 stroke-[2.5]" /> : null}
        </span>
      </button>
    </div>
  );
}

/**
 * Labeled connection group (Cloud / Local) with quick folder creation.
 */
function Group({
  kind,
  label,
  count,
  onCreateFolder,
  onContextMenu,
  children,
}: {
  kind: ConnectionKind;
  label: string;
  count: number;
  onCreateFolder: () => void;
  onContextMenu: (event: MouseEvent) => void;
  children: ReactNode;
}) {
  const Icon = kind === 'cloud' ? CloudIcon : HardDriveIcon;
  return (
    <div className="flex flex-col gap-1" onContextMenu={onContextMenu}>
      <div className="group/sec flex items-center justify-between px-2 py-1">
        <span className="flex items-center gap-1.5 font-mono text-[0.65rem] font-medium tracking-widest text-muted-foreground uppercase">
          <Icon className="size-3 opacity-75" />
          {label}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onCreateFolder}
            title={`New ${label.toLowerCase()} folder`}
            aria-label={`New ${label.toLowerCase()} folder`}
            className="flex size-5 items-center justify-center rounded text-muted-foreground opacity-0 transition-all group-hover/sec:opacity-100 hover:bg-sidebar-accent hover:text-foreground focus-visible:opacity-100"
          >
            <FolderPlusIcon className="size-3" />
          </button>
          <span className="font-mono text-[0.65rem] text-muted-foreground/70">{count}</span>
        </div>
      </div>
      <div className="flex flex-col gap-0.5">{children}</div>
    </div>
  );
}

/**
 * Collapsible colored folder with nested connections and a folder-wide refresh button.
 */
function FolderBlock({
  folder,
  connections,
  activeId,
  selectedSet,
  multiSelectMode,
  refreshing,
  refreshingConnectionIds,
  canRefresh,
  renaming,
  renamingConnectionId,
  onSelectClick,
  onToggleCheck,
  onRename,
  onCancelRename,
  onRenameConnection,
  onCancelRenameConnection,
  onToggle,
  onRefresh,
  onFolderMenu,
  onConnectionMenu,
  forceOpen,
}: {
  folder: ConnectionFolder;
  connections: Connection[];
  activeId: string | null;
  selectedSet: Set<string>;
  multiSelectMode: boolean;
  refreshing: boolean;
  refreshingConnectionIds: Set<string>;
  canRefresh: boolean;
  renaming: boolean;
  renamingConnectionId: string | null;
  onSelectClick: (connection: Connection, event: MouseEvent) => void;
  onToggleCheck: (id: string) => void;
  onRename: (name: string) => void;
  onCancelRename: () => void;
  onRenameConnection: (id: string, name: string) => void;
  onCancelRenameConnection: () => void;
  onToggle: () => void;
  onRefresh: () => void;
  onFolderMenu: (event: MouseEvent) => void;
  onConnectionMenu: (event: MouseEvent, connection: Connection) => void;
  forceOpen?: boolean;
}) {
  const [draft, setDraft] = useState(folder.name);
  const renameCancelledRef = useRef(false);
  const open = forceOpen || !folder.collapsed;
  const FolderGlyph = open ? FolderOpenIcon : FolderIcon;

  useEffect(() => {
    if (renaming) {
      renameCancelledRef.current = false;
      setDraft(folder.name);
    }
  }, [renaming, folder.name]);

  return (
    <div className="flex flex-col">
      <div
        className="flex items-center gap-1 rounded-md px-1 py-1 hover:bg-sidebar-accent/40"
        onContextMenu={onFolderMenu}
      >
        <button
          type="button"
          onClick={onToggle}
          className="flex size-6 items-center justify-center text-muted-foreground"
          aria-label={open ? 'Collapse folder' : 'Expand folder'}
        >
          {open ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
        </button>
        <FolderGlyph className="size-3.5 shrink-0" style={{ color: folder.color }} />
        {renaming ? (
          <Input
            autoFocus
            value={draft}
            className="h-6 flex-1 px-1.5 text-xs"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (renameCancelledRef.current) return;
              onRename(draft);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onRename(draft);
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                renameCancelledRef.current = true;
                onCancelRename();
              }
            }}
          />
        ) : (
          <button
            type="button"
            onClick={onToggle}
            className="min-w-0 flex-1 truncate text-left text-xs font-medium"
          >
            {folder.name}
          </button>
        )}
        <span className="font-mono text-[0.65rem] text-muted-foreground/70">
          {connections.length}
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRefresh();
          }}
          disabled={refreshing || !canRefresh}
          title={refreshing ? 'Refreshing databases...' : 'Refresh all databases'}
          aria-label={`Refresh databases in ${folder.name}`}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
        >
          <RefreshCwIcon className={cn('size-3', refreshing && 'animate-spin')} />
        </button>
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
                selected={selectedSet.has(c.id)}
                multiSelectMode={multiSelectMode}
                refreshing={refreshing || refreshingConnectionIds.has(c.id)}
                renaming={renamingConnectionId === c.id}
                onClick={(event) => onSelectClick(c, event)}
                onToggleCheck={() => onToggleCheck(c.id)}
                onRename={(name) => onRenameConnection(c.id, name)}
                onCancelRename={onCancelRenameConnection}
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
 * Left rail listing saved cloud and local connections, grouped into folders,
 * with quick add menu (`New connection`, `New folder`), folder refresh, and
 * multi-select bulk move/refresh/delete.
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
  onRefreshFolder,
  onRefreshConnections,
  onMoveConnections,
  onRenameConnection,
  onDeleteConnections,
  updateState,
  onOpenUpdates,
}: {
  connections: Connection[];
  folders: ConnectionFolder[];
  activeId: string | null;
  syncActive?: boolean;
  syncRunning?: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onSync: (sourceId?: string) => void;
  onCreateFolder: (kind: ConnectionKind) => Promise<string>;
  onUpdateFolder: (folder: ConnectionFolder) => Promise<void> | void;
  onDeleteFolder: (id: string) => Promise<void> | void;
  onRefreshFolder: (id: string) => Promise<void> | void;
  onRefreshConnections: (ids: string[]) => Promise<void> | void;
  onMoveConnections: (ids: string[], folderId: string | null) => Promise<void> | void;
  onRenameConnection: (id: string, name: string) => Promise<void> | void;
  onDeleteConnections: (ids: string[]) => Promise<void> | void;
  updateState?: UpdateState | null;
  onOpenUpdates?: () => void;
}) {
  const [menu, setMenu] = useState<OpenMenuState | null>(null);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renamingConnectionId, setRenamingConnectionId] = useState<string | null>(null);
  const [refreshingFolderIds, setRefreshingFolderIds] = useState<Set<string>>(() => new Set());
  const [refreshingConnectionIds, setRefreshingConnectionIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [query, setQuery] = useState('');
  const [width, setWidth] = useState(readStoredSidebarWidth);

  const addBtnRef = useRef<HTMLButtonElement>(null);
  const moveBtnRef = useRef<HTMLButtonElement>(null);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const widthRef = useRef(width);
  widthRef.current = width;

  const needle = query.trim().toLowerCase();
  const searching = needle.length > 0;

  const visible = useMemo(
    () => connections.filter((c) => connectionMatchesQuery(c, needle)),
    [connections, needle],
  );
  const cloud = useMemo(() => visible.filter((c) => c.kind === 'cloud'), [visible]);
  const local = useMemo(() => visible.filter((c) => c.kind === 'local'), [visible]);

  const connectionIdSet = useMemo(() => new Set(connections.map((c) => c.id)), [connections]);
  const validSelectedIds = useMemo(
    () => selectedIds.filter((id) => connectionIdSet.has(id)),
    [selectedIds, connectionIdSet],
  );
  const selectedSet = useMemo(() => new Set(validSelectedIds), [validSelectedIds]);
  const multiSelectMode = validSelectedIds.length > 0;
  const selectedConnections = useMemo(
    () => connections.filter((c) => selectedSet.has(c.id)),
    [connections, selectedSet],
  );

  // Visual top-to-bottom order of rendered connection ids for Shift+Click range selection.
  const visibleOrder = useMemo(() => {
    const collect = (kind: ConnectionKind, list: Connection[]) => {
      const ids: string[] = [];
      const kindFolders = folders.filter((f) => {
        if (f.kind !== kind) return false;
        if (!searching) return true;
        if (folderMatchesQuery(f, needle)) return true;
        return list.some((c) => c.folderId === f.id);
      });
      for (const folder of kindFolders) {
        const open = searching || !folder.collapsed;
        if (!open) continue;
        const folderConnections =
          searching && folderMatchesQuery(folder, needle)
            ? connections.filter((c) => c.folderId === folder.id)
            : list.filter((c) => c.folderId === folder.id);
        for (const c of folderConnections) ids.push(c.id);
      }
      const ungrouped = list.filter(
        (c) => !c.folderId || !folders.some((f) => f.kind === kind && f.id === c.folderId),
      );
      for (const c of ungrouped) ids.push(c.id);
      return ids;
    };
    return [...collect('cloud', cloud), ...collect('local', local)];
  }, [folders, connections, cloud, local, searching, needle]);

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

  useEffect(() => {
    if (!multiSelectMode) return;
    /**
     * Clears multi-selection on Escape when no menu or inline rename is open.
     *
     * @param event - Keyboard event.
     */
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (menu || renamingFolderId || renamingConnectionId || pendingDeleteIds.length > 0) {
        return;
      }
      setSelectedIds([]);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [multiSelectMode, menu, renamingFolderId, renamingConnectionId, pendingDeleteIds.length]);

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
   * Opens or toggles the `+` menu in the sidebar header.
   */
  function toggleAddMenu() {
    if (menu?.source === 'add') {
      setMenu(null);
      return;
    }
    const rect = addBtnRef.current?.getBoundingClientRect();
    const x = rect ? rect.left : 16;
    const y = rect ? rect.bottom + 6 : 72;
    setMenu({
      x,
      y,
      source: 'add',
      items: [
        {
          type: 'item',
          label: 'New connection',
          icon: <DatabaseIcon className="size-3.5" />,
          onSelect: onAdd,
        },
        { type: 'separator' },
        {
          type: 'item',
          label: 'New cloud folder',
          icon: <FolderPlusIcon className="size-3.5 text-cloud" />,
          onSelect: () => {
            void onCreateFolder('cloud').then((id) => setRenamingFolderId(id));
          },
        },
        {
          type: 'item',
          label: 'New local folder',
          icon: <FolderPlusIcon className="size-3.5 text-local" />,
          onSelect: () => {
            void onCreateFolder('local').then((id) => setRenamingFolderId(id));
          },
        },
      ],
    });
  }

  /**
   * Refreshes all databases inside one folder while tracking its spinning indicator.
   *
   * @param folderId - Target folder id.
   */
  async function handleRefreshFolder(folderId: string) {
    if (refreshingFolderIds.has(folderId)) return;
    setRefreshingFolderIds((prev) => {
      const next = new Set(prev);
      next.add(folderId);
      return next;
    });
    try {
      await onRefreshFolder(folderId);
    } finally {
      setRefreshingFolderIds((prev) => {
        const next = new Set(prev);
        next.delete(folderId);
        return next;
      });
    }
  }

  /**
   * Refreshes one or more connections with per-row spinning feedback.
   *
   * @param ids - Connection ids to refresh.
   */
  async function handleRefreshConnections(ids: string[]) {
    if (ids.length === 0) return;
    setRefreshingConnectionIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
    try {
      await onRefreshConnections(ids);
    } finally {
      setRefreshingConnectionIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
    }
  }

  /**
   * Handles normal click, Cmd/Ctrl+Click, and Shift+Click on a connection row.
   *
   * @param connection - Clicked connection.
   * @param event - Mouse event.
   */
  function handleConnectionClick(connection: Connection, event: MouseEvent) {
    if (event.shiftKey) {
      const startId = anchorId ?? activeId ?? connection.id;
      const startIdx = visibleOrder.indexOf(startId);
      const endIdx = visibleOrder.indexOf(connection.id);
      if (startIdx !== -1 && endIdx !== -1) {
        const [from, to] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
        setSelectedIds(visibleOrder.slice(from, to + 1));
      } else {
        setSelectedIds([connection.id]);
      }
      return;
    }

    if (event.metaKey || event.ctrlKey) {
      setSelectedIds((prev) => {
        const base =
          prev.length === 0 && activeId && activeId !== connection.id
            ? [activeId]
            : prev.filter((id) => connectionIdSet.has(id));
        return base.includes(connection.id)
          ? base.filter((id) => id !== connection.id)
          : [...base, connection.id];
      });
      setAnchorId(connection.id);
      return;
    }

    setSelectedIds([]);
    setAnchorId(connection.id);
    onSelect(connection.id);
  }

  /**
   * Toggles a single connection in the multi-select set via its checkbox.
   *
   * @param id - Connection id.
   */
  function toggleCheck(id: string) {
    setSelectedIds((prev) => {
      const valid = prev.filter((item) => connectionIdSet.has(item));
      return valid.includes(id) ? valid.filter((item) => item !== id) : [...valid, id];
    });
    setAnchorId(id);
  }

  /**
   * Moves connections into a folder (or ungroups them) and optionally clears multi-select.
   *
   * @param ids - Connection ids to move.
   * @param folderId - Destination folder id, or null to ungroup.
   * @param clearSelection - Whether to clear multi-select afterward.
   */
  async function handleMoveConnections(
    ids: string[],
    folderId: string | null,
    clearSelection = true,
  ) {
    await onMoveConnections(ids, folderId);
    if (clearSelection) setSelectedIds([]);
  }

  /**
   * Builds the "Move to folder" submenu entries for one or more connections.
   *
   * @param targets - Connections to move.
   * @returns Submenu items.
   */
  function buildMoveFolderItems(targets: Connection[]): ContextMenuItem[] {
    const kinds = new Set(targets.map((c) => c.kind));
    if (kinds.size > 1) {
      return [
        {
          type: 'item',
          label: 'Cloud & local use separate folders',
          disabled: true,
          onSelect: () => undefined,
        },
      ];
    }
    const kind = targets[0]?.kind ?? 'cloud';
    const targetIds = targets.map((c) => c.id);
    const kindFolders = folders.filter((f) => f.kind === kind);
    const items: ContextMenuItem[] =
      kindFolders.length === 0
        ? [{ type: 'item', label: 'No folders yet', disabled: true, onSelect: () => undefined }]
        : kindFolders.map((f) => ({
            type: 'item' as const,
            label: f.name,
            dotColor: f.color,
            onSelect: () => {
              void handleMoveConnections(targetIds, f.id);
            },
          }));
    items.push(
      { type: 'separator' },
      {
        type: 'item',
        label: 'New folder & move...',
        icon: <FolderPlusIcon className="size-3.5" />,
        onSelect: () => {
          void onCreateFolder(kind).then(async (folderId) => {
            await handleMoveConnections(targetIds, folderId);
            setRenamingFolderId(folderId);
          });
        },
      },
    );
    return items;
  }

  /**
   * Menu for a Cloud or Local section (new folder).
   *
   * @param kind - Section kind.
   * @returns Menu items.
   */
  function groupMenu(kind: ConnectionKind): ContextMenuItem[] {
    const sectionConnections = connections.filter((c) => c.kind === kind);
    return [
      {
        type: 'item',
        label: 'New connection',
        icon: <DatabaseIcon className="size-3.5" />,
        onSelect: onAdd,
      },
      {
        type: 'item',
        label: 'New folder',
        icon: <FolderPlusIcon className="size-3.5" />,
        onSelect: () => {
          void onCreateFolder(kind).then((id) => setRenamingFolderId(id));
        },
      },
      ...(sectionConnections.length > 0
        ? [
            { type: 'separator' as const },
            {
              type: 'item' as const,
              label: `Select all ${kind}`,
              icon: <CheckSquareIcon className="size-3.5" />,
              onSelect: () => setSelectedIds(sectionConnections.map((c) => c.id)),
            },
          ]
        : []),
    ];
  }

  /**
   * Menu for a folder row.
   *
   * @param folder - Target folder.
   * @returns Menu items.
   */
  function folderMenu(folder: ConnectionFolder): ContextMenuItem[] {
    const inFolder = connections.filter((c) => c.folderId === folder.id);
    const hasDbs = inFolder.length > 0;
    const refreshing = refreshingFolderIds.has(folder.id);
    return [
      {
        type: 'item',
        label: refreshing ? 'Refreshing databases...' : 'Refresh databases',
        icon: <RefreshCwIcon className={cn('size-3.5', refreshing && 'animate-spin')} />,
        disabled: refreshing || !hasDbs,
        onSelect: () => {
          void handleRefreshFolder(folder.id);
        },
      },
      {
        type: 'item',
        label: 'Select all in folder',
        icon: <CheckSquareIcon className="size-3.5" />,
        disabled: !hasDbs,
        onSelect: () => {
          setSelectedIds(inFolder.map((c) => c.id));
        },
      },
      { type: 'separator' },
      {
        type: 'item',
        label: 'Rename',
        icon: <PencilIcon className="size-3.5" />,
        onSelect: () => setRenamingFolderId(folder.id),
      },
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
        icon: <Trash2Icon className="size-3.5" />,
        danger: true,
        onSelect: () => {
          void onDeleteFolder(folder.id);
        },
      },
    ];
  }

  /**
   * Context menu for one or multiple selected connections.
   *
   * @param connection - Right-clicked connection.
   * @returns Menu items scoped to the multi-selection if applicable, else this connection.
   */
  function connectionMenu(connection: Connection): ContextMenuItem[] {
    const useMulti = selectedSet.has(connection.id) && selectedConnections.length > 1;
    const targets = useMulti ? selectedConnections : [connection];
    const targetIds = targets.map((c) => c.id);
    const hasFolder = targets.some((c) => Boolean(c.folderId));
    const single = targets.length === 1 ? targets[0] : null;

    const items: ContextMenuItem[] = [];
    if (targets.length > 1) {
      items.push({ type: 'label', label: `${targets.length} connections selected` });
    }
    items.push(
      {
        type: 'submenu',
        label: 'Move to folder',
        icon: <FolderInputIcon className="size-3.5" />,
        items: buildMoveFolderItems(targets),
      },
      {
        type: 'item',
        label: 'Remove from folder',
        icon: <XIcon className="size-3.5" />,
        disabled: !hasFolder,
        onSelect: () => {
          void handleMoveConnections(targetIds, null, useMulti);
        },
      },
      {
        type: 'item',
        label: targets.length > 1 ? `Refresh (${targets.length})` : 'Refresh',
        icon: <RefreshCwIcon className="size-3.5" />,
        onSelect: () => {
          void handleRefreshConnections(targetIds);
        },
      },
    );

    if (single) {
      items.push(
        {
          type: 'item',
          label: 'Sync from here',
          icon: <RefreshCwIcon className="size-3.5" />,
          onSelect: () => onSync(single.id),
        },
        {
          type: 'item',
          label: 'Rename',
          icon: <PencilIcon className="size-3.5" />,
          onSelect: () => setRenamingConnectionId(single.id),
        },
        {
          type: 'item',
          label: selectedSet.has(single.id) ? 'Deselect' : 'Select for bulk actions',
          icon: <CheckSquareIcon className="size-3.5" />,
          onSelect: () => toggleCheck(single.id),
        },
      );
    } else {
      items.push({
        type: 'item',
        label: 'Clear selection',
        icon: <XIcon className="size-3.5" />,
        onSelect: () => setSelectedIds([]),
      });
    }

    items.push(
      { type: 'separator' },
      {
        type: 'item',
        label: targets.length > 1 ? `Delete ${targets.length} connections` : 'Delete',
        icon: <Trash2Icon className="size-3.5" />,
        danger: true,
        onSelect: () => setPendingDeleteIds(targetIds),
      },
    );

    return items;
  }

  /**
   * Opens the Move-to-folder menu from the multi-select action bar.
   */
  function toggleBulkMoveMenu() {
    if (menu?.source === 'move') {
      setMenu(null);
      return;
    }
    if (selectedConnections.length === 0) return;
    const rect = moveBtnRef.current?.getBoundingClientRect();
    const x = rect ? rect.left : 16;
    const y = rect ? rect.top - 6 : 200;
    const hasFolder = selectedConnections.some((c) => Boolean(c.folderId));
    const items: ContextMenuItem[] = [
      { type: 'label', label: `Move ${selectedConnections.length} selected` },
      ...buildMoveFolderItems(selectedConnections),
      ...(hasFolder
        ? [
            { type: 'separator' as const },
            {
              type: 'item' as const,
              label: 'Remove from folder',
              icon: <XIcon className="size-3.5" />,
              onSelect: () => {
                void handleMoveConnections(validSelectedIds, null);
              },
            },
          ]
        : []),
    ];
    setMenu({ x, y, source: 'move', items });
  }

  /**
   * Confirms deletion of all pending connections.
   */
  async function confirmDelete() {
    if (pendingDeleteIds.length === 0) return;
    setDeleting(true);
    try {
      const toDelete = pendingDeleteIds;
      await onDeleteConnections(toDelete);
      setSelectedIds((prev) => prev.filter((id) => !toDelete.includes(id)));
      setPendingDeleteIds([]);
    } finally {
      setDeleting(false);
    }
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
          const allInFolder = connections.filter((c) => c.folderId === folder.id);
          const inFolder = list.filter((c) => c.folderId === folder.id);
          // Folder-name hits keep every child visible so the user can browse the match.
          const folderConnections =
            searching && folderMatchesQuery(folder, needle) ? allInFolder : inFolder;
          return (
            <FolderBlock
              key={folder.id}
              folder={folder}
              connections={folderConnections}
              activeId={activeId}
              selectedSet={selectedSet}
              multiSelectMode={multiSelectMode}
              refreshing={refreshingFolderIds.has(folder.id)}
              refreshingConnectionIds={refreshingConnectionIds}
              canRefresh={allInFolder.length > 0}
              renaming={renamingFolderId === folder.id}
              renamingConnectionId={renamingConnectionId}
              forceOpen={searching}
              onSelectClick={handleConnectionClick}
              onToggleCheck={toggleCheck}
              onRename={(name) => {
                setRenamingFolderId(null);
                const trimmed = name.trim() || folder.name;
                void onUpdateFolder({ ...folder, name: trimmed });
              }}
              onCancelRename={() => setRenamingFolderId(null)}
              onRenameConnection={(id, name) => {
                setRenamingConnectionId(null);
                void onRenameConnection(id, name);
              }}
              onCancelRenameConnection={() => setRenamingConnectionId(null)}
              onToggle={() => {
                void onUpdateFolder({ ...folder, collapsed: !folder.collapsed });
              }}
              onRefresh={() => {
                void handleRefreshFolder(folder.id);
              }}
              onFolderMenu={(event) => openMenu(event, folderMenu(folder))}
              onConnectionMenu={(event, connection) => {
                if (!selectedSet.has(connection.id) && validSelectedIds.length > 0) {
                  setSelectedIds([]);
                }
                openMenu(event, connectionMenu(connection));
              }}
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
              selected={selectedSet.has(c.id)}
              multiSelectMode={multiSelectMode}
              refreshing={refreshingConnectionIds.has(c.id)}
              renaming={renamingConnectionId === c.id}
              onClick={(event) => handleConnectionClick(c, event)}
              onToggleCheck={() => toggleCheck(c.id)}
              onRename={(name) => {
                setRenamingConnectionId(null);
                void onRenameConnection(c.id, name);
              }}
              onCancelRename={() => setRenamingConnectionId(null)}
              onContextMenu={(event) => {
                if (!selectedSet.has(c.id) && validSelectedIds.length > 0) {
                  setSelectedIds([]);
                }
                openMenu(event, connectionMenu(c));
              }}
            />
          ))
        )}
      </>
    );
  }

  const pendingDeleteConnections = connections.filter((c) => pendingDeleteIds.includes(c.id));
  const deletePreviewNames = pendingDeleteConnections.slice(0, 4).map((c) => c.name);
  const deleteOverflowCount = Math.max(0, pendingDeleteConnections.length - 4);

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
              label: 'New connection',
              icon: <DatabaseIcon className="size-3.5" />,
              onSelect: onAdd,
            },
            { type: 'separator' },
            {
              type: 'item',
              label: 'New cloud folder',
              icon: <FolderPlusIcon className="size-3.5 text-cloud" />,
              onSelect: () => {
                void onCreateFolder('cloud').then((id) => setRenamingFolderId(id));
              },
            },
            {
              type: 'item',
              label: 'New local folder',
              icon: <FolderPlusIcon className="size-3.5 text-local" />,
              onSelect: () => {
                void onCreateFolder('local').then((id) => setRenamingFolderId(id));
              },
            },
          ])
        }
      >
        <div className="flex flex-col">
          <span className="text-sm font-semibold text-sidebar-foreground">Connections</span>
          <span className="font-mono text-xs text-muted-foreground">
            {connections.length} {connections.length === 1 ? 'database' : 'databases'}
          </span>
        </div>
        <Button
          ref={addBtnRef}
          size="icon-sm"
          variant="ghost"
          onClick={toggleAddMenu}
          aria-expanded={menu?.source === 'add'}
          aria-haspopup="menu"
          aria-label="New connection or folder"
          title="New connection or folder"
        >
          <PlusIcon />
        </Button>
      </div>

      <div className="px-3 pb-2">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query) {
                event.preventDefault();
                setQuery('');
              }
            }}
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
            kind="cloud"
            label="Cloud"
            count={cloud.length}
            onCreateFolder={() => {
              void onCreateFolder('cloud').then((id) => setRenamingFolderId(id));
            }}
            onContextMenu={(event) => openMenu(event, groupMenu('cloud'))}
          >
            {renderKind('cloud', cloud)}
          </Group>
          <Group
            kind="local"
            label="Local"
            count={local.length}
            onCreateFolder={() => {
              void onCreateFolder('local').then((id) => setRenamingFolderId(id));
            }}
            onContextMenu={(event) => openMenu(event, groupMenu('local'))}
          >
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

      {multiSelectMode ? (
        <div className="flex items-center justify-between gap-1 border-t border-border bg-primary/8 px-2.5 py-2">
          <span className="truncate font-mono text-xs font-medium text-foreground">
            {validSelectedIds.length} selected
          </span>
          <div className="flex items-center gap-0.5">
            <Button
              ref={moveBtnRef}
              size="icon-xs"
              variant="ghost"
              onClick={toggleBulkMoveMenu}
              title="Move selected to folder"
              aria-label="Move selected connections to folder"
            >
              <FolderInputIcon className="size-3.5" />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              onClick={() => void handleRefreshConnections(validSelectedIds)}
              title="Refresh selected"
              aria-label="Refresh selected connections"
            >
              <RefreshCwIcon
                className={cn(
                  'size-3.5',
                  validSelectedIds.some((id) => refreshingConnectionIds.has(id)) && 'animate-spin',
                )}
              />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              onClick={() => setPendingDeleteIds(validSelectedIds)}
              title="Delete selected"
              aria-label="Delete selected connections"
              className="text-destructive hover:bg-destructive/15 hover:text-destructive"
            >
              <Trash2Icon className="size-3.5" />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              onClick={() => setSelectedIds([])}
              title="Clear selection (Esc)"
              aria-label="Clear selection"
            >
              <XIcon className="size-3.5" />
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-2 border-t border-border p-3">
        <Button
          className="w-full"
          onClick={() => onSync()}
          aria-current={syncActive ? 'page' : undefined}
        >
          <RefreshCwIcon
            data-icon="inline-start"
            className={cn(syncRunning && 'animate-spin')}
          />
          {syncRunning ? 'Sync in progress' : 'Sync databases'}
        </Button>
        {updateState && onOpenUpdates ? (
          <div className="flex items-center justify-between px-0.5 font-mono text-[11px] text-muted-foreground">
            <span>v{updateState.currentVersion}</span>
            <button
              type="button"
              onClick={onOpenUpdates}
              className={cn(
                'transition-colors hover:text-foreground',
                (updateState.phase === 'available' || updateState.phase === 'downloaded') &&
                  'font-medium text-primary hover:text-primary/80',
              )}
            >
              {updateState.phase === 'checking'
                ? 'Checking…'
                : updateState.phase === 'downloaded'
                  ? `Restart to v${updateState.availableVersion}`
                  : updateState.phase === 'downloading'
                    ? `Updating ${updateState.downloadPercent ?? 0}%`
                    : updateState.phase === 'available'
                      ? `Update v${updateState.availableVersion}`
                      : 'Check for updates'}
            </button>
          </div>
        ) : null}
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          ignoreElement={
            menu.source === 'add'
              ? addBtnRef.current
              : menu.source === 'move'
                ? moveBtnRef.current
                : null
          }
          alignBottom={menu.source === 'move'}
          onClose={() => setMenu(null)}
        />
      )}

      <Dialog
        open={pendingDeleteConnections.length > 0}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDeleteIds([]);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pendingDeleteConnections.length === 1
                ? 'Delete connection?'
                : `Delete ${pendingDeleteConnections.length} connections?`}
            </DialogTitle>
            <DialogDescription>
              {pendingDeleteConnections.length === 1 ? (
                <>
                  This removes{' '}
                  <span className="font-medium text-foreground">
                    {pendingDeleteConnections[0]?.name}
                  </span>{' '}
                  and its saved credentials from NovaSync. Your database itself will not be
                  modified.
                </>
              ) : (
                <>
                  This removes{' '}
                  <span className="font-medium text-foreground">
                    {deletePreviewNames.join(', ')}
                    {deleteOverflowCount > 0 ? `, and ${deleteOverflowCount} more` : ''}
                  </span>{' '}
                  and their saved credentials from NovaSync. Your databases will not be modified.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setPendingDeleteIds([])}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void confirmDelete()} disabled={deleting}>
              {deleting ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
