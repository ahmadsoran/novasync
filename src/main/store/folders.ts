import fs from 'node:fs';
import path from 'node:path';
import type { ConnectionFolder } from '@shared/types';

/**
 * Resolves the folders JSON file.
 *
 * @param userDataPath - Electron userData path.
 * @returns Absolute file path.
 */
function filePath(userDataPath: string): string {
  return path.join(userDataPath, 'folders.json');
}

/**
 * Loads saved sidebar folders. Missing or corrupt files yield an empty list.
 *
 * @param userDataPath - Electron userData path.
 * @returns Folder records.
 */
export function loadFolders(userDataPath: string): ConnectionFolder[] {
  const file = filePath(userDataPath);
  if (!fs.existsSync(file)) {
    return [];
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as ConnectionFolder[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Persists sidebar folders.
 *
 * @param userDataPath - Electron userData path.
 * @param folders - Folders to write.
 */
export function saveFolders(userDataPath: string, folders: ConnectionFolder[]): void {
  fs.writeFileSync(filePath(userDataPath), JSON.stringify(folders, null, 2), 'utf8');
}
