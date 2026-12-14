// ArchNest desktop app: runs the local helper (printer network) inside the app
// and shows the UI in its own window.
import { app, BrowserWindow, shell, Menu, dialog, ipcMain, session } from 'electron';
import fs from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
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

// ---- updates inside the app (Windows installer copy only) ----
// The page finds a newer release; here the matching installer is downloaded in the background,
// checked against the SHA-256 GitHub lists for it, and run silently when the user says so.
// The installer keeps the install folder and all saved data, then opens ArchNest again.
const REPO = 'SreehariSiju/ArchNest';
const canSelfUpdate = () => process.platform === 'win32' && app.isPackaged && !process.env.PORTABLE_EXECUTABLE_FILE;
let readyUpdate = null; // { version, file }
async function sha256File(file) {
  const h = crypto.createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}
ipcMain.handle('update-info', () => ({ canInstall: canSelfUpdate(), version: app.getVersion() }));
ipcMain.handle('update-download', async (e, version) => {
  if (!canSelfUpdate()) throw new Error('this copy of ArchNest cannot update itself');
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('bad version');
  if (readyUpdate && readyUpdate.version === version) return true;
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/v${version}`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ArchNest' } });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  const name = `ArchNest-Setup-${version}.exe`;
  const asset = ((await r.json()).assets || []).find((a) => a.name === name);
  if (!asset) throw new Error('the installer is not in that release yet');
  const want = typeof asset.digest === 'string' && asset.digest.startsWith('sha256:') ? asset.digest.slice(7).toLowerCase() : null;
  const dir = path.join(app.getPath('userData'), 'updates');
  await fs.mkdir(dir, { recursive: true });
  for (const f of await fs.readdir(dir)) if (f !== name) await fs.rm(path.join(dir, f), { force: true }); // older downloads
  const file = path.join(dir, name);
  const good = async (f) => { try { return (await fs.stat(f)).size === asset.size && (!want || (await sha256File(f)) === want); } catch { return false; } };
  if (!(await good(file))) { // not downloaded yet (or an earlier download broke off)
    const res = await fetch(asset.browser_download_url, { headers: { 'User-Agent': 'ArchNest' } });
    if (!res.ok || !res.body) throw new Error(`download failed (${res.status})`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(file + '.part'));
    if (!(await good(file + '.part'))) { await fs.rm(file + '.part', { force: true }); throw new Error('the download was damaged, try again later'); }
    await fs.rename(file + '.part', file);
  }
  readyUpdate = { version, file };
  return true;
});
// Chromium writes localStorage to disk a while after it changes; a quick quit (or the installer
// closing the app) could lose the last change, e.g. a deleted printer coming back. Write it now.
const flushStorage = () => { try { session.defaultSession.flushStorageData(); } catch {} };
ipcMain.handle('flush-storage', () => { flushStorage(); return true; });
ipcMain.handle('update-install', () => {
  if (!readyUpdate) throw new Error('no update downloaded');
  flushStorage();
  // /S = silent, --updated = keep shortcuts and settings, --force-run = open ArchNest again when done
  spawn(readyUpdate.file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => app.quit(), 200);
  return true;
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
  win.on('close', flushStorage);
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
app.on('before-quit', flushStorage);
app.whenReady().then(start);
