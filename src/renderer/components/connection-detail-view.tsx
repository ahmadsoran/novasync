import {
  CheckIcon,
  CopyIcon,
  EraserIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldCheckIcon,
  Table2Icon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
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
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { ENGINE_LABELS, getEngineMeta, redactUri } from '@shared/engines';
import { parseConnectionUri, redactStoredUri } from '@shared/uri';
import { formatRows } from '@/lib/format';
import { KindGlyph, statusLabel, StatusDot } from '@/components/db-visuals';
import type { Connection } from '@shared/types';
import { useState } from 'react';

/**
 * Labeled metadata cell on the connection detail card.
 *
 * @param label - Field name.
 * @param value - Field value.
 */
function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className='flex flex-col gap-0.5'>
      <dt className='font-mono text-[0.65rem] tracking-wide text-muted-foreground uppercase'>
        {label}
      </dt>
      <dd className='truncate font-mono text-sm text-foreground'>{value}</dd>
    </div>
  );
}

/**
 * Builds display fields from stored discrete values, falling back to a parsed URI.
 *
 * @param connection - Saved connection.
 * @returns Host, port, database, and a redacted connection string.
 */
function displayFields(connection: Connection): {
  host: string;
  port: string;
  database: string;
  uri: string;
} {
  const parsed = connection.uri
    ? parseConnectionUri(connection.engine, connection.uri)
    : null;
  const meta = getEngineMeta(connection.engine);
  const host = connection.host || parsed?.host || '';
  const port = connection.port || parsed?.port || '';
  const database = connection.database || parsed?.database || '';
  if (connection.uri) {
    return { host, port, database, uri: redactStoredUri(connection.uri) };
  }
  if (meta.usesFile) {
    const file = connection.filePath || host || database;
    return { host, port, database, uri: `${connection.engine}://${file}` };
  }
  return {
    host,
    port,
    database,
    uri: redactUri(
      connection.engine,
      connection.username || parsed?.username || '',
      host,
      port,
      database,
      connection.ssl,
    ),
  };
}

/**
 * Connection overview: URI, fields, introspected resources, refresh and delete.
 *
 * @param connection - Selected connection.
 * @param onSync - Opens the sync page with this connection as source.
 * @param onRefresh - Reloads connections from disk after introspect/delete.
 * @param onDeleted - Navigates away after delete.
 */
export function ConnectionDetailView({
  connection,
  onSync,
  onRefresh,
  onDeleted,
}: {
  connection: Connection;
  onSync: (id: string) => void;
  onRefresh: () => Promise<void> | void;
  onDeleted: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [tableQuery, setTableQuery] = useState('');
  const [clearError, setClearError] = useState('');
  const [copied, setCopied] = useState(false);
  const meta = getEngineMeta(connection.engine);
  const canClearData =
    connection.kind === 'local' && connection.engine === 'redis';
  const fields = displayFields(connection);
  const trimmedTableQuery = tableQuery.trim().toLowerCase();
  const visibleTables = trimmedTableQuery
    ? connection.tables.filter((t) =>
        `${t.schema ? `${t.schema}.` : ''}${t.name}`.toLowerCase().includes(trimmedTableQuery),
      )
    : connection.tables;

  /**
   * Copies the redacted connection string to the clipboard.
   */
  async function copyUri() {
    try {
      await navigator.clipboard.writeText(fields.uri);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  /**
   * Re-runs introspection against the live database.
   */
  async function refreshTables() {
    setBusy(true);
    try {
      await window.electronAPI.connections.introspect(connection.id);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  /**
   * FLUSHDB on a local Redis connection, then re-introspects key groups.
   *
   * @returns Resolves after the user confirms or cancels.
   */
  async function clearData() {
    if (
      !window.confirm(
        'Flush all keys in this Redis database? This cannot be undone.',
      )
    ) {
      return;
    }
    setBusy(true);
    setClearError('');
    try {
      const result = await window.electronAPI.connections.clearData(
        connection.id,
      );
      if (!result.ok) {
        setClearError(result.error ?? 'Failed to clear Redis data');
        return;
      }
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  /**
   * Deletes the connection and its stored secrets.
   */
  async function remove() {
    setBusy(true);
    try {
      await window.electronAPI.connections.delete(connection.id);
      setConfirmDeleteOpen(false);
      await onDeleted();
    } finally {
      setBusy(false);
    }
  }

  const filePath =
    connection.filePath ||
    (meta.usesFile ? fields.host || fields.database : '');

  return (
    <div className='flex h-full min-h-0 flex-col overflow-y-auto'>
      <div className='flex items-start justify-between gap-4 border-b border-border p-5'>
        <div className='flex min-w-0 items-start gap-3'>
          <KindGlyph kind={connection.kind} className='size-10' />
          <div className='min-w-0'>
            <div className='flex items-center gap-2'>
              <h1 className='truncate text-lg font-semibold'>
                {connection.name}
              </h1>
              <Badge variant='secondary' className='capitalize'>
                {connection.kind}
              </Badge>
            </div>
            <div className='mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground'>
              <span>
                {connection.provider ?? ENGINE_LABELS[connection.engine]}
              </span>
              <span className='inline-flex items-center gap-1.5'>
                <StatusDot status={connection.status} />
                {statusLabel(connection.status)}
              </span>
            </div>
            {(connection.lastError || clearError) && (
              <p className='mt-1 font-mono text-xs text-destructive'>
                {clearError || connection.lastError}
              </p>
            )}
          </div>
        </div>
        <div className='flex items-center gap-2'>
          <Button
            variant='outline'
            onClick={() => void refreshTables()}
            disabled={busy}>
            <RefreshCwIcon
              data-icon='inline-start'
              className={cn(busy && 'animate-spin')}
            />
            {busy ? 'Refreshing...' : 'Refresh'}
          </Button>
          {canClearData && (
            <Button
              variant='destructive'
              onClick={() => void clearData()}
              disabled={busy}>
              <EraserIcon data-icon='inline-start' />
              Clear data
            </Button>
          )}
          <Button
            variant='outline'
            onClick={() => setConfirmDeleteOpen(true)}
            disabled={busy}>
            <Trash2Icon data-icon='inline-start' />
            Delete
          </Button>
          <Button onClick={() => onSync(connection.id)}>
            <RefreshCwIcon data-icon='inline-start' />
            Sync
          </Button>
        </div>
      </div>

      <div className='flex flex-col gap-6 p-5'>
        <div className='flex flex-col gap-2'>
          <span className='font-mono text-[0.65rem] tracking-widest text-muted-foreground uppercase'>
            Connection string
          </span>
          <div className='flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2.5'>
            <code className='flex-1 truncate font-mono text-sm text-foreground'>
              {fields.uri || '—'}
            </code>
            <Button
              type='button'
              size='icon-sm'
              variant='ghost'
              onClick={() => void copyUri()}
              aria-label='Copy connection string'>
              {copied ? <CheckIcon /> : <CopyIcon />}
            </Button>
            {connection.ssl && (
              <Badge variant='outline' className='gap-1 text-cloud'>
                <ShieldCheckIcon />
                SSL
              </Badge>
            )}
          </div>
        </div>

        <dl className='grid grid-cols-2 gap-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-3'>
          {meta.usesFile ? (
            <Meta label='File' value={filePath || '—'} />
          ) : (
            <Meta label='Host' value={fields.host || '—'} />
          )}
          {!meta.usesFile && <Meta label='Port' value={fields.port || '—'} />}
          {meta.usesDatabase && (
            <Meta label='Database' value={fields.database || '—'} />
          )}
          {meta.usesAuth && (
            <Meta label='Username' value={connection.username || '—'} />
          )}
          <Meta label='Engine' value={ENGINE_LABELS[connection.engine]} />
          {(meta.usesHost || meta.usesUri) && (
            <Meta
              label='SSL'
              value={connection.ssl ? 'Required' : 'Disabled'}
            />
          )}
          {connection.engine === 'redis' && (
            <Meta label='Redis DB' value={String(connection.redisDb ?? 0)} />
          )}
          {connection.engine === 'mongodb' && connection.authDatabase && (
            <Meta label='Auth database' value={connection.authDatabase} />
          )}
        </dl>

        <div className='flex flex-col gap-2'>
          <div className='flex items-center justify-between gap-3'>
            <span className='flex items-center gap-2 text-sm font-medium'>
              <Table2Icon className='size-4 text-muted-foreground' />
              {meta.resourceLabel}
              <span className='font-mono text-xs text-muted-foreground'>
                {trimmedTableQuery
                  ? `${visibleTables.length}/${connection.tables.length}`
                  : connection.tables.length}
              </span>
            </span>
            {connection.tables.length > 8 && (
              <div className='relative w-56'>
                <SearchIcon className='pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground' />
                <Input
                  value={tableQuery}
                  onChange={(e) => setTableQuery(e.target.value)}
                  placeholder={`Filter ${meta.resourceLabel.toLowerCase()}...`}
                  className='h-7 pr-7 pl-8 text-xs'
                />
                {tableQuery && (
                  <button
                    type='button'
                    onClick={() => setTableQuery('')}
                    aria-label='Clear filter'
                    className='absolute top-1/2 right-1.5 flex size-4 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground'>
                    <XIcon className='size-3' />
                  </button>
                )}
              </div>
            )}
          </div>

          {connection.tables.length === 0 ? (
            <div className='rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground'>
              No {meta.resourceLabel.toLowerCase()} introspected yet. Click
              Refresh to scan this database.
            </div>
          ) : visibleTables.length === 0 ? (
            <div className='rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground'>
              No {meta.resourceLabel.toLowerCase()} match &ldquo;{tableQuery}&rdquo;.
            </div>
          ) : (
            <div className='rounded-lg border border-border'>
              <div className='flex items-center gap-3 border-b border-border bg-muted/40 px-3 py-2 font-mono text-[0.65rem] tracking-wide text-muted-foreground uppercase'>
                <span className='flex-1'>Name</span>
                <span className='w-20 text-right'>Rows</span>
                <span className='w-20 text-right'>Size</span>
              </div>
              {visibleTables.map((t, i) => (
                <div key={`${t.schema ?? ''}.${t.name}`}>
                  {i > 0 && <Separator />}
                  <div className='flex items-center gap-3 px-3 py-2 text-sm'>
                    <span className='flex flex-1 items-center gap-2 truncate'>
                      {t.schema && (
                        <span className='font-mono text-muted-foreground/60'>
                          {t.schema}.
                        </span>
                      )}
                      <span className='truncate font-mono'>{t.name}</span>
                    </span>
                    <span className='w-20 text-right font-mono text-muted-foreground'>
                      {formatRows(t.rows ?? 0)}
                    </span>
                    <span className='w-20 text-right font-mono text-muted-foreground'>
                      {t.sizeBytes ? formatSize(t.sizeBytes) : '—'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <Dialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete connection?</DialogTitle>
            <DialogDescription>
              This removes <span className='font-medium text-foreground'>{connection.name}</span>{' '}
              and its saved credentials from NovaSync. Your database itself will not be modified.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setConfirmDeleteOpen(false)}
              disabled={busy}>
              Cancel
            </Button>
            <Button variant='destructive' onClick={() => void remove()} disabled={busy}>
              {busy ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Formats byte counts for the detail table.
 *
 * @param bytes - Size in bytes.
 * @returns Human-readable size.
 */
function formatSize(bytes: number): string {
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(1)} GB`;
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}
