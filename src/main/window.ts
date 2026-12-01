import { app, BrowserWindow, Menu, session, shell } from 'electron';
import path from 'node:path';
import { GITHUB_REPO_URL } from './updater';

const PROD_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self'";

/**
 * Applies a strict Content-Security-Policy in packaged builds. Dev keeps
 * webpack-dev-server's looser policy so HMR eval() is allowed.
 */
export function installProductionCsp(): void {
  if (process.env.NODE_ENV === 'development') {
    return;
  }
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...details.responseHeaders, 'Content-Security-Policy': [PROD_CSP] };
    callback({ responseHeaders: headers });
  });
}

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

/**
 * Creates the frameless NovaSync window with a secure preload bridge.
 *
 * @returns The created BrowserWindow.
 */
export function createMainWindow(): BrowserWindow {
  const isMac = process.platform === 'darwin';
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: 'NovaSync',
    show: false,
    backgroundColor: '#1a1d24',
    frame: false,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    trafficLightPosition: { x: 16, y: 14 },
    webPreferences: {
      preload: MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.once('ready-to-show', () => win.show());
  void win.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  return win;
}

/**
 * Installs a minimal application menu (File / Edit / View / Help).
 *
 * @param onCheckUpdates - Optional callback invoked when the user clicks "Check for Updates…".
 */
export function installAppMenu(onCheckUpdates?: () => void): void {
  const isMac = process.platform === 'darwin';
  const checkUpdatesItem: Electron.MenuItemConstructorOptions = {
    label: 'Check for Updates…',
    click: () => {
      onCheckUpdates?.();
    },
  };
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              checkUpdatesItem,
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : [
          {
            label: 'File',
            submenu: [{ role: 'quit' as const }],
          },
        ]),
    { role: 'editMenu' },
    { role: 'viewMenu' },
    {
      role: 'help',
      submenu: [
        ...(!isMac ? [checkUpdatesItem, { type: 'separator' as const }] : []),
        {
          label: 'NovaSync on GitHub',
          click: () => {
            void shell.openExternal(GITHUB_REPO_URL);
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/**
 * Resolves a packaged extra-resource icon path when present.
 *
 * @param file - Icon filename.
 * @returns Absolute path or undefined.
 */
export function extraIcon(file: string): string {
  return path.join(process.resourcesPath, 'icons', file);
}

void app;
