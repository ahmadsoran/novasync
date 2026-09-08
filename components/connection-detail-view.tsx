'use client'

import { RefreshCwIcon, ShieldCheckIcon, Table2Icon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { ENGINE_LABELS, type Connection } from '@/lib/db-data'
import { formatRows } from '@/lib/format'
import { KindGlyph, statusLabel, StatusDot } from '@/components/db-visuals'

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="font-mono text-[0.65rem] tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="truncate font-mono text-sm text-foreground">{value}</dd>
    </div>
  )
}

export function ConnectionDetailView({
  connection,
  onSync,
}: {
  connection: Connection
  onSync: (id: string) => void
}) {
  const scheme =
    connection.engine === 'postgres'
      ? 'postgresql'
      : connection.engine === 'mysql'
        ? 'mysql'
        : connection.engine
  const uri = `${scheme}://${connection.username}@${connection.host}:${connection.port}/${connection.database}`

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-4 border-b border-border p-5">
        <div className="flex min-w-0 items-start gap-3">
          <KindGlyph kind={connection.kind} className="size-10" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-lg font-semibold">{connection.name}</h1>
              <Badge variant="secondary" className="capitalize">
                {connection.kind}
              </Badge>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span>{connection.provider ?? ENGINE_LABELS[connection.engine]}</span>
              <span className="text-muted-foreground/40">·</span>
              <span>{ENGINE_LABELS[connection.engine]}</span>
              <span className="text-muted-foreground/40">·</span>
              <span className="inline-flex items-center gap-1.5">
                <StatusDot status={connection.status} />
                {statusLabel(connection.status)}
              </span>
            </div>
          </div>
        </div>
        <Button onClick={() => onSync(connection.id)}>
          <RefreshCwIcon data-icon="inline-start" />
          Sync
        </Button>
      </div>

      <ScrollArea className="flex-1">
        <div className="flex flex-col gap-6 p-5">
          <div className="flex flex-col gap-2">
            <span className="font-mono text-[0.65rem] tracking-widest text-muted-foreground uppercase">
              Connection string
            </span>
            <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2.5">
              <code className="flex-1 truncate font-mono text-sm text-foreground">{uri}</code>
              {connection.ssl && (
                <Badge variant="outline" className="gap-1 text-cloud">
                  <ShieldCheckIcon />
                  SSL
                </Badge>
              )}
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-3">
            <Meta label="Host" value={connection.host} />
            <Meta label="Port" value={connection.port} />
            <Meta label="Database" value={connection.database} />
            <Meta label="Username" value={connection.username} />
            <Meta label="Engine" value={ENGINE_LABELS[connection.engine]} />
            <Meta label="SSL" value={connection.ssl ? 'Required' : 'Disabled'} />
          </dl>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-sm font-medium">
                <Table2Icon className="size-4 text-muted-foreground" />
                Tables
                <span className="font-mono text-xs text-muted-foreground">
                  {connection.tables.length}
                </span>
              </span>
            </div>

            {connection.tables.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                No tables introspected yet for this database.
              </div>
            ) : (
              <div className="overflow-hidden rounded-lg border border-border">
                <div className="flex items-center gap-3 border-b border-border bg-muted/40 px-3 py-2 font-mono text-[0.65rem] tracking-wide text-muted-foreground uppercase">
                  <span className="flex-1">Name</span>
                  <span className="w-20 text-right">Rows</span>
                  <span className="w-20 text-right">Size</span>
                </div>
                {connection.tables.map((t, i) => (
                  <div key={t.name}>
                    {i > 0 && <Separator />}
                    <div className="flex items-center gap-3 px-3 py-2 text-sm">
                      <span className="flex flex-1 items-center gap-2 truncate">
                        <span className="font-mono text-muted-foreground/60">{t.schema}.</span>
                        <span className="truncate font-mono">{t.name}</span>
                      </span>
                      <span className="w-20 text-right font-mono text-muted-foreground">
                        {formatRows(t.rows)}
                      </span>
                      <span className="w-20 text-right font-mono text-muted-foreground">
                        {t.size}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </ScrollArea>
    </div>
  )
}
