import {
  Database,
  Lightning,
  ArrowsLeftRight,
  Check,
} from '@phosphor-icons/react'

/**
 * Small engine glyph: a letter mark in a bordered rounded square with a
 * tinted background, matching the NovaSync app's db-visuals style.
 *
 * @param {{ label: string; tint: string }} props - Engine label and tailwind tint classes.
 * @returns {JSX.Element} The engine glyph.
 */
function Glyph({ label, tint }: { label: string; tint: string }) {
  return (
    <span
      className={`flex h-7 w-7 items-center justify-center rounded-md border text-[11px] font-semibold ${tint}`}
    >
      {label}
    </span>
  )
}

/** A sidebar shared by all mockups, with Cloud and Local sections. */
function Sidebar() {
  return (
    <div className="bg-surface/60 border-border/60 w-44 shrink-0 border-r p-3">
      <div className="text-muted-foreground mb-2 font-mono text-[10px] uppercase tracking-widest">
        Cloud
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center gap-2 rounded-md px-1.5 py-1">
          <Glyph label="PG" tint="border-cloud/40 bg-cloud/10 text-cloud" />
          <span className="text-foreground/80 text-xs">prod-db</span>
        </div>
        <div className="flex items-center gap-2 rounded-md px-1.5 py-1">
          <Glyph label="MY" tint="border-cloud/40 bg-cloud/10 text-cloud" />
          <span className="text-foreground/80 text-xs">analytics</span>
        </div>
        <div className="flex items-center gap-2 rounded-md px-1.5 py-1">
          <Glyph label="MG" tint="border-cloud/40 bg-cloud/10 text-cloud" />
          <span className="text-foreground/80 text-xs">events</span>
        </div>
      </div>
      <div className="text-muted-foreground mb-2 mt-4 font-mono text-[10px] uppercase tracking-widest">
        Local
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center gap-2 rounded-md px-1.5 py-1">
          <Glyph label="PG" tint="border-local/40 bg-local/10 text-local" />
          <span className="text-foreground/80 text-xs">local-pg</span>
        </div>
        <div className="flex items-center gap-2 rounded-md px-1.5 py-1">
          <Glyph label="SQ" tint="border-local/40 bg-local/10 text-local" />
          <span className="text-foreground/80 text-xs">scratch.db</span>
        </div>
      </div>
    </div>
  )
}

/** Mockup of the welcome / overview screen. */
export function HeroMockup() {
  return (
    <div className="flex h-full w-full">
      <Sidebar />
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <div className="bg-primary/10 border-primary/30 flex h-14 w-14 items-center justify-center rounded-2xl border">
          <Lightning weight="fill" className="text-primary h-7 w-7" />
        </div>
        <div className="max-w-xs">
          <p className="text-foreground text-sm font-semibold">Pull your cloud data down to local</p>
          <p className="text-muted-foreground mt-1 text-xs">
            Select a source and target, pick tables, and stream them in.
          </p>
        </div>
        <div className="flex gap-2">
          <span className="bg-primary text-primary-foreground rounded-lg px-3 py-1.5 text-xs font-semibold">
            Start a sync
          </span>
          <span className="border-border text-foreground/80 rounded-lg border px-3 py-1.5 text-xs">
            Add connection
          </span>
        </div>
      </div>
    </div>
  )
}

/** Mockup of the add-connection view with an engine picker. */
export function ConnectionsMockup() {
  const engines = [
    { l: 'PG', t: 'border-cloud/40 bg-cloud/10 text-cloud' },
    { l: 'MY', t: 'border-cloud/40 bg-cloud/10 text-cloud' },
    { l: 'MS', t: 'border-cloud/40 bg-cloud/10 text-cloud' },
    { l: 'SQ', t: 'border-local/40 bg-local/10 text-local' },
    { l: 'MG', t: 'border-cloud/40 bg-cloud/10 text-cloud' },
    { l: 'RD', t: 'border-cloud/40 bg-cloud/10 text-cloud' },
  ]
  return (
    <div className="flex h-full w-full">
      <Sidebar />
      <div className="flex-1 space-y-4 p-5">
        <p className="text-foreground text-xs font-semibold">Add connection</p>
        <div className="grid grid-cols-6 gap-2">
          {engines.map((e) => (
            <div
              key={e.l}
              className={`flex h-10 items-center justify-center rounded-lg border text-xs font-semibold ${e.t}`}
            >
              {e.l}
            </div>
          ))}
        </div>
        <div className="space-y-2">
          <div className="bg-surface-elevated h-8 rounded-md border border-white/5 px-3 py-2 text-[10px] text-foreground/40">
            postgresql://user@prod-db:5432/analytics
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="bg-surface-elevated h-8 rounded-md border border-white/5 px-3 py-2 text-[10px] text-foreground/40">
              host
            </div>
            <div className="bg-surface-elevated h-8 rounded-md border border-white/5 px-3 py-2 text-[10px] text-foreground/40">
              port
            </div>
          </div>
        </div>
        <div className="bg-primary/10 text-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold">
          <Check weight="bold" className="h-3.5 w-3.5" /> Test connection
        </div>
      </div>
    </div>
  )
}

/** Mockup of the schema introspection view with row counts. */
export function IntrospectMockup() {
  const rows = [
    ['users', '482,310'],
    ['orders', '1,204,887'],
    ['events', '8,941,002'],
    ['sessions', '127,540'],
    ['audit_log', '3,210,448'],
  ]
  return (
    <div className="flex h-full w-full">
      <Sidebar />
      <div className="flex-1 p-5">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-foreground text-xs font-semibold">prod-db / Tables</p>
          <span className="text-muted-foreground font-mono text-[10px]">5 tables</span>
        </div>
        <div className="border-border/40 overflow-hidden rounded-lg border">
          {rows.map(([name, count], i) => (
            <div
              key={name}
              className={`flex items-center justify-between px-3 py-2 text-xs ${
                i % 2 ? 'bg-surface-elevated/50' : 'bg-surface/30'
              }`}
            >
              <span className="text-foreground/80 flex items-center gap-2">
                <Database weight="regular" className="text-muted-foreground h-3.5 w-3.5" />
                {name}
              </span>
              <span className="text-muted-foreground font-mono text-[10px]">{count} rows</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/** Mockup of the sync wizard with source/target and a table checklist. */
export function SyncMockup() {
  const tables = ['users', 'orders', 'events', 'sessions']
  return (
    <div className="flex h-full w-full">
      <Sidebar />
      <div className="flex-1 space-y-4 p-5">
        <p className="text-foreground text-xs font-semibold">New sync</p>
        <div className="flex items-center gap-3">
          <div className="bg-cloud/10 border-cloud/30 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs">
            <Glyph label="PG" tint="border-cloud/40 bg-cloud/10 text-cloud" />
            <span className="text-foreground/80">prod-db</span>
          </div>
          <ArrowsLeftRight className="text-primary h-4 w-4" weight="bold" />
          <div className="bg-local/10 border-local/30 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs">
            <Glyph label="PG" tint="border-local/40 bg-local/10 text-local" />
            <span className="text-foreground/80">local-pg</span>
          </div>
        </div>
        <div className="space-y-1.5">
          {tables.map((t, i) => (
            <div
              key={t}
              className="border-border/40 flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs"
            >
              <span
                className={`flex h-4 w-4 items-center justify-center rounded ${
                  i < 3 ? 'bg-primary text-primary-foreground' : 'border border-white/20'
                }`}
              >
                {i < 3 && <Check weight="bold" className="h-3 w-3" />}
              </span>
              <span className="text-foreground/80">{t}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/** Mockup of the live sync terminal with log lines and a progress bar. */
export function TerminalMockup() {
  const lines = [
    '→ introspecting source: prod-db',
    '→ selected 3 tables · ~1.6M rows',
    '✓ users        482,310 / 482,310',
    '✓ sessions     127,540 / 127,540',
    '↻ orders       814,203 / 1,204,887',
  ]
  return (
    <div className="bg-terminal text-terminal-foreground flex h-full w-full flex-col p-4 font-mono text-[11px]">
      <div className="text-terminal-muted mb-2">$ novasync sync prod-db → local-pg</div>
      <div className="space-y-1">
        {lines.map((l, i) => (
          <div key={i} className={l.startsWith('✓') ? 'text-success' : l.startsWith('↻') ? 'text-local' : 'text-terminal-muted'}>
            {l}
          </div>
        ))}
      </div>
      <div className="mt-auto pt-3">
        <div className="text-terminal-muted mb-1 flex justify-between text-[10px]">
          <span>orders</span>
          <span>67%</span>
        </div>
        <div className="bg-white/10 h-1.5 overflow-hidden rounded-full">
          <div className="bg-local h-full w-2/3 rounded-full" />
        </div>
      </div>
    </div>
  )
}

/** Mockup of the advanced sync options panel. */
export function AdvancedMockup() {
  const opts = [
    ['Include schema', true],
    ['Drop existing tables', false],
    ['Disable foreign keys', true],
    ['Continue on error', true],
    ['Clone mode', false],
  ] as const
  return (
    <div className="flex h-full w-full">
      <Sidebar />
      <div className="flex-1 space-y-3 p-5">
        <p className="text-foreground text-xs font-semibold">Advanced options</p>
        {opts.map(([label, on]) => (
          <div key={label} className="border-border/40 flex items-center justify-between rounded-lg border px-3 py-2">
            <span className="text-foreground/80 text-xs">{label}</span>
            <span
              className={`flex h-4 w-7 items-center rounded-full px-0.5 transition-colors ${
                on ? 'bg-primary justify-end' : 'bg-white/10 justify-start'
              }`}
            >
              <span className="bg-foreground h-3 w-3 rounded-full" />
            </span>
          </div>
        ))}
        <div className="bg-primary/10 border-primary/30 mt-2 rounded-lg border p-3 text-[11px]">
          <p className="text-primary font-semibold">Clone mode</p>
          <p className="text-muted-foreground mt-0.5">
            Creates a new database on the local server and syncs into it.
          </p>
        </div>
      </div>
    </div>
  )
}
