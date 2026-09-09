import { safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

type SecretRecord = Record<string, string>;

/**
 * Resolves the encrypted secrets file under the app userData directory.
 *
 * @param userDataPath - Electron userData path.
 * @returns Absolute secrets file path.
 */
function secretsPath(userDataPath: string): string {
  return path.join(userDataPath, 'secrets.json');
}

/**
 * Loads the encrypted secret map from disk.
 *
 * @param userDataPath - Electron userData path.
 * @returns Connection-id to ciphertext map.
 */
function readSecrets(userDataPath: string): SecretRecord {
  const file = secretsPath(userDataPath);
  if (!fs.existsSync(file)) {
    return {};
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as SecretRecord;
  } catch {
    return {};
  }
}

/**
 * Writes the encrypted secret map to disk.
 *
 * @param userDataPath - Electron userData path.
 * @param data - Connection-id to ciphertext map.
 */
function writeSecrets(userDataPath: string, data: SecretRecord): void {
  fs.writeFileSync(secretsPath(userDataPath), JSON.stringify(data, null, 2), 'utf8');
}

/**
 * Encrypts a secret with OS-backed safeStorage when available.
 *
 * @param value - Plaintext secret.
 * @returns Base64 ciphertext or a prefixed plaintext fallback.
 */
function encrypt(value: string): string {
  if (safeStorage.isEncryptionAvailable()) {
    return safeStorage.encryptString(value).toString('base64');
  }
  return `plain:${value}`;
}

/**
 * Decrypts a secret stored by {@link encrypt}.
 *
 * @param value - Stored ciphertext.
 * @returns Plaintext secret.
 */
function decrypt(value: string): string {
  if (value.startsWith('plain:')) {
    return value.slice(6);
  }
  if (safeStorage.isEncryptionAvailable()) {
    return safeStorage.decryptString(Buffer.from(value, 'base64'));
  }
  return value;
}

/**
 * Stores a connection secret (password or API key) encrypted at rest.
 *
 * @param userDataPath - Electron userData path.
 * @param connectionId - Saved connection id.
 * @param kind - Secret kind (`password` or `apiKey`).
 * @param value - Plaintext value; omit (`undefined`) to leave the stored secret
 *   unchanged. An empty string deletes it.
 */
export function setSecret(
  userDataPath: string,
  connectionId: string,
  kind: 'password' | 'apiKey' | 'accessKeyId' | 'secretAccessKey',
  value: string | undefined,
): void {
  if (value === undefined) {
    return;
  }
  const key = `${connectionId}:${kind}`;
  const data = readSecrets(userDataPath);
  if (!value) {
    delete data[key];
  } else {
    data[key] = encrypt(value);
  }
  writeSecrets(userDataPath, data);
}

/**
 * Reads a stored secret for a connection.
 *
 * @param userDataPath - Electron userData path.
 * @param connectionId - Saved connection id.
 * @param kind - Secret kind.
 * @returns Plaintext secret or undefined.
 */
export function getSecret(
  userDataPath: string,
  connectionId: string,
  kind: 'password' | 'apiKey' | 'accessKeyId' | 'secretAccessKey',
): string | undefined {
  const data = readSecrets(userDataPath);
  const raw = data[`${connectionId}:${kind}`];
  if (!raw) {
    return undefined;
  }
  try {
    return decrypt(raw);
  } catch {
    return undefined;
  }
}

/**
 * Removes every secret belonging to a connection.
 *
 * @param userDataPath - Electron userData path.
 * @param connectionId - Saved connection id.
 */
export function deleteSecrets(userDataPath: string, connectionId: string): void {
  const data = readSecrets(userDataPath);
  for (const key of Object.keys(data)) {
    if (key.startsWith(`${connectionId}:`)) {
      delete data[key];
    }
  }
  writeSecrets(userDataPath, data);
}

const SECRET_KINDS = ['password', 'apiKey', 'accessKeyId', 'secretAccessKey'] as const;

/**
 * Copies every stored secret from one connection id onto another.
 * Used when cloning a database or expanding a server into per-catalog connections.
 *
 * @param userDataPath - Electron userData path.
 * @param fromId - Source connection id.
 * @param toId - Destination connection id.
 */
export function copySecrets(userDataPath: string, fromId: string, toId: string): void {
  for (const kind of SECRET_KINDS) {
    const value = getSecret(userDataPath, fromId, kind);
    if (value) setSecret(userDataPath, toId, kind, value);
  }
}
