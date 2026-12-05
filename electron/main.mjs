// ArchNest desktop app: runs the local helper (printer network, UVtools) inside the app
// and shows the UI in its own window.
import { app, BrowserWindow, shell, Menu, dialog, ipcMain } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
// Fixed port: the saved builds, resins and printers belong to this address.
const PORT = 51807;

if (!app.requestSingleInstanceLock()) app.quit();

// Dropped model files are read here by path (see preload.cjs). Only STL and ZIP files.
ipcMain.handle('read-dropped', async (e, p) => {
  if (typeof p !== 'string' || !/\.(stl|zip)$/i.test(p)) throw new Error('not an STL or ZIP file');
  let last;
  for (let i = 0; i < 20; i++) { // the archiver may still be writing it: retry for up to 2 s
    try { const b = await fs.readFile(p); if (b.length) return new Uint8Array(b.buffer, b.byteOffset, b.length); } catch (err) { last = err; }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw last || new Error('empty file');
});

let win = null;
async function waitForHelper() {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/api/ping`)).ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

async function start() {
  process.env.PORT = String(PORT);
  process.env.NO_OPEN = '1';
  await import('../server.mjs');
  if (!(await waitForHelper())) {
    dialog.showErrorBox('ArchNest', `Could not start on port ${PORT}. Is another copy of ArchNest already running?`);
    app.quit();
    return;
  }
  // No menu bar on Windows / Linux. macOS always shows one, and without the Edit menu Cmd+C / Cmd+V
  // would not work in text fields.
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  win = new BrowserWindow({
    width: 1600, height: 950, minWidth: 1100, minHeight: 650, backgroundColor: '#1b1c1f', title: 'ArchNest',
    icon: path.join(DIR, '..', 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, preload: path.join(DIR, 'preload.cjs') },
  });
  win.maximize();
  // links open in the normal browser, not inside the app
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`http://localhost:${PORT}`)) { e.preventDefault(); shell.openExternal(url); } });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'))) win.webContents.toggleDevTools();
    if (input.type === 'keyDown' && (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r'))) win.webContents.reload();
  });
  await win.loadURL(`http://localhost:${PORT}/`);
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
app.whenReady().then(start);
