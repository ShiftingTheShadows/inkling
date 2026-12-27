// hmm-mobile.jsx — Purpose-built phone shell. Desktop keeps `.app`; phones
// mount `.m-app` instead: bottom tabs, stacked full-screen views, and sheets.
const { useState, useEffect, useContext, useMemo, useRef } = React;
const {
  AppCtx, S, sidebarRows, sidebarSortOptions, sidebarSortValue, withSidebarSort,
  sidebarSortCharacters, avatarPx, providerProfile,
} = window;
const { CharAvatar, ChatView, FoldersPage, BuddyView } = window;

function motionOff() {
  return document.body.classList.contains('reduce-motion')
    || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function MobileSheet({ title, onClose, children, tall }) {
  const [closing, setClosing] = useState(false);
  const done = useRef(false);
  const requestClose = () => {
    if (done.current) return;
    const finish = () => { done.current = true; onClose(); };
    if (motionOff()) { finish(); return; }
    setClosing(true);
    setTimeout(finish, 180);
  };
  return (
    <div className={`m-sheet-overlay${closing ? ' closing' : ''}`} onClick={requestClose} role="presentation">
      <div
        className={`m-sheet${tall ? ' m-sheet-tall' : ''}${closing ? ' closing' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title || 'Sheet'}
        onClick={e => e.stopPropagation()}
      >
        <div className="m-sheet-handle" aria-hidden="true" />
        {title && (
          <div className="m-sheet-head">
            <span className="m-sheet-title">{title}</span>
            <button type="button" className="m-icon-btn" onClick={requestClose} title="Close">×</button>
          </div>
        )}
        <div
          className="m-sheet-body"
          onClick={e => { if (e.target.closest('.m-sheet-item')) requestClose(); }}
        >{children}</div>
      </div>
    </div>
  );
}

function MobileNavBar({ title, subtitle, left, right }) {
  return (
    <header className="m-navbar">
      <div className="m-navbar-left">{left}</div>
      <div className="m-navbar-text">
        <div className="m-navbar-title">{title}</div>
        {subtitle ? <div className="m-navbar-sub">{subtitle}</div> : null}
      </div>
      <div className="m-navbar-right">{right}</div>
    </header>
  );
}

function MobileTabBar({ tab, onTab }) {
  const items = [
    ['chats', 'Chats', 'M4 5h16v11H8l-4 4V5z'],
    ['folders', 'Folders', 'M3 7h7l2 2h9v10H3V7z'],
    ['buddy', 'Buddy', 'M12 4c4.4 0 8 2.9 8 6.5S16.4 17 12 17c-.8 0-1.6-.1-2.3-.3L5 19l1.2-3.4C5.4 14.4 4 12.6 4 10.5 4 6.9 7.6 4 12 4z'],
    ['more', 'More', 'M5 12h.01M12 12h.01M19 12h.01'],
  ];
  return (
    <nav className="m-tabbar" aria-label="Main">
      {items.map(([id, label, d]) => (
        <button
          key={id}
          type="button"
          className={`m-tab${tab === id ? ' active' : ''}`}
          aria-current={tab === id ? 'page' : undefined}
          onClick={() => onTab(id)}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            {id === 'more'
              ? <><circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/></>
              : <path d={d} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round"/>}
          </svg>
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}

function MobileChatsList({ onOpenChat }) {
  const ctx = useContext(AppCtx);
  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const sortMode = sidebarSortValue(ctx.settings);
  const setSort = mode => ctx.saveSettings(withSidebarSort(ctx.settings, mode));
  const allTags = [...new Set(ctx.chars.flatMap(c => c.tags || []))].sort();

  const toggleFav = id => {
    ctx.setChars(prev => {
      const next = prev.map(c => c.id === id ? { ...c, favorite: !c.favorite } : c);
      S.saveChars(next);
      return next;
    });
  };

  let chars = [...ctx.chars];
  if (search.trim()) {
    const q = search.toLowerCase();
    chars = chars.filter(c =>
      c.name.toLowerCase().includes(q) ||
      (c.tags || []).some(t => t.toLowerCase().includes(q)) ||
      (c.description || '').toLowerCase().includes(q)
    );
  }
  if (sortMode === 'fav') chars = chars.filter(c => c.favorite);
  if (tagFilter) chars = chars.filter(c => (c.tags || []).includes(tagFilter));
  chars = sidebarSortCharacters(chars, sortMode);
  const rows = sidebarRows(chars, S);

  const recents = useMemo(() => {
    const meta = S.chatMeta();
    return [...ctx.chars]
      .filter(c => (meta[c.id]?.count || 0) > 0)
      .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))
      .slice(0, 8);
  }, [ctx.chars]);

  return (
    <div className="m-page m-chats">
      <MobileNavBar
        title="Inkling"
        subtitle={`${ctx.chars.length} character${ctx.chars.length === 1 ? '' : 's'}`}
        right={
          <>
            <button type="button" className="m-icon-btn" title="Search" onClick={() => ctx.setCmdOpen(true)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2"/><path d="M20 20L16.5 16.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
            </button>
            <button type="button" className="m-icon-btn m-icon-accent" title="New" onClick={() => setCreateOpen(true)}>+</button>
          </>
        }
      />
      <div className="m-search">
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Search characters"
          aria-label="Search characters"
        />
        {search ? <button type="button" className="m-icon-btn" onClick={() => setSearch('')} title="Clear search">×</button> : null}
      </div>
      <div className="m-chip-row" role="tablist" aria-label="Sort">
        {sidebarSortOptions().map(([v, l]) => (
          <button key={v} type="button" className={`m-chip${sortMode === v ? ' active' : ''}`} onClick={() => setSort(v)}>{l}</button>
        ))}
      </div>
      {allTags.length > 0 && (
        <div className="m-chip-row">
          {allTags.map(t => (
            <button key={t} type="button" className={`m-chip${tagFilter === t ? ' active' : ''}`} onClick={() => setTagFilter(tagFilter === t ? null : t)}>{t}</button>
          ))}
        </div>
      )}
      <div className="m-scroll">
        {!search && recents.length > 0 && (
          <section className="m-section">
            <div className="m-section-label">Continue</div>
            <div className="m-recent-row">
              {recents.map(c => (
                <button key={c.id} type="button" className="m-recent" onClick={() => onOpenChat(c.id)}>
                  <CharAvatar char={c} size={52} />
                  <span className="m-recent-name">{c.name}</span>
                </button>
              ))}
            </div>
          </section>
        )}
        <section className="m-section">
          <div className="m-section-label">{search ? 'Matches' : 'All chats'}</div>
          {rows.length === 0 ? (
            <div className="m-empty">
              <div className="m-empty-title">{search ? 'No matches' : 'No characters yet'}</div>
              <div className="m-empty-sub">{search ? 'Try another name or tag.' : 'Create a character or import a card to start.'}</div>
              {!search && (
                <div className="m-empty-actions">
                  <button type="button" className="btn-primary" onClick={() => ctx.openModal('char-editor', null)}>CREATE</button>
                  <button type="button" className="btn-secondary" onClick={() => ctx.openModal('import')}>IMPORT</button>
                </div>
              )}
            </div>
          ) : rows.map(row => {
            const { char, preview } = row;
            return (
              <div key={char.id} className={`m-char-row${ctx.currentChar?.id === char.id ? ' active' : ''}`}>
                <button type="button" className="m-char-main" onClick={() => onOpenChat(char.id)}>
                  <CharAvatar char={char} size={avatarPx(ctx.settings, 48)} />
                  <span className="m-char-text">
                    <span className="m-char-name">{char.isGroup ? '◈ ' : ''}{char.name}</span>
                    <span className="m-char-preview">{preview || 'No messages yet'}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className={`m-fav${char.favorite ? ' active' : ''}`}
                  title={char.favorite ? 'Unfavorite' : 'Favorite'}
                  onClick={() => toggleFav(char.id)}
                >★</button>
              </div>
            );
          })}
        </section>
      </div>
      {createOpen && (
        <MobileSheet title="New" onClose={() => setCreateOpen(false)}>
          <button type="button" className="m-sheet-item" onClick={() => ctx.openModal('char-editor', null)}>New character</button>
          <button type="button" className="m-sheet-item" onClick={() => ctx.openModal('group-editor', null)}>New group chat</button>
          <button type="button" className="m-sheet-item" onClick={() => ctx.openModal('import')}>Import PNG / JSON</button>
        </MobileSheet>
      )}
    </div>
  );
}

function MobileChatScreen({ onBack }) {
  const ctx = useContext(AppCtx);
  if (!ctx.currentChar) return null;
  return (
    <div className="m-page m-chat-page">
      <ChatView key={ctx.currentChar.id} onMobileBack={onBack} />
    </div>
  );
}

function MobileMore({ exportAll, modelShort, provider }) {
  const ctx = useContext(AppCtx);
  const persona = ctx.activePersona?.name || 'You';
  const groups = [
    ['You', [
      ['Settings', 'Model, keys, appearance, data', () => ctx.openModal('settings')],
      ['Themes', 'Built-in themes, background, custom CSS', () => ctx.openModal('settings')],
      ['Personas', `Speaking as ${persona}`, () => ctx.openModal('personas')],
    ]],
    ['Library', [
      ['Lorebook / Scripts', 'World info and keyword triggers', () => ctx.openModal('lorebook')],
      ['Import', 'Character cards and backups', () => ctx.openModal('import')],
      ['Export backup', 'Download everything as JSON', exportAll],
      ['Search', 'Characters, chats, commands', () => ctx.setCmdOpen(true)],
    ]],
    ['Connections', [
      ['Sync', 'GitHub Gist or Railway backup', () => ctx.openModal('sync')],
      ['Local models', 'Ollama list, pull, delete', () => ctx.openModal('local-models')],
      ['MCP', 'Connect Claude, Cursor, or the phone app', () => ctx.openModal('mcp-setup')],
    ]],
    ['Help', [
      ['Changelog', 'What changed in this version', () => ctx.openModal('changelog')],
      ['Shortcuts', 'Keyboard bindings', () => ctx.openModal('shortcuts')],
    ]],
  ];
  return (
    <div className="m-page">
      <MobileNavBar title="More" subtitle={`${provider !== 'claude' ? `${provider} · ` : ''}${modelShort}`} />
      <div className="m-scroll">
        <div className="m-more-hero">
          <div className="m-more-kicker">THIS DEVICE</div>
          <div className="m-more-title">Inkling stays on your phone</div>
          <div className="m-more-sub">Characters, chats, personas and lorebooks live in local storage. Sync only runs if you set it up.</div>
        </div>
        {groups.map(([heading, rows]) => (
          <div key={heading} className="m-more-group">
            <div className="m-section-label">{heading}</div>
            <div className="m-more-list">
              {rows.map(([label, sub, action]) => (
                <button key={label} type="button" className="m-more-row" onClick={action}>
                  <span className="m-more-row-text">
                    <span className="m-more-row-label">{label}</span>
                    <span className="m-more-row-sub">{sub}</span>
                  </span>
                  <span className="m-more-chevron" aria-hidden="true">›</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function MobileApp({ exportAll, modelShort, provider }) {
  const ctx = useContext(AppCtx);
  const [tab, setTab] = useState('chats');
  const [buddyChat, setBuddyChat] = useState(false);
  const [enter, setEnter] = useState('tab');

  useEffect(() => {
    document.body.classList.add('m-ui');
    return () => document.body.classList.remove('m-ui');
  }, []);

  useEffect(() => {
    if (ctx.page === 'folders') setTab('folders');
    if (ctx.page === 'buddy') setTab('buddy');
  }, [ctx.page]);

  const openChat = async id => {
    setEnter('fwd');
    await ctx.selectChar(id);
    setTab('chats');
    ctx.setPage(null);
  };

  const inChat = !!ctx.currentChar;
  const hideTabs = inChat || (tab === 'buddy' && buddyChat);

  const switchTab = id => {
    setEnter('tab');
    setTab(id);
    setBuddyChat(false);
    if (id === 'folders') ctx.setPage('folders');
    else if (id === 'buddy') ctx.setPage('buddy');
    else ctx.setPage(null);
    if (id !== 'chats' && ctx.currentChar) ctx.setCurrentChar(null);
  };

  return (
    <div className={`m-app${hideTabs ? ' m-app-stack' : ''} m-enter-${enter}`}>
      <div className="m-stage">
        {inChat ? (
          <MobileChatScreen onBack={() => { setEnter('back'); ctx.setCurrentChar(null); }} />
        ) : tab === 'folders' ? (
          <div className="m-page m-folders-page">
            <FoldersPage embedded onClose={() => switchTab('chats')} />
          </div>
        ) : tab === 'buddy' ? (
          <BuddyView mobile onMobilePane={open => { setEnter(open ? 'fwd' : 'back'); setBuddyChat(open); }} />
        ) : tab === 'more' ? (
          <MobileMore exportAll={exportAll} modelShort={modelShort} provider={provider} />
        ) : (
          <MobileChatsList onOpenChat={openChat} />
        )}
      </div>
      {!hideTabs && <MobileTabBar tab={tab} onTab={switchTab} />}
    </div>
  );
}

Object.assign(window, { MobileApp, MobileSheet, MobileNavBar, MobileTabBar });
