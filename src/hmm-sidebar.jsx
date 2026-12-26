// hmm-sidebar.jsx — Character list sidebar
const { useState, useContext } = React;
const { AppCtx, S, charBg, charFg, avatarPx, sidebarRows,
  sidebarSortOptions, sidebarSortValue, withSidebarSort, sidebarSortCharacters } = window;

function CharAvatar({ char, size = 40 }) {
  const [failed, setFailed] = useState(false);
  const isPlaceholder = !char.avatar || char.avatar.includes('default-avatar') || char.avatar.startsWith('/assets/');
  if (failed || isPlaceholder) {
    return (
      <div style={{
        width: size, height: size,
        background: charBg(char.name),
        color: charFg(char.name),
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: Math.round(size * 0.36), fontWeight: 700,
        flexShrink: 0, border: '1px solid var(--border2)', fontFamily: 'var(--font)',
        letterSpacing: '0.02em',
      }}>
        {(char.name || '?').slice(0, 2).toUpperCase()}
      </div>
    );
  }
  return (
    <img
      src={char.avatar} alt={char.name} onError={() => setFailed(true)}
      style={{ width: size, height: size, objectFit: 'cover', flexShrink: 0, border: '1px solid var(--border2)' }}
    />
  );
}

// F36: `row` arrives already resolved from the one small chat-summary map, so
// drawing the list no longer opens a chat per character.
function CharCard({ row, isActive, onSelect, onFav }) {
  const ctx = useContext(AppCtx);
  const { char, preview } = row;

  return (
    <div
      className={`char-card${isActive ? ' active' : ''}`}
      onClick={() => onSelect(char.id)}
    >
      <CharAvatar char={char} size={avatarPx(ctx.settings, 48)} />
      <div className="char-card-info">
        <div className="char-card-name">{char.isGroup ? '◈ ' : ''}{char.name}</div>
        <div className="char-card-preview">{preview || '—'}</div>
        {char.tags?.length > 0 && (
          <div className="char-tags">
            {char.tags.slice(0, 3).map(t => <span key={t} className="tag">{t}</span>)}
          </div>
        )}
      </div>
      <button
        className={`fav-btn${char.favorite ? ' active' : ''}`}
        onClick={e => { e.stopPropagation(); onFav(char.id); }}
        title={char.favorite ? 'Unfavorite' : 'Favorite'}
      >★</button>
    </div>
  );
}

function Sidebar() {
  const ctx = useContext(AppCtx);
  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState(null);
  // F37: the order choice lives in settings, so a reload keeps it selected.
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
  // Sorting last so a filter never reshuffles the order unexpectedly.
  chars = sidebarSortCharacters(chars, sortMode);
  // One metadata read for the whole list, after filtering, so a 500-character
  // library costs the same as a 5-character one.
  const rows = sidebarRows(chars, S);

  return (
    <aside className="sidebar" style={{ width: ctx.sidebarWidth }}>
      <div className="sidebar-top">
        <div className="sidebar-search">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" style={{ color: 'var(--text3)', flexShrink: 0 }}>
            <circle cx="11" cy="11" r="8" stroke="currentColor" strokeWidth="2"/>
            <path d="M21 21L16.65 16.65" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
          </svg>
          <input
            placeholder="Search characters..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            onKeyDown={e => e.key === 'Escape' && setSearch('')}
          />
          {search && (
            <button onClick={() => setSearch('')} style={{ color: 'var(--text3)', fontSize: 14, lineHeight: 1, width: 16, height: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>×</button>
          )}
        </div>
        <div className="char-filters">
          {sidebarSortOptions().map(([v, l]) => (
            <button
              key={v}
              className={`filter-btn${sortMode === v ? ' active' : ''}`}
              onClick={() => setSort(v)}
            >{l}</button>
          ))}
          <button
            className="filter-btn"
            style={{ flex: 1.7, whiteSpace: "nowrap" }} onClick={() => ctx.setPage("folders")}
            title="Organize characters into folders"
          >▤ FOLDERS</button>
        </div>
        {allTags.length > 0 && (
          <div style={{ display: 'flex', gap: 4, overflowX: 'auto', padding: '6px 10px 2px', scrollbarWidth: 'none' }}>
            {allTags.map(t => (
              <span
                key={t} className="tag"
                onClick={() => setTagFilter(tagFilter === t ? null : t)}
                style={{ cursor: 'pointer', flexShrink: 0, ...(tagFilter === t ? { background: 'var(--accent3)', color: 'var(--accent)', fontWeight: 700 } : {}) }}
              >{t}</span>
            ))}
          </div>
        )}
      </div>

      <div className="char-list">
        {chars.length === 0 ? (
          <div className="chars-empty">
            <div className="empty-icon">{search ? '⌀' : '◈'}</div>
            {search
              ? <div>No matches for "{search}"</div>
              : <>
                  <div>No characters yet</div>
                  <div style={{ fontSize: 10, color: 'var(--text3)', marginTop: 4 }}>Use the button below to create one</div>
                </>
            }
          </div>
        ) : rows.map(row => (
          <CharCard
            key={row.char.id}
            row={row}
            isActive={ctx.currentChar?.id === row.char.id}
            onSelect={ctx.selectChar}
            onFav={toggleFav}
          />
        ))}
      </div>

      <button
        className="btn-new-char buddy-open"
        onClick={() => ctx.setPage('buddy')}
        title="Buddy — your personal AI chat, separate from your characters"
      >◎ BUDDY</button>
      <div style={{ display: 'flex' }}>
        <button className="btn-new-char" style={{ flex: 1.4 }} onClick={() => ctx.openModal('char-editor', null)}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
            <path d="M12 5V19M5 12H19" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/>
          </svg>
          NEW CHAR
        </button>
        <button className="btn-new-char" style={{ flex: 1, borderLeft: '1px solid var(--border2)' }} onClick={() => ctx.openModal('group-editor', null)} title="Group chat — multiple characters in one scene">
          ◈ GROUP
        </button>
      </div>
    </aside>
  );
}

Object.assign(window, { Sidebar, CharAvatar });
