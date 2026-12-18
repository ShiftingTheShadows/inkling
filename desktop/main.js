'use strict';
const { app, BrowserWindow, Menu, dialog, shell, ipcMain, screen, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { createServer } = require('./server');
const { autoUpdater } = require('electron-updater');
const { createUpdater, canSelfUpdate, RELEASES_URL } = require('./updater');

const PORT = Number(process.env.INKLING_PORT) || 47831;
const ROOT = path.join(__dirname, 'web');

// AppImages can't ship a setuid chrome-sandbox helper (squashfs has no setuid
// bits), and a packaged install next to a non-setuid helper fails the same way,
// so a packaged build starts without the sandbox. A source checkout
// (`npm start`) keeps the normal sandbox. We only ever load our own local
// origin — 127.0.0.1 on this machine.
if (app.isPackaged) {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-setuid-sandbox');
}

// Black-window fix: GPU compositing is the usual culprit on Linux (Wayland,
// NVIDIA, VMs, missing GL drivers). A text chat app doesn't need it, so
// software rendering is the default. Set INKLING_GPU=1 to opt back in.
if (!process.env.INKLING_GPU) app.disableHardwareAcceleration();

app.setName('Inkling');

let win = null;
let origin = '';
let updater = null;

// Log to ~/.config/Inkling/inkling.log so a blank window can be diagnosed
const logPath = () => path.join(app.getPath('userData'), 'inkling.log');
const log = (...a) => {
  const line = `${new Date().toISOString()} ${a.join(' ')}\n`;
  process.stdout.write(line);
  try { fs.appendFileSync(logPath(), line); } catch {}
};

// ── Window geometry: reopen where the user left it ──────────────────────────
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')) || {}; } catch { return {}; } };
const saveState = () => {
  if (!win || win.isDestroyed()) return;
  try {
    const b = win.getNormalBounds();
    fs.writeFileSync(stateFile(), JSON.stringify({ ...b, maximized: win.isMaximized() }));
  } catch {}
};
// Ignore a saved position that is no longer on any connected display.
const restoreState = () => {
  const s = readState();
  const { width = 1280, height = 850, x, y } = s;
  if (typeof x !== 'number' || typeof y !== 'number') return { width, height };
  const visible = screen.getAllDisplays().some(d => {
    const a = d.workArea;
    return x < a.x + a.width - 80 && x + width > a.x + 80 && y < a.y + a.height - 80 && y + height > a.y + 80;
  });
  return visible ? { x, y, width, height } : { width, height };
};

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'File',
      submenu: [
        { label: 'Open Log File', click: () => shell.openPath(logPath()).catch?.(() => {}) },
        { label: 'Open Data Folder', click: () => shell.openPath(app.getPath('userData')) },
        { type: 'separator' },
        { role: 'quit', label: 'Quit Inkling' },
      ],
    },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'close' }] },
    {
      label: 'Help',
      submenu: [
        { label: 'Check for Updates…', click: () => { if (updater) updater.check({ isManual: true }); } },
        { label: 'Releases on GitHub', click: () => shell.openExternal(RELEASES_URL) },
        { type: 'separator' },
        {
          label: 'About Inkling',
          click: () => {
            const opts = {
              type: 'info', title: 'About Inkling', message: `Inkling ${app.getVersion()}`,
              detail: `Electron ${process.versions.electron} · Chromium ${process.versions.chrome}\n` +
                `Updates: ${canSelfUpdate() ? 'automatic (AppImage)' : 'manual download'}\n` +
                `Data: ${app.getPath('userData')}\nLog: ${logPath()}`,
              buttons: ['Copy Version', 'Close'], defaultId: 1, cancelId: 1,
            };
            (win && !win.isDestroyed() ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))
              .then(r => {
                if (r.response === 0) clipboard.writeText(`Inkling ${app.getVersion()} (Electron ${process.versions.electron}, ${process.platform})`);
              }).catch(() => {});
          },
        },
      ],
    },
  ]));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });

  app.whenReady().then(async () => {
    let started;
    try {
      started = await createServer(ROOT, PORT);
    } catch (e) {
      dialog.showErrorBox('Inkling could not start', e.message);
      app.quit();
      return;
    }
    origin = `http://127.0.0.1:${started.port}`;
    if (started.fellBack) {
      dialog.showMessageBoxSync({
        type: 'warning', title: 'Inkling',
        message: `Port ${PORT} is in use, so Inkling started on a temporary port.`,
        detail: 'Your saved characters and chats live under the usual port, so they will not appear this session. Close whatever is using that port (or set INKLING_PORT) and relaunch.',
      });
    }

    // ── Auto-updater (AppImage) ─────────────────────────────────────────────
    // electron-updater reads the GitHub release named in package.json's build
    // config (latest-linux.yml). Only packaged builds have app-update.yml.
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.logger = { info: log, warn: log, error: log, debug: () => {} };
    updater = createUpdater({
      autoUpdater, dialog, log, app,
      getWindow: () => win,
      env: process.env,
      onStatus: s => { if (win && !win.isDestroyed()) win.webContents.send('inkling:update-status', s); },
      openReleases: () => shell.openExternal(RELEASES_URL),
    });
    if (app.isPackaged) updater.start();

    // Renderer bridge for the desktop-only controls in Settings → About.
    ipcMain.handle('inkling:info', () => ({
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      platform: process.platform,
      canSelfUpdate: canSelfUpdate(),
      logPath: logPath(),
    }));
    ipcMain.handle('inkling:check-updates', () => (updater ? updater.check({ isManual: true }) : 'unsupported'));
    ipcMain.handle('inkling:open-external', (_e, url) => {
      if (/^https?:/i.test(String(url))) shell.openExternal(String(url));
    });

    buildMenu();

    const saved = restoreState();
    win = new BrowserWindow({
      ...saved,
      minWidth: 420, minHeight: 520,
      title: 'Inkling', backgroundColor: '#0a0a0a', autoHideMenuBar: true, show: false,
      icon: path.join(__dirname, 'icons', '512x512.png'),
      webPreferences: {
        contextIsolation: true, nodeIntegration: false, spellcheck: true,
        preload: path.join(__dirname, 'preload.js'),
      },
    });
    if (readState().maximized) win.maximize();
    win.on('closed', () => { win = null; });

    // Anything that isn't our own origin opens in the real browser
    const external = url => { if (/^https?:/i.test(url)) shell.openExternal(url); };
    win.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: 'deny' }; });
    win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(origin)) { e.preventDefault(); external(url); } });

    win.webContents.on('did-fail-load', (_e, code, desc, url) => {
      log('did-fail-load', code, desc, url);
      win.loadURL('data:text/html,' + encodeURIComponent(
        `<body style="background:#0a0a0a;color:#ddd;font:14px monospace;padding:40px"><h2>Inkling couldn't load</h2><p>${desc} (${code})</p><p>Log: ${logPath()}</p></body>`));
    });
    win.webContents.on('render-process-gone', (_e, d) => log('render-process-gone', d.reason, d.exitCode));
    win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) log('renderer:', msg); });
    win.once('ready-to-show', () => win.show());
    win.on('close', saveState);
    log('starting, origin', origin, 'gpu', process.env.INKLING_GPU ? 'on' : 'off', 'version', app.getVersion());
    win.loadURL(origin);
  });

  app.on('window-all-closed', () => app.quit());
}
