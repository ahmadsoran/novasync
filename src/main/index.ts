import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import started from 'electron-squirrel-startup';
import type { OpenFileFilter } from '@shared/types';
import { registerIpc } from './ipc';
import { checkForUpdates, initUpdater } from './updater';
import {
  createMainWindow,
  installAppMenu,
  installProductionCsp,
} from './window';

if (started) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;

/**
 * Bootstraps the NovaSync desktop app: window, IPC, and lifecycle.
 */
function boot(): void {
  installProductionCsp();
  installAppMenu(() => {
    const created = !mainWindow || mainWindow.isDestroyed();
    const target = created ? createMainWindow() : mainWindow!;
    if (created) {
      mainWindow = target;
      target.on('closed', () => {
        mainWindow = null;
      });
    } else if (target.isMinimized()) {
      target.restore();
    }
    target.focus();
    if (created) {
      target.webContents.once('did-finish-load', () => {
        if (!target.isDestroyed()) target.webContents.send('updates:open');
      });
    } else {
      target.webContents.send('updates:open');
    }
    void checkForUpdates(true);
  });
  registerIpc(app.getPath('userData'), () => mainWindow);
  initUpdater();
  ipcMain.handle(
    'dialog:openFile',
    async (event, filters?: OpenFileFilter[]) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      const options: Electron.OpenDialogOptions = {
        properties: ['openFile'],
        filters: filters ?? [{ name: 'All files', extensions: ['*'] }],
      };
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || !result.filePaths[0]) return null;
      return result.filePaths[0];
    },
  );
  mainWindow = createMainWindow();
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  if (process.env.NODE_ENV === 'development') {
    mainWindow.webContents.openDevTools();
  }
}

app.on('ready', boot);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    mainWindow = createMainWindow();
  }
});
