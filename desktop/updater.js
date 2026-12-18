// Auto-updates for the packaged app.
//
// AppImage is the only Linux target that can replace itself: electron-updater
// downloads the new AppImage, checks its sha512 against latest-linux.yml from
// the GitHub release and swaps the file when the app quits. A .deb or .tar.gz
// install gets a pointer to the Releases page instead.
'use strict';

const FIRST_CHECK_DELAY_MS = 8000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const RELEASES_URL = 'https://github.com/ShiftingTheShadows/inkling/releases';

// True when this process is the AppImage build running from its own image.
// Set by the AppImage runtime; a source checkout or a deb install has neither.
function canSelfUpdate(env = process.env) {
  return !!(env && (env.APPIMAGE || env.APPIMAGE_FILE));
}

// Status strings for the renderer (Settings → About):
//   'checking' | 'available:<v>' | 'downloading:<pct>' | 'downloaded:<v>' |
//   'none' | 'error:<message>'
//
// `autoUpdater` is electron-updater's singleton (an EventEmitter); everything
// else is injected so the flow can be tested without Electron.
function createUpdater({ autoUpdater, dialog, log = () => {}, getWindow = () => null, app, env = process.env, onStatus = () => {}, openReleases = () => {} }) {
  let manual = false;
  let checking = false;
  const status = s => { try { onStatus(s); } catch { /* renderer gone */ } };
  const show = opts => {
    const parent = getWindow();
    return parent && !parent.isDestroyed?.() ? dialog.showMessageBox(parent, opts) : dialog.showMessageBox(opts);
  };

  const promptRestart = info => {
    show({
      type: 'info', title: 'Inkling', buttons: ['Restart & Install', 'Later'], defaultId: 0, cancelId: 1,
      message: `Inkling ${info?.version || ''} is ready to install.`.replace('  ', ' '),
      detail: 'Restart now to switch to the new version. Your characters and chats stay on this device.',
    }).then(r => {
      if (r && r.response === 0) { log('update: installing', info?.version || ''); autoUpdater.quitAndInstall(false, true); }
    }).catch(() => {});
  };

  autoUpdater.on('checking-for-update', () => { status('checking'); log('update: checking'); });
  autoUpdater.on('update-available', info => {
    log('update: available', info?.version || '');
    status(`available:${info?.version || ''}`);
  });
  autoUpdater.on('update-not-available', info => {
    log('update: up to date', app?.getVersion?.() || '');
    status('none');
    if (manual) {
      show({
        type: 'info', title: 'Inkling', message: 'You are on the latest version.',
        detail: `Inkling ${app?.getVersion?.() || ''} is up to date.`.replace('  ', ' '),
      }).catch(() => {});
    }
  });
  autoUpdater.on('download-progress', p => status(`downloading:${Math.round(p?.percent || 0)}`));
  autoUpdater.on('update-downloaded', info => {
    log('update: downloaded', info?.version || '');
    status(`downloaded:${info?.version || ''}`);
    promptRestart(info);
  });
  autoUpdater.on('error', err => {
    const msg = String((err && err.message) || err || 'update check failed');
    log('update: error', msg);
    status(`error:${msg.slice(0, 160)}`);
    if (manual) {
      show({
        type: 'error', title: 'Inkling', message: 'Could not check for updates.',
        detail: `${msg}\n\nYou can download the new version from the Releases page.`,
        buttons: ['Open Releases Page', 'Close'], defaultId: 0, cancelId: 1,
      }).then(r => { if (r && r.response === 0) openReleases(); }).catch(() => {});
    }
  });

  // manual=true shows dialogs (up to date / failed / how to update a .deb).
  // The background check only logs and updates the status line.
  const check = async ({ isManual = false } = {}) => {
    manual = !!isManual;
    if (!canSelfUpdate(env)) {
      if (isManual) {
        show({
          type: 'info', title: 'Inkling', message: 'This copy updates by hand.',
          detail: 'Automatic updates work in the AppImage. For the .deb or .tar.gz, download the new release from the Releases page and install it over this one. Your data is kept.',
          buttons: ['Open Releases Page', 'Close'], defaultId: 0, cancelId: 1,
        }).then(r => { if (r && r.response === 0) openReleases(); }).catch(() => {});
      }
      return 'unsupported';
    }
    if (checking) return 'busy';
    checking = true;
    try {
      await autoUpdater.checkForUpdates();
      return 'checking';
    } catch (e) {
      log('update: check failed', String((e && e.message) || e));
      return 'error';
    } finally {
      checking = false;
    }
  };

  // Launch check, then every six hours while the app stays open.
  const start = () => {
    const first = setTimeout(() => { check().catch(() => {}); }, FIRST_CHECK_DELAY_MS);
    const repeat = setInterval(() => { check().catch(() => {}); }, CHECK_INTERVAL_MS);
    first.unref?.();
    repeat.unref?.();
    return () => { clearTimeout(first); clearInterval(repeat); };
  };

  return { check, start, supported: () => canSelfUpdate(env) };
}

module.exports = { createUpdater, canSelfUpdate, FIRST_CHECK_DELAY_MS, CHECK_INTERVAL_MS, RELEASES_URL };
