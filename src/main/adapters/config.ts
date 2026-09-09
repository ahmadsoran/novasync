import type { Connection, ConnectionConfig, ConnectionInput } from '@shared/types';
import { replaceUriDatabase } from '@shared/uri';
import { getSecret } from '../store/secrets';

/**
 * Builds a runtime connection config, merging stored secrets when an id is present.
 *
 * @param userDataPath - Electron userData path.
 * @param input - Connection fields from UI or store.
 * @returns Config passed to adapters (includes secrets).
 */
export function toConfig(userDataPath: string, input: Connection | ConnectionInput): ConnectionConfig {
  const id = 'id' in input ? input.id : undefined;
  const secrets = input as ConnectionInput;
  return {
    host: input.host,
    port: input.port,
    database: input.database,
    username: input.username,
    ssl: input.ssl,
    uri: input.uri,
    filePath: input.filePath,
    authDatabase: input.authDatabase,
    redisDb: input.redisDb,
    password: secrets.password ?? (id ? getSecret(userDataPath, id, 'password') : undefined),
    apiKey: secrets.apiKey ?? (id ? getSecret(userDataPath, id, 'apiKey') : undefined),
    accessKeyId: secrets.accessKeyId ?? (id ? getSecret(userDataPath, id, 'accessKeyId') : undefined),
    secretAccessKey: secrets.secretAccessKey ?? (id ? getSecret(userDataPath, id, 'secretAccessKey') : undefined),
  };
}

/**
 * Resolves host with a localhost fallback for local connections.
 *
 * @param cfg - Connection config.
 * @param fallback - Default host.
 * @returns Host string.
 */
export function hostOf(cfg: ConnectionConfig, fallback = '127.0.0.1'): string {
  return cfg.host?.trim() || fallback;
}

/**
 * Parses a port with a numeric fallback.
 *
 * @param cfg - Connection config.
 * @param fallback - Default port.
 * @returns Port number.
 */
export function portOf(cfg: ConnectionConfig, fallback: number): number {
  const n = Number(cfg.port);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Returns a config that talks to a specific catalog, rewriting URI path when present.
 *
 * @param cfg - Original connection config.
 * @param database - Catalog name to connect to (empty = maintenance / server-only).
 * @returns Copy with `database` and URI path updated.
 */
export function withDatabase(cfg: ConnectionConfig, database: string): ConnectionConfig {
  return {
    ...cfg,
    database,
    uri: cfg.uri ? replaceUriDatabase(cfg.uri, database) : undefined,
  };
}
