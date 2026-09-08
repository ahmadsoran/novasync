import fs from 'node:fs';
import path from 'node:path';
import type { Connection } from '@shared/types';

type StoredConnection = Omit<Connection, 'password'>;

/**
 * Resolves the connections JSON file.
 *
 * @param userDataPath - Electron userData path.
 * @returns Absolute file path.
 */
function filePath(userDataPath: string): string {
  return path.join(userDataPath, 'connections.json');
}

/**
 * Loads saved connections. Missing or corrupt files yield an empty list.
 *
 * @param userDataPath - Electron userData path.
 * @returns Stored connections without secrets.
 */
export function loadConnections(userDataPath: string): StoredConnection[] {
  const file = filePath(userDataPath);
  if (!fs.existsSync(file)) {
    return [];
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as StoredConnection[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Persists connections without passwords.
 *
 * @param userDataPath - Electron userData path.
 * @param connections - Connections to write.
 */
export function saveConnections(userDataPath: string, connections: StoredConnection[]): void {
  fs.writeFileSync(filePath(userDataPath), JSON.stringify(connections, null, 2), 'utf8');
}
