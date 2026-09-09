import { useState } from 'react';
import {
  CheckCircle2Icon,
  CloudIcon,
  FolderOpenIcon,
  HardDriveIcon,
  PlugZapIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  ENGINE_CATALOG,
  ENGINE_DEFAULT_PORT,
  FAMILY_LABELS,
  getEngineMeta,
} from '@shared/engines';
import type {
  ConnectionInput,
  ConnectionKind,
  DbEngine,
  EngineFamily,
} from '@shared/types';
import { engineHasServerCatalog, makeConnectionId, parseConnectionUri } from '@shared/uri';

const FAMILIES: EngineFamily[] = ['sql', 'document', 'kv', 'search'];

/**
 * Form for registering a cloud source or local target. Engine-specific fields
 * swap in based on the catalog (file picker, URI, Redis DB, API key).
 *
 * @param onCancel - Returns to the welcome view.
 * @param onSave - Persists the connection through IPC.
 */
export function AddConnectionView({
  onCancel,
  onSave,
}: {
  onCancel: () => void;
  onSave: (connection: ConnectionInput) => Promise<void> | void;
}) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ConnectionKind>('cloud');
  const [engine, setEngine] = useState<DbEngine>('postgres');
  const [host, setHost] = useState('');
  const [port, setPort] = useState(ENGINE_DEFAULT_PORT.postgres);
  const [database, setDatabase] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [ssl, setSsl] = useState(true);
  const [uri, setUri] = useState('');
  const [filePath, setFilePath] = useState('');
  const [authDatabase, setAuthDatabase] = useState('admin');
  const [redisDb, setRedisDb] = useState('0');
  const [apiKey, setApiKey] = useState('');
  const [test, setTest] = useState<'idle' | 'testing' | 'ok' | 'error'>('idle');
  const [testError, setTestError] = useState('');
  const [saving, setSaving] = useState(false);

  const meta = getEngineMeta(engine);
  const valid =
    name.trim() &&
    (meta.usesFile
      ? filePath.trim()
      : meta.usesUri && uri.trim()
        ? true
        : host.trim());

  /**
   * Switches engine and resets default port / host hints.
   *
   * @param next - Newly selected engine.
   */
  function pickEngine(next: DbEngine) {
    setEngine(next);
    setPort(ENGINE_DEFAULT_PORT[next]);
    setTest('idle');
  }

  /**
   * Switches cloud/local and defaults SSL + localhost.
   *
   * @param next - Connection kind.
   */
  function pickKind(next: ConnectionKind) {
    setKind(next);
    setSsl(next === 'cloud');
    if (next === 'local' && host === '') setHost('localhost');
  }

  /**
   * Builds the IPC payload from the current form fields.
   *
   * @returns ConnectionInput for save/test.
   */
  function payload(): ConnectionInput {
    const parsed = uri.trim() ? parseConnectionUri(engine, uri.trim()) : null;
    return {
      id: makeConnectionId(name),
      name: name.trim(),
      kind,
      engine,
      host: meta.usesFile ? filePath.trim() : host.trim() || parsed?.host || '',
      port: port.trim() || parsed?.port || '',
      database: meta.usesFile ? filePath.trim() : database.trim(),
      username: username.trim() || parsed?.username || '',
      ssl,
      uri: uri.trim() || undefined,
      filePath: filePath.trim() || undefined,
      authDatabase: engine === 'mongodb' ? authDatabase.trim() : undefined,
      redisDb: engine === 'redis' ? Number(redisDb) || parsed?.redisDb || 0 : undefined,
      password: password || undefined,
      apiKey: apiKey || undefined,
    };
  }

  /**
   * Parses a pasted URI into host / port / user / database so the form and
   * detail view show real values. Database stays editable for server import.
   *
   * @param next - Raw connection string from the input.
   */
  function onUriChange(next: string) {
    setUri(next);
    setTest('idle');
    const parsed = parseConnectionUri(engine, next);
    if (!parsed) return;
    if (parsed.host) setHost(parsed.host);
    if (parsed.port) setPort(parsed.port);
    if (parsed.username) setUsername(parsed.username);
    if (parsed.ssl) setSsl(true);
    if (parsed.database) setDatabase(parsed.database);
    if (parsed.redisDb != null) setRedisDb(String(parsed.redisDb));
  }

  /**
   * Calls the main-process test handler for the current form.
   */
  async function runTest() {
    setTest('testing');
    setTestError('');
    const result = await window.electronAPI.connections.test(payload());
    if (result.ok) {
      setTest('ok');
    } else {
      setTest('error');
      setTestError(result.error ?? 'Connection failed');
    }
  }

  /**
   * Opens a native file picker for SQLite / DuckDB files.
   */
  async function pickFile() {
    const selected = await window.electronAPI.dialog.openFile([
      { name: 'Database', extensions: ['db', 'sqlite', 'sqlite3', 'duckdb'] },
      { name: 'All files', extensions: ['*'] },
    ]);
    if (selected) setFilePath(selected);
  }

  /**
   * Saves the connection after a successful form validation.
   */
  async function save() {
    setSaving(true);
    try {
      await onSave(payload());
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <div className='border-b border-border p-5'>
        <h1 className='text-lg font-semibold'>Add connection</h1>
        <p className='mt-1 text-sm text-muted-foreground'>
          Register a cloud source or a local target database.
        </p>
      </div>

      <div className='min-h-0 flex-1 overflow-y-auto'>
        <div className='mx-auto max-w-xl p-5'>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor='conn-name'>Display name</FieldLabel>
              <Input
                id='conn-name'
                placeholder='e.g. Production'
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>

            <Field>
              <FieldLabel>Type</FieldLabel>
              <ToggleGroup
                value={[kind]}
                onValueChange={(v: string[]) => {
                  const next = v[v.length - 1] as ConnectionKind | undefined;
                  if (next) pickKind(next);
                }}
                variant='outline'
                spacing={0}
                className='w-full *:flex-1'>
                <ToggleGroupItem value='cloud'>
                  <CloudIcon data-icon='inline-start' />
                  Cloud source
                </ToggleGroupItem>
                <ToggleGroupItem value='local'>
                  <HardDriveIcon data-icon='inline-start' />
                  Local target
                </ToggleGroupItem>
              </ToggleGroup>
            </Field>

            <Field>
              <FieldLabel htmlFor='conn-engine'>Engine</FieldLabel>
              <Select
                value={engine}
                onValueChange={(v) => v && pickEngine(v as DbEngine)}>
                <SelectTrigger id='conn-engine' className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FAMILIES.map((family) => (
                    <SelectGroup key={family}>
                      <SelectLabel>{FAMILY_LABELS[family]}</SelectLabel>
                      {ENGINE_CATALOG.filter((e) => e.family === family).map(
                        (e) => (
                          <SelectItem key={e.id} value={e.id}>
                            {e.label}
                          </SelectItem>
                        ),
                      )}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            {meta.usesUri && (
              <Field>
                <FieldLabel htmlFor='conn-uri'>
                  Connection URI (optional)
                </FieldLabel>
                <Input
                  id='conn-uri'
                  placeholder='Paste a connection string to skip host fields'
                  value={uri}
                  onChange={(e) => onUriChange(e.target.value)}
                />
                <FieldDescription>
                  When set, host/port/user are ignored by the driver.
                </FieldDescription>
              </Field>
            )}

            {meta.usesFile && (
              <Field>
                <FieldLabel htmlFor='conn-file'>Database file</FieldLabel>
                <div className='flex gap-2'>
                  <Input
                    id='conn-file'
                    placeholder='/path/to/app.db'
                    value={filePath}
                    onChange={(e) => setFilePath(e.target.value)}
                  />
                  <Button
                    type='button'
                    variant='outline'
                    onClick={() => void pickFile()}>
                    <FolderOpenIcon data-icon='inline-start' />
                    Browse
                  </Button>
                </div>
              </Field>
            )}

            {meta.usesHost && !uri && (
              <div className='grid grid-cols-[1fr_7rem] gap-3'>
                <Field>
                  <FieldLabel htmlFor='conn-host'>Host</FieldLabel>
                  <Input
                    id='conn-host'
                    placeholder='db.example.com'
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor='conn-port'>Port</FieldLabel>
                  <Input
                    id='conn-port'
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                  />
                </Field>
              </div>
            )}

            {meta.usesDatabase && (
              <Field>
                <FieldLabel htmlFor='conn-db'>Database (optional)</FieldLabel>
                <Input
                  id='conn-db'
                  placeholder='app_production'
                  value={database}
                  onChange={(e) => setDatabase(e.target.value)}
                />
                {engineHasServerCatalog(engine) && (
                  <FieldDescription>
                    Leave empty to import every database on this server into a
                    new folder.
                  </FieldDescription>
                )}
              </Field>
            )}

            {engine === 'mongodb' && !uri && (
              <Field>
                <FieldLabel htmlFor='conn-authdb'>Auth database</FieldLabel>
                <Input
                  id='conn-authdb'
                  value={authDatabase}
                  onChange={(e) => setAuthDatabase(e.target.value)}
                />
              </Field>
            )}

            {meta.usesRedisDb && (
              <Field>
                <FieldLabel htmlFor='conn-redisdb'>Redis DB index</FieldLabel>
                <Input
                  id='conn-redisdb'
                  value={redisDb}
                  onChange={(e) => setRedisDb(e.target.value)}
                />
              </Field>
            )}

            {meta.usesAuth && !uri && (
              <div className='grid grid-cols-2 gap-3'>
                <Field>
                  <FieldLabel htmlFor='conn-user'>Username</FieldLabel>
                  <Input
                    id='conn-user'
                    placeholder={engine === 'postgres' ? 'postgres' : 'user'}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor='conn-pass'>Password</FieldLabel>
                  <Input
                    id='conn-pass'
                    type='password'
                    placeholder='••••••••'
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </Field>
              </div>
            )}

            {meta.usesApiKey && (
              <Field>
                <FieldLabel htmlFor='conn-apikey'>API key</FieldLabel>
                <Input
                  id='conn-apikey'
                  type='password'
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                />
              </Field>
            )}

            {(meta.usesHost || meta.usesUri) && (
              <Field orientation='horizontal'>
                <FieldContent>
                  <FieldLabel htmlFor='conn-ssl'>Require SSL / TLS</FieldLabel>
                  <FieldDescription>
                    Encrypt the connection. Recommended for cloud databases.
                  </FieldDescription>
                </FieldContent>
                <Switch id='conn-ssl' checked={ssl} onCheckedChange={setSsl} />
              </Field>
            )}
          </FieldGroup>
        </div>
      </div>

      <div className='flex items-center justify-between gap-2 border-t border-border bg-muted/30 p-4'>
        <div className='flex min-w-0 flex-col'>
          <Button
            variant='ghost'
            onClick={() => void runTest()}
            disabled={!valid || test === 'testing'}>
            {test === 'testing' ? (
              <Spinner data-icon='inline-start' />
            ) : test === 'ok' ? (
              <CheckCircle2Icon
                data-icon='inline-start'
                className='text-success'
              />
            ) : (
              <PlugZapIcon data-icon='inline-start' />
            )}
            {test === 'ok'
              ? 'Connection OK'
              : test === 'error'
                ? 'Retry test'
                : 'Test connection'}
          </Button>
          {testError && (
            <span className='max-w-sm truncate px-2 font-mono text-xs text-destructive'>
              {testError}
            </span>
          )}
        </div>
        <div className='flex items-center gap-2'>
          <Button variant='outline' onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={!valid || saving}>
            {saving ? <Spinner data-icon='inline-start' /> : null}
            Save connection
          </Button>
        </div>
      </div>
    </div>
  );
}
