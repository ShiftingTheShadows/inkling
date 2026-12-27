// hmm-app.jsx — Root App
const { useState, useEffect, useCallback, useRef } = React;
const { AppCtx, S, genId, GistSync, RailwaySync, CHANGELOG, providerProfile, PHONE_MQ } = window;
const { Sidebar, WelcomeScreen, ChatView, FoldersPage, BuddyView, McpSetupModal, LocalModelsModal } = window;
const { ToastStack, CommandPalette, SettingsModal, CharEditorModal, GroupEditorModal, ImportModal, HistoryModal, PersonasModal, SyncModal, LorebookModal, ChangelogModal, ContextInspectorModal, ShortcutSheetModal } = window;
const { MobileApp } = window;

// Persistent warning when a storage write fails. A toast would vanish before
// the user acts on it, and the whole point is that data may not be saved.
function StorageAlert({ fault, onExport }) {
  const [dismissed, setDismissed] = useState(-1);
  const [usage, setUsage] = useState(null);
  const failing = !!fault && !fault.ok;

  useEffect(() => {
    if (!failing) return;
    navigator.storage?.estimate?.().then(setUsage).catch(() => {});
  }, [failing, fault?.count]);

  if (!failing || dismissed === fault.count) return null;

  const msg = fault.kind === 'quota'
    ? 'Storage is full — recent changes were NOT saved. Export a backup, then delete some chats or images.'
    : fault.kind === 'blocked'
    ? 'The browser is blocking site storage (private window or blocked site data). Changes will not persist.'
    : fault.kind === 'unavailable'
    ? 'IndexedDB is unavailable — data is in memory only and will be lost when this tab closes.'
    : 'Some saves are failing. Export a backup to be safe.';
  const size = usage?.quota ? `${(usage.usage / 1048576).toFixed(1)} / ${(usage.quota / 1048576).toFixed(0)} MB` : null;

  return (
    <div className="storage-alert" role="alert">
      <span aria-hidden="true" style={{ color: 'var(--danger)', fontWeight: 700 }}>!</span>
      <span className="storage-alert-text">{msg}{size ? ` (${size})` : ''}</span>
      <button className="btn-secondary btn-sm" onClick={onExport}>EXPORT BACKUP</button>
      <button className="btn-secondary btn-sm" onClick={() => setDismissed(fault.count)}>DISMISS</button>
    </div>
  );
}

function App() {
  const [chars, setChars]               = useState(() => S.chars());
  const [currentChar, setCurrentChar]   = useState(null);
  const [settings, setSettingsState]    = useState(() => S.settings());
  const [toasts, setToasts]             = useState([]);
  const [modal, setModal]               = useState(null);
  const [page, setPage]                 = useState(null); // null = chat/welcome, 'folders' = Character Folders
  const [cmdOpen, setCmdOpenState]      = useState(false);
  const [cmdClosing, setCmdClosing]     = useState(false);
  const cmdOpenRef = useRef(false);
  const cmdTimer = useRef(null);
  const modalTimer = useRef(null);
  cmdOpenRef.current = cmdOpen;
  const motionOff = () => document.body.classList.contains('reduce-motion')
    || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const setCmdOpen = useCallback(v => {
    const next = typeof v === 'function' ? v(cmdOpenRef.current) : v;
    if (next) {
      clearTimeout(cmdTimer.current);
      setCmdClosing(false);
      setCmdOpenState(true);
      return;
    }
    if (!cmdOpenRef.current) return;
    if (motionOff()) {
      setCmdOpenState(false);
      setCmdClosing(false);
      return;
    }
    setCmdClosing(true);
    clearTimeout(cmdTimer.current);
    cmdTimer.current = setTimeout(() => {
      setCmdOpenState(false);
      setCmdClosing(false);
    }, 160);
  }, []);
  // B12: a palette hit for one message selects its chat and asks ChatView to
  // scroll to and flash that message.
  const [jumpTo, setJumpTo]             = useState(null);
  const [libMenuOpen, setLibMenuOpen]   = useState(false);
  useEffect(() => {
    if (!libMenuOpen) return;
    const onDown = e => {
      if (e.target.closest?.('.topbar-menu') || e.target.closest?.('[title="Library"]')) return;
      setLibMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [libMenuOpen]);
  const [sidebarWidth, setSidebarWidth] = useState(260);
  const [isMobile, setIsMobile] = useState(() => window.matchMedia(PHONE_MQ).matches);
  const [collapsed, setCollapsed]       = useState(() => window.matchMedia(PHONE_MQ).matches);
  const [personas, setPersonas]         = useState(() => S.personas());
  const [activePersonaId, setActivePersonaIdState] = useState(() => S.activePersonaId());
  const [storageFault, setStorageFault] = useState(() => S.storageHealth());

  const setActivePersonaId = useCallback(id => {
    S.setActivePersonaId(id);
    setActivePersonaIdState(id);
  }, []);

  const activePersona = personas.find(p => p.id === activePersonaId) || personas[0] || { id: 'default', name: 'You', description: '', avatar: '' };

  // Apply theme + interface prefs to root element
  useEffect(() => {
    const theme = settings.theme || 'terminal';
    document.documentElement.setAttribute('data-theme', theme === 'terminal' ? '' : theme);
    const root = document.documentElement;
    const boxScale = Math.min(1.6, Math.max(0.8, Number(settings.chatBoxScale) || 1));
    root.style.setProperty('--chat-box-scale', String(boxScale));
    root.style.setProperty('--tbx-scale', String(boxScale));
    root.style.setProperty('--chat-font-size', ((settings.fontSize || 13) * boxScale) + 'px');
    const dens = settings.density || 'cozy';
    root.style.setProperty('--msg-pad', dens === 'compact' ? '5px 4px' : dens === 'roomy' ? '13px 4px' : '8px 4px');
    root.style.setProperty('--msg-gap', dens === 'compact' ? '8px' : dens === 'roomy' ? '16px' : '12px');
    root.style.setProperty('--msg-align', settings.msgAlign || 'left');
    // Textbox grid. The CSS sizes the box from these so the drag handle and the
    // pagination arithmetic can never disagree about how big a page is.
    root.style.setProperty('--tbx-cols', settings.textboxCols || 46);
    root.style.setProperty('--tbx-rows', settings.textboxRows || 3);
    document.body.classList.toggle('reduce-motion', !!settings.reduceMotion);
    // Subtle UI polish (soft corners, hover motion, gentle entrances). On by
    // default; the legacy look is this class removed. reduce-motion still
    // neutralises the moving parts independently. Skipped for win98, whose
    // beveled square chrome is the whole point.
    // Modern is the default interface; LEGACY (and Win98, whose bevels are the
    // whole point) keeps the original square layout. `polish` still governs the
    // legacy corner rounding, so switching it off there stays meaningful.
    document.body.classList.toggle('ui-modern', (settings.uiStyle || 'modern') !== 'legacy' && theme !== 'win98');
    document.body.classList.toggle('polish', settings.uiPolish !== false && theme !== 'win98');
  }, [settings.theme, settings.fontSize, settings.chatBoxScale, settings.density, settings.reduceMotion, settings.msgAlign,
      settings.textboxCols, settings.textboxRows, settings.uiPolish, settings.uiStyle]);

  // Custom background image (GIFs animate natively) + custom CSS injection
  useEffect(() => {
    document.documentElement.classList.toggle('has-custom-bg', !!settings.customBackground);
    if (settings.customBackground) {
      document.body.style.backgroundImage = `url("${settings.customBackground}")`;
      document.body.style.backgroundSize = 'cover';
      document.body.style.backgroundPosition = 'center';
      document.body.style.backgroundAttachment = 'fixed';
      document.body.style.backgroundRepeat = 'no-repeat';
    } else {
      document.body.style.backgroundImage = '';
      document.body.style.backgroundSize = '';
      document.body.style.backgroundPosition = '';
      document.body.style.backgroundAttachment = '';
      document.body.style.backgroundRepeat = '';
    }
  }, [settings.customBackground]);

  useEffect(() => {
    let styleTag = document.getElementById('hmm-custom-css');
    if (!styleTag) {
      styleTag = document.createElement('style');
      styleTag.id = 'hmm-custom-css';
      document.head.appendChild(styleTag);
    }
    styleTag.textContent = settings.customCSS || '';
  }, [settings.customCSS]);

  // Restore last character on mount. F42: its chat lives on disk until opened,
  // so read it before showing the conversation.
  useEffect(() => {
    const lastId = localStorage.getItem('hmm_current');
    if (!lastId) return;
    const c = S.chars().find(x => x.id === lastId);
    if (!c) return;
    let alive = true;
    S.loadChats(c.id).then(() => { if (alive) setCurrentChar(c); });
    return () => { alive = false; };
  }, []);

  // Auto-popup "What's New" for returning users after an update — skip on a
  // totally fresh install, since there's nothing to have missed yet
  useEffect(() => {
    const latest = CHANGELOG[0]?.version;
    if (!latest) return;
    const seen = S.lastSeenChangelog();
    if (seen === latest) return;
    if (!seen && S.chars().length === 0) { S.setLastSeenChangelog(latest); return; }
    setModal({ type: 'changelog' });
    S.setLastSeenChangelog(latest);
  }, []);

  useEffect(() => {
    if (currentChar) localStorage.setItem('hmm_current', currentChar.id);
    else localStorage.removeItem('hmm_current');
  }, [currentChar?.id]);

  const addToast = useCallback((message, type = 'info') => {
    const id = genId();
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 3000);
  }, []);

  // Storage failures are reported from outside React (utils), so subscribe
  // rather than polling. onStorageError fires once immediately, which catches
  // a failure that happened during boot-time migration.
  useEffect(() => S.onStorageError(setStorageFault), []);

  // F44: every modal behaves like a dialog — role/aria-modal, a focus trap while
  // it is open, and focus restored to whatever opened it. Icon-only buttons get
  // an accessible name from their title, including ones rendered later.
  useEffect(() => {
    const fixLabels = root => root?.querySelectorAll?.('[title]:not([aria-label])').forEach(el => el.setAttribute('aria-label', el.getAttribute('title')));
    fixLabels(document);
    const obs = new MutationObserver(muts => muts.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) fixLabels(n); })));
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!modal) return;
    const overlay = document.querySelector('.modal-overlay');
    if (!overlay) return;
    const dialog = overlay.querySelector('.modal') || overlay.firstElementChild || overlay;
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    if (!dialog.getAttribute('aria-label')) {
      const title = dialog.querySelector('.modal-title')?.textContent?.trim();
      dialog.setAttribute('aria-label', title || 'Dialog');
    }
    const prev = document.activeElement;
    const focusables = () => Array.from(dialog.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
      .filter(el => !el.disabled && el.offsetParent !== null);
    if (!dialog.contains(document.activeElement)) focusables()[0]?.focus();
    const onKey = e => {
      if (e.key !== 'Tab') return;
      const list = focusables();
      if (!list.length) return;
      const i = list.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
      else if (!e.shiftKey && (i === -1 || i === list.length - 1)) { e.preventDefault(); list[0].focus(); }
    };
    dialog.addEventListener('keydown', onKey);
    return () => {
      dialog.removeEventListener('keydown', onKey);
      try { prev?.focus?.(); } catch {}
    };
  }, [modal]);

  // D26: drop trash older than the 30-day retention once per launch.
  useEffect(() => { S.purgeTrash(); }, []);

  // Railway auto-sync: push shortly after any local data change (see
  // __notifyDataChange in hmm-utils.jsx), and pull-then-reload when another
  // device has pushed something newer. Opt-in via Settings → Sync → Railway.
  // Config lives in localStorage (not React state) since SyncModal owns it;
  // it dispatches 'hmm-railway-config-changed' whenever it's edited so this
  // restarts with the new url/token/enabled without needing a page reload.
  // Provider keys now sync by default. Any device that has opened Settings
  // already saved the old default (off), so flip it once.
  useEffect(() => {
    if (localStorage.getItem('hmm_keys_default_v2')) return;
    localStorage.setItem('hmm_keys_default_v2', '1');
    const cur = S.settings();
    if (cur.syncProviderKeys === false) S.saveSettings({ ...cur, syncProviderKeys: true });
  }, []);

  // Leftovers of the removed sync encryption: a stored key and its parameters.
  useEffect(() => { ['hmm_sync_crypto', 'hmm_sync_crypto_key'].forEach(k => localStorage.removeItem(k)); }, []);

  useEffect(() => {
    let pushTimer = null;
    let pushInFlight = false;
    let pollTimer = null;
    let warnedLocked = false;

    // One toast per launch: a backup this version cannot read would otherwise
    // nag on every local edit and every 60s poll.
    const warnUnreadable = msg => {
      if (warnedLocked) return;
      warnedLocked = true;
      addToast(msg, 'warning');
    };

    const stop = () => {
      clearTimeout(pushTimer); pushTimer = null;
      clearInterval(pollTimer); pollTimer = null;
      delete window.__hmmOnDataChange;
    };

    const doPush = async (url, token) => {
      pushInFlight = true;
      try {
        const res = await RailwaySync.push(url, token, S.syncRevision());
        localStorage.setItem('hmm_railway_last_sync', res.updatedAt);
        S.setSyncRevision(res.revision);
      } catch (e) {
        // Another device wrote since this one last read: never overwrite it
        // unattended — pull and merge instead, which is what poll() already
        // does (and it only reloads when something actually changed).
        if (e.legacyEncrypted) {
          warnUnreadable(e.message);
        } else if (e.conflict) {
          pushInFlight = false;
          await poll(url, token);
        } else {
          console.warn('Auto-sync push failed:', e);
        }
      } finally {
        pushInFlight = false;
      }
    };

    const poll = async (url, token) => {
      if (pushInFlight || pushTimer) return; // local changes pending, don't clobber them
      try {
        const remote = await RailwaySync.meta(url, token);
        const remoteUpdatedAt = remote && remote.updatedAt;
        const lastSync = localStorage.getItem('hmm_railway_last_sync');
        if (remoteUpdatedAt && (!lastSync || new Date(remoteUpdatedAt) > new Date(lastSync))) {
          const { data, revision } = await RailwaySync.pull(url, token);
          if (revision != null) S.setSyncRevision(revision);
          // Merge, never replace: an unattended poll must not discard what was
          // typed here since the last push. Only reload when something landed.
          const stats = await GistSync.restorePayload(data, { mode: 'merge' });
          // Store the server's updated_at (from the meta check above), not
          // data.exportedAt: that's the *other* device's client clock, which
          // would make this device think its own pull is instantly stale again.
          localStorage.setItem('hmm_railway_last_sync', remoteUpdatedAt);
          if (stats && (stats.changed > 0 || stats.keys > 0)) {
            addToast(`Synced ${stats.changed || 0} change${stats.changed === 1 ? '' : 's'}${stats.keys ? ` and ${stats.keys} key${stats.keys === 1 ? '' : 's'}` : ''} from another device, reloading...`, 'success');
            setTimeout(() => window.location.reload(), 1400);
          }
        }
      } catch (e) {
        if (e.legacyEncrypted) warnUnreadable(e.message);
        else console.warn('Auto-sync poll failed:', e);
      }
    };

    const start = async () => {
      stop();
      const url = localStorage.getItem('hmm_railway_url');
      const token = localStorage.getItem('hmm_railway_token');
      const enabled = localStorage.getItem('hmm_railway_autosync') === 'true';
      if (!enabled || !url || !token) return;
      window.__hmmOnDataChange = () => {
        clearTimeout(pushTimer);
        pushTimer = setTimeout(() => { pushTimer = null; doPush(url, token); }, 4000);
      };
      poll(url, token); // catch up on load
      pollTimer = setInterval(() => poll(url, token), 60000);
    };

    start();
    window.addEventListener('hmm-railway-config-changed', start);
    return () => { window.removeEventListener('hmm-railway-config-changed', start); stop(); };
  }, []);

  // G12: the open chat publishes the actions the palette's `>` mode can run.
  // A ref, not state: the chat refreshes it every render and nothing here has
  // to re-render in response.
  const chatActions = useRef([]);

  const openModal  = useCallback((type, data = null) => setModal({ type, data }), []);
  const modalRef = useRef(null);
  modalRef.current = modal;
  const closeModal = useCallback(() => {
    if (!modalRef.current) return;
    if (motionOff()) {
      document.body.classList.remove('modal-closing');
      setModal(null);
      return;
    }
    document.body.classList.add('modal-closing');
    clearTimeout(modalTimer.current);
    modalTimer.current = setTimeout(() => {
      setModal(null);
      document.body.classList.remove('modal-closing');
    }, 160);
  }, []);

  const saveSettings = useCallback(s => {
    S.saveSettings(s);
    setSettingsState(s);
    document.documentElement.setAttribute('data-theme', (!s.theme || s.theme === 'terminal') ? '' : s.theme);
  }, []);

  const selectChar = useCallback(async id => {
    const c = S.chars().find(x => x.id === id);
    if (!c) return;
    // F42: a chat is read from IDB when its character is opened, not at boot.
    await S.loadChats(id);
    setCurrentChar(c); setPage(null);
    // On phones, close the drawer after picking a character
    if (window.matchMedia(PHONE_MQ).matches) setCollapsed(true);
  }, []);

  const exportAll = useCallback(async () => {
    // Same payload shape as GistSync (characters, chats, histories, lorebook,
    // scripts, personas, secret-stripped settings) so this file round-trips
    // through both the gist sync and the Import Character file picker.
    // F42: the backup needs every chat, which boot no longer keeps in memory.
    await S.loadAllChats();
    const data = GistSync.buildPayload();
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), {
      href: url,
      download: `inkling_backup_${new Date().toLocaleDateString().replace(/\//g, '-')}.json`
    }).click();
    URL.revokeObjectURL(url);
    addToast('Full backup exported', 'success');
  }, [addToast]);

  // Global keyboard shortcuts
  useEffect(() => {
    const fn = e => {
      if (e.ctrlKey && e.key === 'k') { e.preventDefault(); setCmdOpen(v => !v); }
      if (e.ctrlKey && e.key === ',') { e.preventDefault(); openModal('settings'); }
      if (e.ctrlKey && e.key === 'n') { e.preventDefault(); openModal('char-editor', null); }
      if (e.ctrlKey && e.key === 's') { e.preventDefault(); openModal('sync'); }
      // G12: `?` lists every binding, but only where it is not being typed.
      const typing = /^(input|textarea|select)$/i.test(e.target?.tagName || '') || e.target?.isContentEditable;
      // Some layouts and synthetic drivers report Shift+/ as key "/" with shift.
      if ((e.key === '?' || (e.shiftKey && e.key === '/')) && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (cmdOpen) setCmdOpen(false);
        openModal('shortcuts');
      }
      if (e.key === 'Escape') {
        setLibMenuOpen(false);
        setCmdOpen(false);
        // Modals with unsaved-work risk (char/group editor) register a guard
        // that confirms before letting Escape discard changes.
        if (!window.__hmmModalGuard || window.__hmmModalGuard()) closeModal();
      }
    };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [openModal, closeModal, cmdOpen]);

  // Sidebar drag-resize
  const startResize = useCallback(e => {
    const startX = e.clientX, startW = sidebarWidth;
    const onMove = ev => setSidebarWidth(Math.max(200, Math.min(420, startW + ev.clientX - startX)));
    const onUp   = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [sidebarWidth]);

  // Track viewport — keep isMobile in sync, auto-collapse when crossing into mobile
  useEffect(() => {
    const mq = window.matchMedia(PHONE_MQ);
    const onChange = e => { setIsMobile(e.matches); setCollapsed(e.matches); };
    mq.addEventListener ? mq.addEventListener('change', onChange) : mq.addListener(onChange);
    return () => { mq.removeEventListener ? mq.removeEventListener('change', onChange) : mq.removeListener(onChange); };
  }, []);

  // History restore helper
  const restoreHistory = msgs => {
    if (!currentChar) return;
    const cur = S.chat(currentChar.id);
    if (cur.length > 0) {
      const hist = S.history(currentChar.id);
      const title = cur.find(m => m.role === 'user');
      const titleText = title ? (typeof title.content === 'string' ? title.content : title.content?.find?.(c => c.type === 'text')?.text || '') : 'Session';
      S.saveHistory(currentChar.id, [{ id: genId(), title: titleText.slice(0, 60), messages: cur, savedAt: new Date().toISOString(), messageCount: cur.length }, ...hist].slice(0, 50));
    }
    S.saveChat(currentChar.id, msgs);
    // Force ChatView remount by briefly nulling then restoring
    const saved = currentChar;
    setCurrentChar(null);
    setTimeout(() => {
      const fresh = S.chars().find(c => c.id === saved.id);
      setCurrentChar(fresh || saved);
    }, 30);
    addToast('Session restored', 'success');
  };

  // Show the model actually in use: settings.model is the Anthropic id and is
  // stale/meaningless once OpenRouter or a local endpoint is selected.
  const provider = settings.provider || 'claude';
  const activeModel = providerProfile(settings).model;
  const modelShort = (activeModel || 'no model').replace(/^claude-/, '').replace(/-20\d{6}$/, '');

  const ctx = {
    chars, setChars,
    currentChar, setCurrentChar,
    settings, saveSettings,
    toasts, addToast,
    modal, openModal, closeModal,
    chatActions,
    page, setPage,
    cmdOpen, setCmdOpen, cmdClosing,
    jumpTo, setJumpTo,
    sidebarWidth,
    selectChar, exportAll,
    personas, setPersonas,
    activePersonaId, setActivePersonaId,
    activePersona,
    isMobile,
  };

  const overlays = (
    <>
      <ToastStack />
      <CommandPalette />

      {modal?.type === 'settings'    && <SettingsModal onClose={closeModal} />}
      {modal?.type === 'char-editor' && <CharEditorModal editId={modal.data} onClose={closeModal} />}
      {modal?.type === 'group-editor' && <GroupEditorModal editId={modal.data} onClose={closeModal} />}
      {modal?.type === 'import'      && <ImportModal onClose={closeModal} />}
      {modal?.type === 'personas'    && <PersonasModal onClose={closeModal} />}
      {modal?.type === 'sync'        && <SyncModal onClose={closeModal} />}
      {modal?.type === 'lorebook'    && <LorebookModal onClose={closeModal} />}
      {modal?.type === 'changelog'   && <ChangelogModal onClose={closeModal} />}
      {modal?.type === 'mcp-setup'   && <McpSetupModal onClose={closeModal} />}
      {modal?.type === 'local-models' && <LocalModelsModal onClose={closeModal} />}
      {modal?.type === 'context'   && <ContextInspectorModal data={modal.data} onClose={closeModal} />}
      {modal?.type === 'shortcuts' && <ShortcutSheetModal onClose={closeModal} />}
      {modal?.type === 'history' && currentChar && (
        <HistoryModal char={currentChar} onRestore={restoreHistory} onClose={closeModal} />
      )}
    </>
  );

  if (isMobile) {
    return (
      <AppCtx.Provider value={ctx}>
        <MobileApp exportAll={exportAll} modelShort={modelShort} provider={provider} />
        <StorageAlert fault={storageFault} onExport={exportAll} />
        {overlays}
      </AppCtx.Provider>
    );
  }

  return (
    <AppCtx.Provider value={ctx}>
      <div className="app">

        {/* ── Top bar ── */}
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="btn-icon" style={{ width: 30, height: 30 }}
              onClick={() => setCollapsed(v => !v)}
              title={collapsed ? 'Show sidebar' : 'Hide sidebar'}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                <path d="M3 6H21M3 12H21M3 18H21" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
              </svg>
            </button>
            <div className="logo" onClick={() => { setCurrentChar(null); setPage(null); }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" style={{ color: 'var(--accent)', flexShrink: 0 }}>
                <path d="M12 2C12 2 5 11 5 15.5C5 19.09 8.13 22 12 22C15.87 22 19 19.09 19 15.5C19 11 12 2 12 2Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>
              </svg>
              <span className="logo-text">Inkling</span>
            </div>
          </div>

          <button className="cmd-trigger" onClick={() => setCmdOpen(true)} title="Command palette (Ctrl+K)">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
              <circle cx="11" cy="11" r="8" stroke="currentColor" strokeWidth="2"/>
              <path d="M21 21L16.65 16.65" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            </svg>
            <span style={{ flex: 1, textAlign: 'left' }}>Search characters or commands...</span>
            <span className="cmd-kbd">Ctrl K</span>
          </button>

          <div className="topbar-right">
            <button className="btn-icon" title="Buddy — personal AI chat (separate from characters)" onClick={() => setPage('buddy')} style={{ color: page === 'buddy' ? 'var(--accent)' : undefined }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M21 12C21 16.42 16.97 20 12 20C10.79 20 9.63 19.79 8.57 19.41L3 21L4.47 16.17C3.55 14.97 3 13.56 3 12C3 7.58 7.03 4 12 4C16.97 4 21 7.58 21 12Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/><path d="M8 11H8.01M12 11H12.01M16 11H16.01" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"/></svg>
            </button>
            <div className="topbar-menu-wrap">
              <button className="btn-icon" title="Library" aria-expanded={libMenuOpen} onClick={() => setLibMenuOpen(v => !v)}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/></svg>
              </button>
              {libMenuOpen && (
                <>
                  <div className="topbar-menu-backdrop" onClick={() => setLibMenuOpen(false)} />
                  <div className="hdr-menu topbar-menu" onClick={e => e.stopPropagation()}>
                    <button type="button" className="hdr-menu-item" onClick={() => { setLibMenuOpen(false); openModal('lorebook'); }}>Lorebook / Scripts</button>
                    <button type="button" className="hdr-menu-item" onClick={() => { setLibMenuOpen(false); openModal('sync'); }}>Sync</button>
                    <button type="button" className="hdr-menu-item" onClick={() => { setLibMenuOpen(false); openModal('import'); }}>Import</button>
                    <button type="button" className="hdr-menu-item" onClick={() => { setLibMenuOpen(false); exportAll(); }}>Export backup</button>
                    <button type="button" className="hdr-menu-item" onClick={() => { setLibMenuOpen(false); openModal('local-models'); }}>Local models</button>
                    <button type="button" className="hdr-menu-item" onClick={() => { setLibMenuOpen(false); openModal('mcp-setup'); }}>MCP</button>
                  </div>
                </>
              )}
            </div>
            <button className="btn-icon" title="Settings (Ctrl+,)" onClick={() => openModal('settings')}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2"/><path d="M12 1V3M12 21V23M4.22 4.22L5.64 5.64M18.36 18.36L19.78 19.78M1 12H3M21 12H23M4.22 19.78L5.64 18.36M18.36 5.64L19.78 4.22" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
            </button>
          </div>
        </header>

        {/* ── Main ── */}
        <div className={`main${isMobile ? ' is-mobile' : ''}`}>
          {!collapsed && (
            <>
              {isMobile && <div className="sidebar-backdrop" onClick={() => setCollapsed(true)} />}
              <Sidebar />
              {!isMobile && <div className="resize-handle" onMouseDown={startResize} title="Drag to resize" />}
            </>
          )}
          <main className="chat-area">
            {page === 'folders'
              ? <FoldersPage onClose={() => setPage(null)} />
              : page === 'buddy'
              ? <BuddyView />
              : !currentChar
              ? <WelcomeScreen chars={chars} onNewChar={() => openModal('char-editor', null)} onImport={() => openModal('import')} onSelectChar={selectChar} />
              : <ChatView key={currentChar.id} />
            }
          </main>
        </div>

        <StorageAlert fault={storageFault} onExport={exportAll} />

        {/* ── Status bar ── */}
        <div className="statusbar">
          <span>{chars.length} character{chars.length !== 1 ? 's' : ''}</span>
          <span>|</span>
          <span>{provider !== 'claude' ? `${provider} · ` : ''}{modelShort}</span>
          {currentChar && (
            <>
              <span>|</span>
              <span style={{ color: 'var(--accent)' }}>{currentChar.name}</span>
            </>
          )}
          <button type="button" className="statusbar-right statusbar-help" onClick={() => openModal('shortcuts')}>Shortcuts</button>
        </div>
      </div>

      {overlays}
    </AppCtx.Provider>
  );
}

// Wait for IndexedDB hydration before first render (fixes quota-era data loading)
(window.InklingStorageReady || Promise.resolve()).then(() => {
  // C21: install a saved textbox font before the first render, so the textbox
  // measures and paints with it rather than swapping fonts a frame later.
  window.applyTextboxFont(window.S.textboxFont());
  ReactDOM.createRoot(document.getElementById('root')).render(<App />);
});
