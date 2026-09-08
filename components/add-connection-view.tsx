'use client'

import { useState } from 'react'
import { CheckCircle2Icon, CloudIcon, HardDriveIcon, PlugZapIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  ENGINE_DEFAULT_PORT,
  ENGINE_LABELS,
  type Connection,
  type ConnectionKind,
  type DbEngine,
  type TableInfo,
} from '@/lib/db-data'

const CLOUD_SAMPLE: [string, number, string][] = [
  ['users', 1240, '2.1 MB'],
  ['accounts', 320, '780 KB'],
  ['sessions', 8800, '12 MB'],
  ['events', 41200, '64 MB'],
]

export function AddConnectionView({
  onCancel,
  onSave,
}: {
  onCancel: () => void
  onSave: (connection: Connection) => void
}) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<ConnectionKind>('cloud')
  const [engine, setEngine] = useState<DbEngine>('postgres')
  const [host, setHost] = useState('')
  const [port, setPort] = useState(ENGINE_DEFAULT_PORT.postgres)
  const [database, setDatabase] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [ssl, setSsl] = useState(true)
  const [test, setTest] = useState<'idle' | 'testing' | 'ok'>('idle')

  const valid = name.trim() && host.trim() && database.trim() && username.trim()

  function pickEngine(next: DbEngine) {
    setEngine(next)
    setPort(ENGINE_DEFAULT_PORT[next])
  }

  function pickKind(next: ConnectionKind) {
    setKind(next)
    setSsl(next === 'cloud')
    if (next === 'local' && (host === '' || host === undefined)) setHost('localhost')
  }

  function runTest() {
    setTest('testing')
    setTimeout(() => setTest('ok'), 1100)
  }

  function save() {
    const tables: TableInfo[] =
      kind === 'cloud'
        ? CLOUD_SAMPLE.map(([n, rows, size]) => ({ name: n, schema: 'public', rows, size }))
        : []
    onSave({
      id: `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`,
      name: name.trim(),
      kind,
      engine,
      host: host.trim(),
      port: port.trim(),
      database: database.trim(),
      username: username.trim(),
      ssl,
      status: 'connected',
      provider: kind === 'cloud' ? undefined : undefined,
      tables,
    })
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border p-5">
        <h1 className="text-lg font-semibold">Add connection</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Register a cloud source or a local target database.
        </p>
      </div>

      <ScrollArea className="flex-1">
        <div className="mx-auto max-w-xl p-5">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="conn-name">Display name</FieldLabel>
              <Input
                id="conn-name"
                placeholder="e.g. Production"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>

            <Field>
              <FieldLabel>Type</FieldLabel>
              <ToggleGroup
                value={[kind]}
                onValueChange={(v: string[]) => {
                  const next = v[v.length - 1] as ConnectionKind | undefined
                  if (next) pickKind(next)
                }}
                variant="outline"
                spacing={0}
                className="w-full *:flex-1"
              >
                <ToggleGroupItem value="cloud">
                  <CloudIcon data-icon="inline-start" />
                  Cloud source
                </ToggleGroupItem>
                <ToggleGroupItem value="local">
                  <HardDriveIcon data-icon="inline-start" />
                  Local target
                </ToggleGroupItem>
              </ToggleGroup>
            </Field>

            <Field>
              <FieldLabel htmlFor="conn-engine">Engine</FieldLabel>
              <Select value={engine} onValueChange={(v) => v && pickEngine(v as DbEngine)}>
                <SelectTrigger id="conn-engine" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {(Object.keys(ENGINE_LABELS) as DbEngine[]).map((e) => (
                      <SelectItem key={e} value={e}>
                        {ENGINE_LABELS[e]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <div className="grid grid-cols-[1fr_7rem] gap-3">
              <Field>
                <FieldLabel htmlFor="conn-host">Host</FieldLabel>
                <Input
                  id="conn-host"
                  placeholder="db.example.com"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="conn-port">Port</FieldLabel>
                <Input
                  id="conn-port"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                />
              </Field>
            </div>

            <Field>
              <FieldLabel htmlFor="conn-db">Database</FieldLabel>
              <Input
                id="conn-db"
                placeholder="app_production"
                value={database}
                onChange={(e) => setDatabase(e.target.value)}
              />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel htmlFor="conn-user">Username</FieldLabel>
                <Input
                  id="conn-user"
                  placeholder="postgres"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="conn-pass">Password</FieldLabel>
                <Input
                  id="conn-pass"
                  type="password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
            </div>

            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="conn-ssl">Require SSL</FieldLabel>
                <FieldDescription>
                  Encrypt the connection with TLS. Recommended for cloud databases.
                </FieldDescription>
              </FieldContent>
              <Switch id="conn-ssl" checked={ssl} onCheckedChange={setSsl} />
            </Field>
          </FieldGroup>
        </div>
      </ScrollArea>

      <div className="flex items-center justify-between gap-2 border-t border-border bg-muted/30 p-4">
        <Button variant="ghost" onClick={runTest} disabled={!valid || test === 'testing'}>
          {test === 'testing' ? (
            <Spinner data-icon="inline-start" />
          ) : test === 'ok' ? (
            <CheckCircle2Icon data-icon="inline-start" className="text-success" />
          ) : (
            <PlugZapIcon data-icon="inline-start" />
          )}
          {test === 'ok' ? 'Connection OK' : 'Test connection'}
        </Button>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!valid}>
            Save connection
          </Button>
        </div>
      </div>
    </div>
  )
}
