// Run with `npm test` in desktop/. Exercises the auto-updater flow with a fake
// electron-updater emitter, fake dialogs and no Electron.
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const { createUpdater, canSelfUpdate } = require('../updater');

const tick = () => new Promise(r => setTimeout(r, 0));
let pass = 0;
const ok = (n, c) => { assert(c, n); pass++; console.log('ok  ', n); };

function setup({ env = { APPIMAGE: '/home/me/Inkling-0.2.0-x86_64.AppImage' }, nextResponse = 1, checkForUpdates } = {}) {
  const autoUpdater = new EventEmitter();
  autoUpdater.checkForUpdates = checkForUpdates || (async () => {});
  autoUpdater.quitAndInstall = (...args) => { autoUpdater.quitArgs = args; };
  const dialogs = [];
  const dialog = {
    showMessageBox: (...args) => {
      const opts = args.length > 1 ? args[1] : args[0];
      dialogs.push(opts);
      return Promise.resolve({ response: typeof nextResponse === 'function' ? nextResponse(opts) : nextResponse });
    },
  };
  const statuses = [];
  let released = 0;
  const updater = createUpdater({
    autoUpdater, dialog, app: { getVersion: () => '0.2.0' }, env,
    log: () => {}, onStatus: s => statuses.push(s), openReleases: () => { released++; },
  });
  return { autoUpdater, dialogs, statuses, updater, released: () => released };
}

(async () => {
  ok('a plain checkout cannot self-update', canSelfUpdate({}) === false);
  ok('an AppImage run can self-update', canSelfUpdate({ APPIMAGE: '/tmp/Inkling.AppImage' }) === true);

  {
    // .deb / .tar.gz: a manual check explains how to update, never calls the updater.
    let called = 0;
    const t = setup({ env: {}, checkForUpdates: async () => { called++; }, nextResponse: 0 });
    const r = await t.updater.check({ isManual: true });
    ok('non-AppImage reports unsupported', r === 'unsupported');
    ok('non-AppImage does not call checkForUpdates', called === 0);
    ok('the dialog explains manual updates', /by hand/.test(t.dialogs[0].message));
    ok('Open Releases Page opens the releases', t.released() === 1);
  }

  {
    // Background check on a non-AppImage stays silent.
    const t = setup({ env: {} });
    await t.updater.check();
    ok('a background check on a deb shows no dialog', t.dialogs.length === 0);
  }

  {
    const t = setup();
    const r = await t.updater.check();
    ok('AppImage check starts an update check', r === 'checking');
    t.autoUpdater.emit('checking-for-update');
    ok('checking status is reported', t.statuses.includes('checking'));
    t.autoUpdater.emit('update-available', { version: '0.3.0' });
    ok('available status carries the version', t.statuses.includes('available:0.3.0'));
    t.autoUpdater.emit('download-progress', { percent: 41.6 });
    ok('download progress is rounded', t.statuses.includes('downloading:42'));
  }

  {
    const t = setup({ nextResponse: 1 });
    await t.updater.check({ isManual: true });
    t.autoUpdater.emit('update-not-available', { version: '0.2.0' });
    ok('up-to-date status is reported', t.statuses.includes('none'));
    ok('manual up-to-date check shows a dialog', t.dialogs.length === 1 && /latest version/.test(t.dialogs[0].message));
    await tick();
    ok('Later installs nothing', t.autoUpdater.quitArgs === undefined);
  }

  {
    // Background up-to-date check: no dialog.
    const t = setup();
    t.autoUpdater.emit('update-not-available', { version: '0.2.0' });
    ok('a background up-to-date check stays silent', t.dialogs.length === 0);
  }

  {
    const t = setup({ nextResponse: 0 });
    t.autoUpdater.emit('update-downloaded', { version: '0.3.0' });
    ok('downloaded status is reported', t.statuses.includes('downloaded:0.3.0'));
    ok('the restart prompt names the new version', /0\.3\.0/.test(t.dialogs[0].message));
    ok('the restart prompt offers Restart & Install', t.dialogs[0].buttons[0] === 'Restart & Install');
    await tick();
    ok('Restart & Install quits and installs silently', JSON.stringify(t.autoUpdater.quitArgs) === JSON.stringify([false, true]));
  }

  {
    const t = setup({ nextResponse: 1 });
    t.autoUpdater.emit('update-downloaded', { version: '0.3.0' });
    await tick();
    ok('Later does not install on the spot', t.autoUpdater.quitArgs === undefined);
  }

  {
    // A manual check that fails says so and points at the Releases page.
    const t = setup({ nextResponse: 0 });
    await t.updater.check({ isManual: true });
    t.autoUpdater.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'));
    ok('error status is reported', t.statuses.some(s => s.startsWith('error:') && s.includes('ERR_INTERNET')));
    ok('a manual failure shows a dialog', t.dialogs.length === 1 && /Could not check for updates/.test(t.dialogs[0].message));
    await tick();
    ok('the failure dialog can open the releases page', t.released() === 1);
  }

  {
    // A background failure is logged only.
    const t = setup();
    t.autoUpdater.emit('error', new Error('offline'));
    ok('a background failure stays silent', t.dialogs.length === 0);
  }

  {
    const t = setup({ checkForUpdates: async () => { throw new Error('no feed'); } });
    const r = await t.updater.check();
    ok('a rejected checkForUpdates returns error', r === 'error');
    ok('the rejected check does not throw', true);
  }

  console.log(`${pass} passed`);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
