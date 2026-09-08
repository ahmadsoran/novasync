'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRightIcon,
  ChevronDownIcon,
  RefreshCwIcon,
  SearchIcon,
  Settings2Icon,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { ENGINE_LABELS, type Connection, type TableInfo } from '@/lib/db-data'
import { compactRows, formatRows, tableKey } from '@/lib/format'
import { KindGlyph } from '@/components/db-visuals'
import { SyncTerminal, type TermLine } from '@/components/sync-terminal'

type Phase = 'configure' | 'running' | 'done'

function scheme(c: Connection) {
  return c.engine === 'postgres' ? 'postgresql' : c.engine === 'mysql' ? 'mysql' : c.engine
}

function buildLines(
  source: Connection,
  target: Connection,
  tables: TableInfo[],
  dropExisting: boolean,
): TermLine[] {
  const lines: TermLine[] = []
  const push = (text: string, tone: TermLine['tone'] = 'default') =>
    lines.push({ text, tone })
  const totalRows = tables.reduce((sum, t) => sum + t.rows, 0)
  const duration = `${(tables.length * 1.3 + 1.8).toFixed(1)}s`

  push(`$ harbor sync --source ${source.id} --target ${target.id}`, 'cmd')
  push('harbor-cli 2.4.0 · node v20.11.0', 'muted')
  push('')
  push('→ opening source connection', 'default')
  push(
    `  ${scheme(source)}://${source.username}@${source.host}:${source.port}/${source.database}${source.ssl ? '?sslmode=require' : ''}`,
    'muted',
  )
  push(`● source ready (${ENGINE_LABELS[source.engine]})`, 'success')
  push('→ opening target connection', 'default')
  push(
    `  ${scheme(target)}://${target.username}@${target.host}:${target.port}/${target.database}`,
    'muted',
  )
  push(`● target ready (${ENGINE_LABELS[target.engine]})`, 'success')
  push('')
  if (dropExisting) push('! existing target tables will be dropped and recreated', 'warn')
  push(`→ transferring ${tables.length} table${tables.length === 1 ? '' : 's'}`, 'default')
  push('')
  const total = String(tables.length).padStart(2, '0')
  tables.forEach((t, i) => {
    const n = String(i + 1).padStart(2, '0')
    push(`[${n}/${total}] ${t.schema}.${t.name}`, 'default')
    push(`        pg_dump --table=${t.schema}.${t.name} --data-only | psql $TARGET`, 'muted')
    push(`        ● copied ${formatRows(t.rows)} rows (${t.size})`, 'success')
  })
  push('')
  push(
    `● sync complete — ${tables.length} tables, ${formatRows(totalRows)} rows in ${duration}`,
    'success',
  )
  return lines
}

function AdvancedConfig({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mt-2">
      <CollapsibleTrigger
        render={
          <button
            type="button"
            className="flex w-full items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          />
        }
      >
        <Settings2Icon className="size-3.5" />
        Advanced config
        <ChevronDownIcon
          className={cn('ml-auto size-3.5 transition-transform', open && 'rotate-180')}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2 flex flex-col gap-2.5 rounded-md border border-border bg-background/50 p-3">
        {children}
      </CollapsibleContent>
    </Collapsible>
  )
}

function ConfigSwitch({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <Switch size="sm" checked={checked} onCheckedChange={onChange} />
    </label>
  )
}

function ConnectionPicker({
  role,
  connection,
  options,
  value,
  onChange,
  children,
}: {
  role: 'source' | 'target'
  connection?: Connection
  options: Connection[]
  value: string
  onChange: (v: string) => void
  children: React.ReactNode
}) {
  const isSource = role === 'source'
  return (
    <div className="flex flex-col rounded-lg border border-border bg-card p-3">
      <div className="mb-2 flex items-center gap-2">
        {connection ? (
          <KindGlyph kind={connection.kind} className="size-7" />
        ) : (
          <span className="size-7 rounded-md border border-dashed border-border" />
        )}
        <div className="flex flex-col leading-tight">
          <span className="font-mono text-[0.65rem] tracking-widest text-muted-foreground uppercase">
            {isSource ? 'Source · Cloud' : 'Target · Local'}
          </span>
          <span className="text-xs text-muted-foreground">
            {connection ? ENGINE_LABELS[connection.engine] : 'Not selected'}
          </span>
        </div>
      </div>
      <Select value={value} onValueChange={(v) => v && onChange(v)}>
        <SelectTrigger className="w-full">
          <SelectValue placeholder={isSource ? 'Choose a cloud database' : 'Choose a local database'} />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
                <span className="text-muted-foreground">
                  {c.provider ? ` · ${c.provider}` : ''}
                </span>
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {children}
    </div>
  )
}

export function SyncDialog({
  open,
  onOpenChange,
  connections,
  initialSourceId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  connections: Connection[]
  initialSourceId?: string
}) {
  const cloud = useMemo(() => connections.filter((c) => c.kind === 'cloud'), [connections])
  const local = useMemo(() => connections.filter((c) => c.kind === 'local'), [connections])

  const [sourceId, setSourceId] = useState('')
  const [targetId, setTargetId] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [phase, setPhase] = useState<Phase>('configure')
  const [lines, setLines] = useState<TermLine[]>([])

  const [includeSchema, setIncludeSchema] = useState(true)
  const [continueOnError, setContinueOnError] = useState(false)
  const [dropExisting, setDropExisting] = useState(true)
  const [disableFk, setDisableFk] = useState(true)

  const source = connections.find((c) => c.id === sourceId)
  const target = connections.find((c) => c.id === targetId)

  useEffect(() => {
    if (!open) return
    setSourceId(initialSourceId && cloud.some((c) => c.id === initialSourceId) ? initialSourceId : (cloud[0]?.id ?? ''))
    setTargetId(local[0]?.id ?? '')
    setQuery('')
    setPhase('configure')
    setLines([])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialSourceId])

  useEffect(() => {
    const src = connections.find((c) => c.id === sourceId)
    setSelected(new Set(src ? src.tables.map((t) => tableKey(t.schema, t.name)) : []))
  }, [sourceId, connections])

  const sourceTables = source?.tables ?? []
  const targetNames = useMemo(
    () => new Set(target?.tables.map((t) => t.name) ?? []),
    [target],
  )
  const filtered = sourceTables.filter((t) =>
    t.name.toLowerCase().includes(query.trim().toLowerCase()),
  )

  const selectedTables = sourceTables.filter((t) => selected.has(tableKey(t.schema, t.name)))
  const selectedRows = selectedTables.reduce((s, t) => s + t.rows, 0)
  const allSelected = sourceTables.length > 0 && selected.size === sourceTables.length
  const someSelected = selected.size > 0 && !allSelected
  const canSync = Boolean(source && target && selected.size > 0)

  function toggle(t: TableInfo) {
    const k = tableKey(t.schema, t.name)
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(k)) next.delete(k)
      else next.add(k)
      return next
    })
  }

  function toggleAll() {
    if (allSelected) setSelected(new Set())
    else setSelected(new Set(sourceTables.map((t) => tableKey(t.schema, t.name))))
  }

  function startSync() {
    if (!source || !target) return
    setLines(buildLines(source, target, selectedTables, dropExisting))
    setPhase('running')
  }

  function handleOpenChange(next: boolean) {
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[86vh] w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <div className="flex flex-col gap-1 border-b border-border p-4">
          <DialogTitle className="flex items-center gap-2 text-base">
            <RefreshCwIcon className="size-4 text-primary" />
            Sync databases
          </DialogTitle>
          <DialogDescription>
            Copy selected tables from a cloud source into a local target database.
          </DialogDescription>
        </div>

        {phase === 'configure' ? (
          <div className="flex-1 overflow-y-auto">
            <div className="flex flex-col gap-4 p-4">
              <div className="grid items-center gap-3 sm:grid-cols-[1fr_auto_1fr]">
                <ConnectionPicker
                  role="source"
                  connection={source}
                  options={cloud}
                  value={sourceId}
                  onChange={setSourceId}
                >
                  <AdvancedConfig>
                    <ConfigSwitch
                      label="Include schema (DDL)"
                      checked={includeSchema}
                      onChange={setIncludeSchema}
                    />
                    <ConfigSwitch
                      label="Continue on error"
                      checked={continueOnError}
                      onChange={setContinueOnError}
                    />
                  </AdvancedConfig>
                </ConnectionPicker>

                <div className="mx-auto flex size-8 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground max-sm:rotate-90">
                  <ArrowRightIcon className="size-4" />
                </div>

                <ConnectionPicker
                  role="target"
                  connection={target}
                  options={local}
                  value={targetId}
                  onChange={setTargetId}
                >
                  <AdvancedConfig>
                    <ConfigSwitch
                      label="Drop existing tables"
                      checked={dropExisting}
                      onChange={setDropExisting}
                    />
                    <ConfigSwitch
                      label="Disable FK checks"
                      checked={disableFk}
                      onChange={setDisableFk}
                    />
                  </AdvancedConfig>
                </ConnectionPicker>
              </div>

              <div className="flex flex-col overflow-hidden rounded-lg border border-border">
                <div className="flex items-center gap-3 border-b border-border bg-muted/40 px-3 py-2">
                  <label className="flex cursor-pointer items-center gap-2">
                    <Checkbox
                      checked={allSelected}
                      indeterminate={someSelected}
                      onCheckedChange={toggleAll}
                      disabled={sourceTables.length === 0}
                    />
                    <span className="text-sm font-medium">Tables</span>
                  </label>
                  <Badge variant="secondary" className="font-mono">
                    {selected.size}/{sourceTables.length}
                  </Badge>
                  <div className="relative ml-auto">
                    <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Filter"
                      className="h-7 w-36 pl-7 text-xs"
                    />
                  </div>
                </div>

                <div className="max-h-64 overflow-y-auto">
                  {sourceTables.length === 0 ? (
                    <p className="px-3 py-8 text-center text-sm text-muted-foreground">
                      This source has no tables to sync.
                    </p>
                  ) : filtered.length === 0 ? (
                    <p className="px-3 py-8 text-center text-sm text-muted-foreground">
                      No tables match &ldquo;{query}&rdquo;.
                    </p>
                  ) : (
                    filtered.map((t) => {
                      const k = tableKey(t.schema, t.name)
                      const checked = selected.has(k)
                      const exists = targetNames.has(t.name)
                      return (
                        <label
                          key={k}
                          className="flex cursor-pointer items-center gap-3 border-b border-border px-3 py-2 text-sm transition-colors last:border-0 hover:bg-muted/40"
                        >
                          <Checkbox checked={checked} onCheckedChange={() => toggle(t)} />
                          <span className="flex flex-1 items-center gap-1.5 truncate">
                            <span className="font-mono text-muted-foreground/60">{t.schema}.</span>
                            <span className="truncate font-mono">{t.name}</span>
                          </span>
                          <Badge
                            variant="outline"
                            className={cn(exists ? 'text-local' : 'text-cloud')}
                          >
                            {exists ? 'overwrite' : 'new'}
                          </Badge>
                          <span className="w-16 text-right font-mono text-xs text-muted-foreground">
                            {compactRows(t.rows)}
                          </span>
                          <span className="w-16 text-right font-mono text-xs text-muted-foreground">
                            {t.size}
                          </span>
                        </label>
                      )
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="h-[26rem] shrink-0">
            <SyncTerminal lines={lines} onDone={() => setPhase('done')} />
          </div>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-border bg-muted/30 p-3">
          {phase === 'configure' ? (
            <>
              <span className="font-mono text-xs text-muted-foreground">
                {canSync
                  ? `${selected.size} tables · ~${compactRows(selectedRows)} rows`
                  : 'Select a source, target and tables'}
              </span>
              <div className="flex items-center gap-2">
                <Button variant="outline" onClick={() => handleOpenChange(false)}>
                  Cancel
                </Button>
                <Button onClick={startSync} disabled={!canSync}>
                  <RefreshCwIcon data-icon="inline-start" />
                  Sync {selected.size > 0 ? selected.size : ''} tables
                </Button>
              </div>
            </>
          ) : phase === 'running' ? (
            <>
              <span className="font-mono text-xs text-muted-foreground">
                Streaming {selectedTables.length} tables to {target?.name}…
              </span>
              <Button variant="outline" onClick={() => setPhase('configure')}>
                Cancel
              </Button>
            </>
          ) : (
            <>
              <span className="font-mono text-xs text-success">
                Synced {selectedTables.length} tables to {target?.name}
              </span>
              <div className="flex items-center gap-2">
                <Button variant="outline" onClick={() => setPhase('configure')}>
                  Back to config
                </Button>
                <Button onClick={() => handleOpenChange(false)}>Done</Button>
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
