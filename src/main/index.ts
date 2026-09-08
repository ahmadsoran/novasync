import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import started from 'electron-squirrel-startup';
import type { OpenFileFilter } from '@shared/types';
import { registerIpc } from './ipc';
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
  installAppMenu();
  registerIpc(app.getPath('userData'), () => mainWindow);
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
