import { app, BrowserWindow, net, shell } from 'electron';
import { autoUpdater, type UpdateInfo } from 'electron-updater';
import type { UpdateState } from '@shared/types';

export const GITHUB_OWNER = 'ahmadsoran';
export const GITHUB_REPO = 'novasync';
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`;
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`;

const INITIAL_CHECK_DELAY_MS = 5_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

let state: UpdateState = {
  phase: 'idle',
  currentVersion: app.getVersion(),
  canAutoInstall: supportsInAppInstall(),
};

let initialized = false;
let manualCheckActive = false;

/**
 * True when the current runtime can apply an electron-updater package in place.
 */
function supportsInAppInstall(): boolean {
  if (process.platform === 'linux') {
    return Boolean(process.env.APPIMAGE);
  }
  return process.platform === 'win32' || process.platform === 'darwin';
}

/**
 * Broadcasts the current update state to every open BrowserWindow.
 */
function broadcastState(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('updates:state', state);
    }
  }
}

/**
 * Merges a partial patch into update state and notifies the renderer.
 *
 * @param patch - Fields to update.
 */
function setState(patch: Partial<UpdateState>): UpdateState {
  state = { ...state, ...patch };
  broadcastState();
  return state;
}

/**
 * Builds a GitHub release tag URL for a version string.
 *
 * @param version - Semver version (with or without leading `v`).
 * @returns Full GitHub release URL.
 */
function releaseTagUrl(version?: string): string {
  if (!version) return `${GITHUB_RELEASES_URL}/latest`;
  const tag = version.startsWith('v') ? version : `v${version}`;
  return `${GITHUB_RELEASES_URL}/tag/${encodeURIComponent(tag)}`;
}

/**
 * Compares two semver strings (`major.minor.patch` + optional `-pre`).
 *
 * @returns Positive if `a > b`, negative if `a < b`, 0 if equal.
 */
function compareSemver(a: string, b: string): number {
  const parse = (raw: string) => {
    const clean = raw.trim().replace(/^v/i, '');
    const [core, pre] = clean.split('-', 2);
    const [major = 0, minor = 0, patch = 0] = core.split('.').map((n) => Number.parseInt(n, 10) || 0);
    return { major, minor, patch, pre: pre ?? '' };
  };
  const left = parse(a);
  const right = parse(b);
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  if (left.patch !== right.patch) return left.patch - right.patch;
  if (!left.pre && right.pre) return 1;
  if (left.pre && !right.pre) return -1;
  return left.pre.localeCompare(right.pre);
}

/**
 * Strips HTML markup from GitHub Atom/Markdown release notes into readable plain text.
 *
 * @param notes - `releaseNotes` field from `electron-updater`.
 * @returns Clean plain-text notes, if present.
 */
function formatReleaseNotes(notes: UpdateInfo['releaseNotes']): string | undefined {
  if (!notes) return undefined;
  const raw = Array.isArray(notes)
    ? notes.map((entry) => `${entry.version}\n${entry.note ?? ''}`).join('\n\n')
    : notes;
  const plain = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return plain || undefined;
}

/**
 * Extracts a concise human-readable message from an updater error.
 */
function toErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.split('\n')[0]?.trim() || 'Update check failed';
}

/**
 * Checks whether an error came from macOS Squirrel/signature validation on unsigned builds.
 */
function isCodeSignatureError(message: string): boolean {
  return /code signature|codesign|ERR_UPDATER_INVALID_SIGNATURE|not signed/i.test(message);
}

/**
 * Lightweight fallback check via GitHub Releases redirect for non-AppImage Linux installs
 * (`.deb`, `.rpm`) where `electron-updater`'s AppImageUpdater is inactive.
 */
async function checkLinuxPackageFallback(manual: boolean): Promise<UpdateState> {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
  const token = process.env.NOVASYNC_GITHUB_TOKEN || process.env.GH_TOKEN;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await net.fetch(`https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`, {
    headers,
  });
  if (!response.ok) {
    throw new Error(`GitHub returned HTTP ${response.status}`);
  }
  const data = (await response.json()) as {
    tag_name?: string;
    html_url?: string;
    body?: string;
  };
  const latest = (data.tag_name ?? '').replace(/^v/i, '');
  if (!latest || compareSemver(latest, app.getVersion()) <= 0) {
    return setState({
      phase: 'not-available',
      availableVersion: undefined,
      releaseNotes: undefined,
      releaseUrl: undefined,
      downloadPercent: undefined,
      error: undefined,
      manual,
    });
  }
  return setState({
    phase: 'available',
    availableVersion: latest,
    releaseNotes: data.body?.trim() || undefined,
    releaseUrl: data.html_url || releaseTagUrl(latest),
    canAutoInstall: false,
    downloadPercent: undefined,
    error: undefined,
    manual,
  });
}

/**
 * Configures `electron-updater` for GitHub Releases and starts periodic checks.
 */
export function initUpdater(): void {
  if (initialized) return;
  initialized = true;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = app.getVersion().includes('-');

  const token = process.env.NOVASYNC_GITHUB_TOKEN || process.env.GH_TOKEN;
  autoUpdater.setFeedURL({
    provider: 'github',
    owner: GITHUB_OWNER,
    repo: GITHUB_REPO,
    releaseType: 'release',
    ...(token ? { private: true, token } : {}),
  });

  autoUpdater.on('checking-for-update', () => {
    setState({ phase: 'checking', error: undefined, manual: manualCheckActive });
  });

  autoUpdater.on('update-available', (info) => {
    setState({
      phase: 'available',
      availableVersion: info.version,
      releaseNotes: formatReleaseNotes(info.releaseNotes),
      releaseUrl: releaseTagUrl(info.version),
      canAutoInstall: supportsInAppInstall(),
      downloadPercent: undefined,
      error: undefined,
      manual: manualCheckActive,
    });
  });

  autoUpdater.on('update-not-available', () => {
    setState({
      phase: 'not-available',
      availableVersion: undefined,
      releaseNotes: undefined,
      releaseUrl: undefined,
      downloadPercent: undefined,
      error: undefined,
      manual: manualCheckActive,
    });
  });

  autoUpdater.on('download-progress', (progress) => {
    setState({
      phase: 'downloading',
      downloadPercent: Math.max(0, Math.min(100, Math.round(progress.percent))),
      error: undefined,
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    setState({
      phase: 'downloaded',
      availableVersion: info.version,
      releaseNotes: formatReleaseNotes(info.releaseNotes),
      releaseUrl: releaseTagUrl(info.version),
      downloadPercent: 100,
      error: undefined,
    });
  });

  autoUpdater.on('error', (error) => {
    const message = toErrorMessage(error);
    if (state.phase === 'downloading' && state.availableVersion && isCodeSignatureError(message)) {
      // Unsigned macOS builds fail Squirrel signature check on install; keep release download available.
      setState({
        phase: 'available',
        canAutoInstall: false,
        downloadPercent: undefined,
        error: 'Automatic install requires a signed macOS build. Download the installer from GitHub instead.',
        manual: true,
      });
      return;
    }

    if (!manualCheckActive && state.phase === 'checking') {
      console.warn('[updater] background check skipped:', message);
      setState({ phase: 'idle', error: undefined, manual: false });
      return;
    }

    setState({
      phase: 'error',
      downloadPercent: undefined,
      error: message,
      manual: true,
    });
  });

  if (app.isPackaged) {
    const timer = setTimeout(() => {
      void checkForUpdates(false);
    }, INITIAL_CHECK_DELAY_MS);
    timer.unref();

    const interval = setInterval(() => {
      void checkForUpdates(false);
    }, CHECK_INTERVAL_MS);
    interval.unref();
  }
}

/**
 * Returns the latest update snapshot for the renderer.
 */
export function getUpdateState(): UpdateState {
  return state;
}

/**
 * Triggers a GitHub Releases update check.
 *
 * @param manual - True when requested by the user via menu or UI.
 * @returns Resulting update state.
 */
export async function checkForUpdates(manual = true): Promise<UpdateState> {
  initUpdater();
  manualCheckActive = manual;

  if (!app.isPackaged) {
    return setState({
      phase: manual ? 'not-available' : 'idle',
      error: undefined,
      manual,
    });
  }

  if (state.phase === 'downloading' || state.phase === 'downloaded') {
    return setState({ manual });
  }

  setState({ phase: 'checking', error: undefined, manual });

  try {
    if (process.platform === 'linux' && !process.env.APPIMAGE) {
      return await checkLinuxPackageFallback(manual);
    }
    const result = await autoUpdater.checkForUpdates();
    if (!result) {
      return setState({ phase: manual ? 'not-available' : 'idle', manual });
    }
    return state;
  } catch (error) {
    const message = toErrorMessage(error);
    if (!manual) {
      console.warn('[updater] background check failed:', message);
      return setState({ phase: 'idle', error: undefined, manual: false });
    }
    return setState({ phase: 'error', error: message, manual: true });
  } finally {
    manualCheckActive = false;
  }
}

/**
 * Downloads the currently available update package.
 */
export async function downloadUpdate(): Promise<void> {
  initUpdater();
  if (!state.canAutoInstall) {
    await openReleasePage();
    return;
  }
  setState({ phase: 'downloading', downloadPercent: 0, error: undefined });
  try {
    await autoUpdater.downloadUpdate();
  } catch (error) {
    const message = toErrorMessage(error);
    if (state.availableVersion && isCodeSignatureError(message)) {
      setState({
        phase: 'available',
        canAutoInstall: false,
        downloadPercent: undefined,
        error: 'Automatic install requires a signed build. Download the installer from GitHub instead.',
        manual: true,
      });
      return;
    }
    setState({ phase: 'error', downloadPercent: undefined, error: message, manual: true });
  }
}

/**
 * Quits the app and installs the downloaded update.
 */
export function installUpdate(): void {
  if (state.phase !== 'downloaded') return;
  autoUpdater.quitAndInstall(false, true);
}

/**
 * Opens the GitHub Release page for the available update (or latest releases).
 */
export async function openReleasePage(): Promise<void> {
  const target = state.releaseUrl || `${GITHUB_RELEASES_URL}/latest`;
  if (!target.startsWith(GITHUB_RELEASES_URL)) return;
  await shell.openExternal(target);
}
