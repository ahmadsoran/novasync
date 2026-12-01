import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRightIcon,
  ChevronDownIcon,
  RefreshCwIcon,
  SearchIcon,
  Settings2Icon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Field, FieldLabel } from '@/components/ui/field';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { ENGINE_LABELS, getEngineMeta, resourceKey } from '@shared/engines';
import { engineHasServerCatalog } from '@shared/uri';
import type {
  Connection,
  MappingWarning,
  SyncDone,
  SyncProgress,
  SyncResource,
  TermLine,
} from '@shared/types';
import { compactRows } from '@/lib/format';
import { KindGlyph } from '@/components/db-visuals';
import { SyncTerminal } from '@/components/sync-terminal';

type Phase = 'configure' | 'running' | 'done';

/**
 * Live job snapshot for chrome outside SyncView (title bar, sidebar).
 * Null means configure / dismissed — the shell may unmount this page.
 */
export type SyncJobSnapshot = {
  phase: 'running' | 'done';
  progress: SyncProgress | null;
  result: SyncDone | null;
};

/**
 * Collapsible advanced options block under a connection picker.
 *
 * @param children - Toggle rows.
 */
function AdvancedConfig({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className='mt-2'>
      <CollapsibleTrigger
        render={
          <button
            type='button'
            className='flex w-full items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground'
          />
        }>
        <Settings2Icon className='size-3.5' />
        Advanced config
        <ChevronDownIcon
          className={cn(
            'ml-auto size-3.5 transition-transform',
            open && 'rotate-180',
          )}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className='mt-2 flex flex-col gap-2.5 rounded-md border border-border bg-background/50 p-3'>
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * Compact labeled switch used inside Advanced config.
 *
 * @param label - Visible label.
 * @param checked - Current value.
 * @param onChange - Toggle handler.
 */
function ConfigSwitch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className='flex cursor-pointer items-center justify-between gap-2 text-xs'>
      <span className='text-muted-foreground'>{label}</span>
      <Switch size='sm' checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

/**
 * Source or target connection select with advanced toggles underneath.
 *
 * @param role - Whether this picker is the cloud source or local target.
 * @param connection - Currently selected connection, if any.
 * @param options - Connections offered in the dropdown.
 * @param value - Selected connection id.
 * @param onChange - Selection handler.
 * @param hideSelect - Hides the connection dropdown (e.g. when cloning a database).
 * @param children - Advanced config toggles.
 */
function ConnectionPicker({
  role,
  connection,
  options,
  value,
  onChange,
  hideSelect = false,
  children,
}: {
  role: 'source' | 'target';
  connection?: Connection;
  options: Connection[];
  value: string;
  onChange: (v: string) => void;
  hideSelect?: boolean;
  children: ReactNode;
}) {
  const isSource = role === 'source';
  return (
    <div className='flex flex-col rounded-lg border border-border bg-card p-3'>
      <div className='mb-2 flex items-center gap-2'>
        {connection ? (
          <KindGlyph kind={connection.kind} className='size-7' />
        ) : (
          <span className='size-7 rounded-md border border-dashed border-border' />
        )}
        <div className='flex flex-col leading-tight'>
          <span className='font-mono text-[0.65rem] tracking-widest text-muted-foreground uppercase'>
            {isSource ? 'Source · Cloud' : 'Target · Local'}
          </span>
          <span className='text-xs text-muted-foreground'>
            {connection ? ENGINE_LABELS[connection.engine] : 'Not selected'}
          </span>
        </div>
      </div>
      {!hideSelect && (
        <Select value={value} onValueChange={(v) => v && onChange(v)}>
          <SelectTrigger className='w-full max-w-3xs'>
            <SelectValue
              placeholder={
                isSource ? 'Choose a cloud database' : 'Choose a local database'
              }
            />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {options.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                  <span className='text-muted-foreground'>
                    {c.provider ? ` · ${c.provider}` : ''}
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )}
      {children}
    </div>
  );
}

/**
 * Picks a default source id: prefer the caller’s cloud connection, else first cloud.
 *
 * @param connections - Saved connections.
 * @param initialSourceId - Optional preselected cloud source.
 * @returns Connection id or an empty string.
 */
function defaultSourceId(
  connections: Connection[],
  initialSourceId?: string,
): string {
  const cloud = connections.filter((c) => c.kind === 'cloud');
  if (initialSourceId && cloud.some((c) => c.id === initialSourceId))
    return initialSourceId;
  return cloud[0]?.id ?? '';
}

/**
 * Full-page sync flow: pick source/target, choose resources, stream a live terminal.
 *
 * @param connections - Saved connections.
 * @param initialSourceId - Optional preselected cloud source.
 * @param onClose - Leaves the sync page (cancel or done).
 * @param onRefresh - Reloads connections after a clone creates a new local target.
 * @param onJobChange - Pushes running/done state to the shell so chrome can show progress.
 */
export function SyncView({
  connections,
  initialSourceId,
  onClose,
  onRefresh,
  onJobChange,
}: {
  connections: Connection[];
  initialSourceId?: string;
  onClose: () => void;
  onRefresh?: () => Promise<void> | void;
  onJobChange?: (job: SyncJobSnapshot | null) => void;
}) {
  const cloud = useMemo(
    () => connections.filter((c) => c.kind === 'cloud'),
    [connections],
  );
  const local = useMemo(
    () => connections.filter((c) => c.kind === 'local'),
    [connections],
  );

  const [sourceId, setSourceId] = useState(() =>
    defaultSourceId(connections, initialSourceId),
  );
  const [targetId, setTargetId] = useState(() => local[0]?.id ?? '');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [phase, setPhase] = useState<Phase>('configure');
  const [lines, setLines] = useState<TermLine[]>([]);
  const [includeSchema, setIncludeSchema] = useState(true);
  const [continueOnError, setContinueOnError] = useState(false);
  const [dropExisting, setDropExisting] = useState(true);
  const [disableFk, setDisableFk] = useState(true);
  const [clone, setClone] = useState(false);
  const [cloneDatabase, setCloneDatabase] = useState('');
  const [warning, setWarning] = useState<MappingWarning | null>(null);
  const [result, setResult] = useState<SyncDone | null>(null);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const unsubRef = useRef<Array<() => void>>([]);

  const source = connections.find((c) => c.id === sourceId);
  const target = connections.find((c) => c.id === targetId);
  const canClone =
    Boolean(
      source &&
        target &&
        source.engine === target.engine &&
        engineHasServerCatalog(source.engine),
    );
  const resourceLabel = source
    ? getEngineMeta(source.engine).resourceLabel
    : 'Tables';

  /**
   * Detaches IPC listeners so a remount does not double-subscribe.
   */
  function clearListeners() {
    for (const off of unsubRef.current) off();
    unsubRef.current = [];
  }

  useEffect(() => {
    return () => {
      // Drop IPC listeners on unmount, but do not cancel the job — leaving
      // the page only hides this view while a run is still in flight.
      clearListeners();
    };
  }, []);

  useEffect(() => {
    // Shell keeps this view mounted (hidden) while a job is running or done.
    if (phase === 'running' || phase === 'done') {
      onJobChange?.({ phase, progress, result });
      return;
    }
    onJobChange?.(null);
  }, [phase, progress, result, onJobChange]);

  useEffect(() => {
    const src = connections.find((c) => c.id === sourceId);
    setSelected(
      new Set(src ? src.tables.map((t) => resourceKey(t.schema, t.name)) : []),
    );
  }, [sourceId, connections]);

  useEffect(() => {
    setCloneDatabase(source?.database ?? '');
  }, [sourceId, source?.database]);

  useEffect(() => {
    if (!canClone) setClone(false);
  }, [canClone]);

  useEffect(() => {
    if (!sourceId || !targetId) {
      setWarning(null);
      return;
    }
    void window.electronAPI.sync
      .mappingWarning(sourceId, targetId)
      .then(setWarning);
  }, [sourceId, targetId]);

  const sourceTables = source?.tables ?? [];
  const targetNames = useMemo(
    () => new Set(clone ? [] : (target?.tables.map((t) => t.name) ?? [])),
    [target, clone],
  );
  const filtered = sourceTables.filter((t) =>
    t.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const selectedTables = sourceTables.filter((t) =>
    selected.has(resourceKey(t.schema, t.name)),
  );
  const selectedRows = selectedTables.reduce((s, t) => s + (t.rows ?? 0), 0);
  const allSelected =
    sourceTables.length > 0 && selected.size === sourceTables.length;
  const someSelected = selected.size > 0 && !allSelected;
  const canSync = Boolean(
    source &&
      target &&
      selected.size > 0 &&
      (!clone || cloneDatabase.trim()),
  );

  /**
   * Toggles one resource in the selection set.
   *
   * @param t - Resource row.
   */
  function toggle(t: SyncResource) {
    const k = resourceKey(t.schema, t.name);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  }

  /**
   * Selects or clears every introspected resource.
   */
  function toggleAll() {
    if (allSelected) setSelected(new Set());
    else
      setSelected(
        new Set(sourceTables.map((t) => resourceKey(t.schema, t.name))),
      );
  }

  /**
   * Starts a real sync job and subscribes to live log/progress/done events.
   * Progress uses rows copied vs remaining, not success-log count.
   */
  async function startSync() {
    if (!source || !target) return;
    clearListeners();
    setLines([]);
    setResult(null);
    setProgress(null);
    setCancelling(false);
    setPhase('running');

    const offLog = window.electronAPI.sync.onLog((line) => {
      setLines((prev) => [...prev, line]);
    });
    const offProgress = window.electronAPI.sync.onProgress((next) => {
      setProgress(next);
    });
    const offDone = window.electronAPI.sync.onDone((done) => {
      setResult(done);
      setCancelling(false);
      setPhase('done');
      clearListeners();
      if (done.clonedConnectionId) void onRefresh?.();
    });
    unsubRef.current = [offLog, offProgress, offDone];

    const started = await window.electronAPI.sync.start({
      sourceId: source.id,
      targetId: target.id,
      resources: selectedTables.map((t) => ({
        schema: t.schema,
        name: t.name,
        kind: t.kind,
        rows: t.rows,
        sizeBytes: t.sizeBytes,
      })),
      includeSchema,
      continueOnError,
      dropExisting,
      disableFk,
      clone,
      cloneDatabase: clone ? cloneDatabase.trim() : undefined,
    });
    if (!started.ok) {
      setLines((prev) => [
        ...prev,
        { text: started.error ?? 'Failed to start sync', tone: 'error' },
      ]);
      setCancelling(false);
      setPhase('done');
      clearListeners();
    }
  }

  /**
   * Aborts the in-flight sync in the main process.
   */
  async function cancelRunning() {
    if (cancelling) return;
    setCancelling(true);
    try {
      await window.electronAPI.sync.cancel();
    } catch {
      setCancelling(false);
    }
  }

  /**
   * Returns to the configure form and clears the shell job chip.
   */
  function backToConfig() {
    setPhase('configure');
    setResult(null);
    setProgress(null);
  }

  /**
   * Dismisses a finished job and leaves the sync page.
   */
  function finishSync() {
    onJobChange?.(null);
    onClose();
  }

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <div className='border-b border-border p-5'>
        <h1 className='flex items-center gap-2 text-lg font-semibold'>
          <RefreshCwIcon className='size-4 text-primary' />
          Sync databases
        </h1>
        <p className='mt-1 text-sm text-muted-foreground'>
          Copy selected {resourceLabel.toLowerCase()} from a cloud source into a
          local target database.
        </p>
      </div>

      {phase === 'configure' ? (
        <div className='min-h-0 flex-1 overflow-y-auto'>
          <div className='mx-auto flex max-w-3xl flex-col gap-4 p-5'>
            <div className='grid items-center gap-3 sm:grid-cols-[1fr_auto_1fr]'>
              <ConnectionPicker
                role='source'
                connection={source}
                options={cloud}
                value={sourceId}
                onChange={setSourceId}>
                <AdvancedConfig>
                  <ConfigSwitch
                    label='Include schema (DDL)'
                    checked={includeSchema}
                    onChange={setIncludeSchema}
                  />
                  <ConfigSwitch
                    label='Continue on error'
                    checked={continueOnError}
                    onChange={setContinueOnError}
                  />
                </AdvancedConfig>
              </ConnectionPicker>

              <div className='mx-auto flex size-8 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground max-sm:rotate-90'>
                <ArrowRightIcon className='size-4' />
              </div>

              <ConnectionPicker
                role='target'
                connection={target}
                options={local}
                value={targetId}
                onChange={setTargetId}
                hideSelect={clone}>
                <label className='mt-2 flex cursor-pointer items-start gap-2 text-xs'>
                  <Checkbox
                    checked={clone}
                    disabled={!canClone}
                    onCheckedChange={(v) => setClone(v === true)}
                    className='mt-0.5'
                  />
                  <span className='flex min-w-0 flex-col gap-0.5'>
                    <span className='font-medium text-foreground'>
                      Clone database
                    </span>
                    <span className='text-muted-foreground'>
                      {canClone
                        ? 'Create this database on the selected local server if it is missing, then sync into it.'
                        : 'Pick a local server of the same engine (Postgres, MySQL, SQL Server, or MongoDB).'}
                    </span>
                  </span>
                </label>
                {clone && (
                  <Field className='mt-2'>
                    <FieldLabel htmlFor='clone-db'>New database name</FieldLabel>
                    <Input
                      id='clone-db'
                      value={cloneDatabase}
                      onChange={(e) => setCloneDatabase(e.target.value)}
                      placeholder={source?.database || 'local_copy'}
                    />
                  </Field>
                )}
                <AdvancedConfig>
                  {target?.engine === 'redis' ? (
                    <ConfigSwitch
                      label='Clear data'
                      checked={dropExisting}
                      onChange={setDropExisting}
                    />
                  ) : (
                    <>
                      <ConfigSwitch
                        label='Drop existing tables'
                        checked={dropExisting}
                        onChange={setDropExisting}
                      />
                      <ConfigSwitch
                        label='Disable FK checks'
                        checked={disableFk}
                        onChange={setDisableFk}
                      />
                    </>
                  )}
                </AdvancedConfig>
              </ConnectionPicker>
            </div>

            {warning?.lossy && (
              <p className='rounded-md border border-local/30 bg-local/10 px-3 py-2 text-xs text-local'>
                {warning.summary}
              </p>
            )}

            <div className='flex flex-col overflow-hidden rounded-lg border border-border'>
              <div className='flex items-center gap-3 border-b border-border bg-muted/40 px-3 py-2'>
                <label className='flex cursor-pointer items-center gap-2'>
                  <Checkbox
                    checked={allSelected}
                    indeterminate={someSelected}
                    onCheckedChange={toggleAll}
                    disabled={sourceTables.length === 0}
                  />
                  <span className='text-sm font-medium'>{resourceLabel}</span>
                </label>
                <Badge variant='secondary' className='font-mono'>
                  {selected.size}/{sourceTables.length}
                </Badge>
                <div className='relative ml-auto'>
                  <SearchIcon className='pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground' />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder='Filter'
                    className='h-7 w-36 pl-7 text-xs'
                  />
                </div>
              </div>

              <div className='max-h-[min(24rem,50vh)] overflow-y-auto'>
                {sourceTables.length === 0 ? (
                  <p className='px-3 py-8 text-center text-sm text-muted-foreground'>
                    This source has no {resourceLabel.toLowerCase()} to sync.
                    Open it and click Refresh.
                  </p>
                ) : filtered.length === 0 ? (
                  <p className='px-3 py-8 text-center text-sm text-muted-foreground'>
                    No matches for “{query}”.
                  </p>
                ) : (
                  filtered.map((t) => {
                    const k = resourceKey(t.schema, t.name);
                    const checked = selected.has(k);
                    const exists = targetNames.has(t.name);
                    return (
                      <label
                        key={k}
                        className='flex cursor-pointer items-center gap-3 border-b border-border px-3 py-2 text-sm transition-colors last:border-0 hover:bg-muted/40'>
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() => toggle(t)}
                        />
                        <span className='flex flex-1 items-center gap-1.5 truncate'>
                          {t.schema && (
                            <span className='font-mono text-muted-foreground/60'>
                              {t.schema}.
                            </span>
                          )}
                          <span className='truncate font-mono'>{t.name}</span>
                        </span>
                        <Badge
                          variant='outline'
                          className={cn(exists ? 'text-local' : 'text-cloud')}>
                          {exists ? 'overwrite' : 'new'}
                        </Badge>
                        <span className='w-16 text-right font-mono text-xs text-muted-foreground'>
                          {compactRows(t.rows ?? 0)}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className='min-h-0 flex-1 p-5'>
          <div className='h-full overflow-hidden rounded-lg border border-border'>
            <SyncTerminal
              lines={lines}
              live
              running={phase === 'running'}
              percent={progress?.percent}
              rowsCopied={progress?.jobRowsCopied}
              rowsTotal={progress?.jobRowsTotal}
              remaining={progress?.remaining}
              resource={progress?.resource}
            />
          </div>
        </div>
      )}

      <div className='flex items-center justify-between gap-3 border-t border-border bg-muted/30 p-4'>
        {phase === 'configure' ? (
          <>
            <span className='font-mono text-xs text-muted-foreground'>
              {canSync
                ? `${selected.size} ${resourceLabel.toLowerCase()} · ~${compactRows(selectedRows)} rows`
                : 'Select a source, target and objects'}
            </span>
            <div className='flex items-center gap-2'>
              <Button variant='outline' onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={() => void startSync()} disabled={!canSync}>
                <RefreshCwIcon data-icon='inline-start' />
                Sync {selected.size > 0 ? selected.size : ''}{' '}
                {resourceLabel.toLowerCase()}
              </Button>
            </div>
          </>
        ) : phase === 'running' ? (
          <>
            <span className='font-mono text-xs text-muted-foreground'>
              {progress && progress.jobRowsTotal > 0
                ? `${compactRows(progress.jobRowsCopied)} / ${compactRows(progress.jobRowsTotal)} rows · ${compactRows(progress.remaining)} remaining${progress.resource ? ` · ${progress.resource}` : ''}`
                : progress && progress.jobRowsCopied > 0
                  ? `${compactRows(progress.jobRowsCopied)} rows copied${progress.resource ? ` · ${progress.resource}` : ''}`
                  : `Copying ${selectedTables.length} objects to ${clone && cloneDatabase.trim() ? cloneDatabase.trim() : target?.name}…`}
            </span>
            <Button
              variant='outline'
              disabled={cancelling}
              onClick={() => void cancelRunning()}>
              {cancelling ? 'Cancelling…' : 'Cancel'}
            </Button>
          </>
        ) : (
          <>
            <span
              className={cn(
                'font-mono text-xs',
                result?.ok ? 'text-success' : 'text-destructive',
              )}>
              {result?.cancelled
                ? 'Cancelled'
                : result?.ok
                  ? `Synced ${result.resourcesSynced} objects to ${clone && cloneDatabase.trim() ? cloneDatabase.trim() : target?.name}`
                  : (result?.error ?? 'Sync failed')}
            </span>
            <div className='flex items-center gap-2'>
              <Button variant='outline' onClick={backToConfig}>
                Back to config
              </Button>
              <Button onClick={finishSync}>Done</Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
