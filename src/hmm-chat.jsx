// hmm-chat.jsx — Chat view, messages, input
const { useState, useContext, useEffect, useLayoutEffect, useRef, useCallback } = React;
const { AppCtx, S, genId, estimateTokens, contextTokensFromMessages, modelContextLength, contextInspector,
  assistReviewNext, assistReviewText, assistReviewCycle,
  assistScopeFromDraft, assistScopeSplice, assistTonePresets, assistToneHint, assistOptionsBlock,
  assistDiff, assistDiffStats, assistCleanText, assistStreamText,
  assistSelectionIn, assistMessageTarget, assistTargetSplice,
  groupContinueSpeaker,
  nextGroupSpeaker, parseDirectorChoice, normalizeGroupReplies, formatTime, renderMarkdown, renderChatMarkdown, charBg, charFg, callAI, buildSystemPrompt, summarizeMessages, compressImage, downloadCharJson, downloadCharPng, avatarPx, providerProfile, shouldAutoSummarize, utilitySettings, chatToMarkdown, chatToJson, chatToHtml,
  sceneBeats, distillChatPrompt, normalizeDistilledFields, auditDriftPrompt, normalizeDriftFindings,
  fragmentPrompt, fragmentSplice, fragmentToneHint, classifyAIError, assistFailure, assistRetryRequest,
  msgVaryActions, msgVaryAction, msgVaryPrompt, msgVaryBranch,
  buildChapters, storySoFarPrompt, normalizeStoryRecap,
  summaryFold, summaryUndo, summaryUndoCount,
  addFact, updateFact, deleteFact,
  assistStyleFor, assistPrefsPatch,
  PHONE_MQ,
  CHAT_WINDOW_SIZE, chatWindowStart, chatWindowGrow, chatWindowReveal } = window;
const { CharAvatar, Textbox } = window;

// G18: a suggestion rendered as an edit — additions in green, removals in red,
// everything else left alone. The diff is computed here from plain replacement
// text, so nothing depends on the model formatting a patch correctly.
function AssistDiffView({ base, next }) {
  const segs = assistDiff(base, next);
  const { added, removed } = assistDiffStats(segs);
  return (
    <>
      <div className="assist-diff-stats">
        <span className="assist-diff-add">+{added}</span>
        <span className="assist-diff-del">−{removed}</span>
        <span className="assist-diff-mode">LIVE WORD DIFF</span>
      </div>
      <div className="assist-diff">
        {segs.length === 0 && <span className="assist-diff-empty">Nothing to change yet</span>}
        {segs.map((s, i) => s.kind === 'del'
          ? <del key={i} className="ast-del">{s.text}</del>
          : s.kind === 'add'
            ? <ins key={i} className="ast-add">{s.text}</ins>
            : <span key={i} className="ast-same">{s.text}</span>)}
      </div>
    </>
  );
}

function UserAvatar({ persona, size = 32 }) {
  const name = persona?.name || 'You';
  const [failed, setFailed] = useState(false);
  if (persona?.avatar && !failed) {
    return (
      <img
        src={persona.avatar} alt={name} onError={() => setFailed(true)}
        style={{ width: size, height: size, objectFit: 'cover', flexShrink: 0, border: '1px solid var(--border2)' }}
      />
    );
  }
  return (
    <div style={{
      width: size, height: size,
      background: 'oklch(0.2 0.05 230deg)',
      color: 'oklch(0.65 0.1 230deg)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: Math.round(size * 0.36), fontWeight: 700,
      flexShrink: 0, border: '1px solid var(--border2)', fontFamily: 'var(--font)',
    }}>
      {name.slice(0, 2).toUpperCase()}
    </div>
  );
}

// Web-search activity under a reply: live status while the model is looking
// things up, then a collapsed list of the pages it used.
function SearchSources({ search, streaming }) {
  const { active, doing, queries = [], sources = [], error } = search;
  if (active && streaming) return <div className="search-status">🌐 {doing || 'searching'}…</div>;
  if (!sources.length && !queries.length && !error) return null;
  return (
    <>
      {error && <div className="search-status" style={{ color: 'var(--warning)' }}>🌐 search failed: {error}</div>}
      {(sources.length > 0 || queries.length > 0) && (
        <details className="search-sources">
          <summary>🌐 {sources.length} source{sources.length !== 1 ? 's' : ''}{queries.length ? ` · ${queries.length} search${queries.length !== 1 ? 'es' : ''}` : ''}</summary>
          {queries.length > 0 && <div className="search-queries">{queries.map((q, i) => <span key={i}>“{q}”</span>)}</div>}
          <ul>
            {sources.map(s => (
              <li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a> <span className="search-host">{window.WebSearch.host(s.url)}</span></li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function Message({ msg, char, settings, isStreaming, isLatest, grouped, onDelete, onCopy, onRegen, onRegenGuided, onEdit, onInPlace, onBranch, onPin, onChoice, onResizeTextbox, onFix, onAssist, onVary, onUndoSummary, present, mobile }) {
  const isUser = msg.role === 'user';
  const isNarrator = msg.narrator;
  const author = isNarrator ? 'NARRATOR' : (isUser ? (settings?.activePersona?.name || 'You') : char.name);
  const [editing, setEditing] = useState(false);
  const [editVal, setEditVal] = useState('');
  const [copied, setCopied] = useState(false);
  // G5: one tap on the newest reply offers the ways to retell it.
  const [varyOpen, setVaryOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const editRef = useRef(null);
  const holdRef = useRef(null);

  let textContent = '';
  if (typeof msg.content === 'string') textContent = msg.content;
  else if (Array.isArray(msg.content)) textContent = msg.content.find(c => c.type === 'text')?.text || '';

  // B16: a message can carry several images now.
  const imgEls = Array.isArray(msg.content)
    ? msg.content.filter(c => c.type === 'image' && c.source).map((ib, i) => {
        const src = `data:${ib.source.media_type};base64,${ib.source.data}`;
        return <img key={i} className="msg-image" src={src} alt="Attached" onClick={() => window.__hmmLightbox?.(src)} style={{ cursor: 'zoom-in' }} />;
      })
    : [];

  const hasBranches = msg.branches && msg.branches.length > 1;

  // Modern chat splits quoted dialogue and *actions* out of prose so the three
  // read differently; legacy (and Win98) keeps one flat markdown column. While
  // a reply streams, an as-yet-unclosed quote is already shown as speech so the
  // paragraph never restyles under the reader when the closing quote arrives.
  const bodyRenderer = text => (settings?.uiStyle !== 'legacy' && settings?.theme !== 'win98' && settings?.chatSegments !== false)
    ? renderChatMarkdown(text, { streaming: isStreaming })
    : renderMarkdown(text);

  // F6: rewrite only the selected span of this message. The result goes back
  // into the same textarea, so the rest of the message stays untouched and the
  // user still has to save it.
  const [rewriteBusy, setRewriteBusy] = useState(null);
  const [rewriteError, setRewriteError] = useState('');
  const rewriteSelection = async tone => {
    const ta = editRef.current;
    if (!ta || rewriteBusy) return;
    const s = ta.selectionStart, e = ta.selectionEnd;
    if (s === e) { setRewriteError('Select the words you want rewritten first.'); return; }
    setRewriteError('');
    setRewriteBusy(tone);
    try {
      const { system, user } = fragmentPrompt({
        char, persona: settings?.activePersona, text: editVal,
        fragment: editVal.slice(s, e), tone,
        style: assistStyleFor(char, settings).style ? `Style guidelines: ${assistStyleFor(char, settings).style}` : '',
      });
      const out = await callAI(
        [{ role: 'user', content: user }],
        { name: 'Assistant', description: '', personality: '', scenario: '', firstMessage: '', exampleDialogues: '', systemPrompt: '' },
        utilitySettings({ ...settings, temperature: 0.85 }), null, { system, plain: true, throwOnError: true },
      );
      const cleaned = String(out || '').trim().replace(/^```[a-z]*\n?|```$/gi, '').trim();
      if (!cleaned) throw new Error('The model came back empty.');
      const next = fragmentSplice(editVal, s, e, cleaned);
      setEditVal(next.value);
      requestAnimationFrame(() => { const el = editRef.current; if (!el) return; el.focus(); el.setSelectionRange(next.start, next.end); });
    } catch (err) {
      setRewriteError(classifyAIError(err).message);
    } finally {
      setRewriteBusy(null);
    }
  };

  const handleCopy = async () => {
    try { await navigator.clipboard.writeText(textContent); } catch {}
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
    onCopy?.();
  };

  const startEdit = () => { setEditVal(textContent); setEditing(true); setTimeout(() => editRef.current?.focus(), 40); };
  const submitEdit = () => { if (editVal.trim()) onEdit?.(msg.id, editVal.trim()); setEditing(false); };
  const saveInPlace = () => { if (editVal.trim()) onInPlace?.(msg.id, editVal.trim()); setEditing(false); };

  // B13: a horizontal swipe opens the editor on your own message, and steps
  // through variants on a reply that has them.
  const swipeRef = useRef(null);
  const onTouchStart = e => {
    swipeRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    if (!mobile) return;
    clearTimeout(holdRef.current);
    holdRef.current = setTimeout(() => { holdRef.current = 'fired'; setSheetOpen(true); }, 420);
  };
  const onTouchMove = e => {
    if (!mobile || !holdRef.current || holdRef.current === 'fired') return;
    const s = swipeRef.current;
    if (!s) return;
    if (Math.abs(e.touches[0].clientX - s.x) > 12 || Math.abs(e.touches[0].clientY - s.y) > 12) {
      clearTimeout(holdRef.current);
      holdRef.current = null;
    }
  };
  const onTouchEnd = e => {
    const held = holdRef.current === 'fired';
    if (holdRef.current && holdRef.current !== 'fired') clearTimeout(holdRef.current);
    holdRef.current = null;
    const s = swipeRef.current; swipeRef.current = null;
    if (held || !s) return;
    const dx = e.changedTouches[0].clientX - s.x;
    const dy = e.changedTouches[0].clientY - s.y;
    if (Math.abs(dx) < 60 || Math.abs(dy) > 50) return;
    if (isUser) startEdit();
    else if (hasBranches) onBranch?.(msg.id, dx < 0 ? 1 : -1);
  };

  const closeSheet = () => setSheetOpen(false);
  const sheetAction = fn => { fn?.(); };

  return (
    <div className={`msg${isUser ? ' user' : ' assistant'}${isNarrator ? ' narrator' : ''}${msg.pinned ? ' pinned' : ''}${grouped ? ' grouped' : ''}`} data-msg-id={msg.id} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} style={isNarrator ? { borderLeft: '2px solid var(--warning)', paddingLeft: 10 } : msg.pinned ? { borderLeft: '2px solid var(--accent)' } : !isUser ? { '--voice': charFg(char.name) } : {}}>
      {grouped
        ? <div className="msg-gutter">{settings?.showTimestamps !== false ? formatTime(msg.timestamp) : ''}</div>
        : <div className="msg-avatar">
            {isNarrator
              ? <div style={{ width: 42, height: 42, background: 'var(--surface3)', border: '1px dashed var(--warning)', color: 'var(--warning)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 17, flexShrink: 0 }}>◈</div>
              : isUser
                ? <UserAvatar persona={settings?.activePersona} size={avatarPx(settings, 42)} />
                : <CharAvatar char={char} size={avatarPx(settings, 42)} />}
          </div>
      }
      <div className="msg-body">
        {!grouped && (
        <div className="msg-meta">
          <span className={`msg-author${isUser ? ' user' : ''}`} style={isNarrator ? { color: 'var(--warning)' } : !isUser ? { color: charFg(char.name) } : {}}>{author}</span>
          {settings?.showTimestamps !== false && <span className="msg-time">{formatTime(msg.timestamp)}</span>}
          {msg.edited && <span className="msg-edited">(edited)</span>}
          {msg.pinned && <span style={{ fontSize: 10, color: 'var(--accent)', letterSpacing: '0.1em' }} title="Pinned to context">📌 PINNED</span>}
        </div>
        )}
        {imgEls}
        {editing ? (
          <div className="msg-edit-area">
            <textarea
              ref={editRef}
              className="msg-edit-textarea"
              value={editVal}
              onChange={e => setEditVal(e.target.value)}
              onKeyDown={e => {
                if (e.ctrlKey && e.key === 'Enter') submitEdit();
                if (e.key === 'Escape') setEditing(false);
              }}
            />
            <div className="msg-edit-actions">
              <button className="btn-secondary btn-sm" onClick={() => setEditing(false)}>CANCEL</button>
              <button className="btn-secondary btn-sm" onClick={saveInPlace}>SAVE</button>
              <button className="btn-primary btn-sm" onClick={submitEdit}>SAVE &amp; RESEND</button>
            </div>
            <div className="msg-rewrite-row">
              <span className="msg-rewrite-label">REWRITE SELECTION ▸</span>
              {[['shorten', 'SHORTER'], ['dialogue', 'MORE DIALOGUE'], ['plain', 'PLAINER'], ['punch', 'PUNCH UP']].map(([id, label]) => (
                <button
                  key={id} type="button" className="btn-secondary btn-sm"
                  disabled={!!rewriteBusy} title={fragmentToneHint(id)}
                  onClick={() => rewriteSelection(id)}
                >{rewriteBusy === id ? '…' : label}</button>
              ))}
            </div>
            {rewriteError && <div className="msg-rewrite-error">{rewriteError}</div>}
          </div>
        ) : msg.isSummary ? (
          <>
            <details className="msg-summary" style={{ border: '1px solid var(--border2)', background: 'var(--surface2)', padding: '7px 10px', margin: '2px 0' }}>
              <summary style={{ cursor: 'pointer', fontSize: 11, color: 'var(--text2)', letterSpacing: '0.06em' }}>
                Earlier context summarized{msg.summaryCount ? ` · ${msg.summaryCount} message${msg.summaryCount === 1 ? '' : 's'}` : ''}
              </summary>
              <div className="msg-content" style={{ marginTop: 8, opacity: 0.85 }} dangerouslySetInnerHTML={{ __html: renderMarkdown(textContent.replace(/^\[CONTEXT SUMMARY\]\s*/, '')) }} />
            </details>
            {/* G4: the summary is reversible — the messages it replaced are on it. */}
            {msg.hiddenMessages?.length ? (
              <button type="button" className="msg-summary-undo" onClick={() => onUndoSummary?.(msg.id)}
                title="Put the messages this summary replaced back, exactly as they were">
                ↺ UNDO SUMMARY · RESTORE {msg.hiddenMessages.length} MESSAGE{msg.hiddenMessages.length === 1 ? '' : 'S'}
              </button>
            ) : null}
          </>
        ) : char?.textboxStyle && char.textboxStyle !== 'none' && msg.role === 'assistant' ? (
          <Textbox
            char={char}
            text={textContent}
            settings={settings}
            streaming={isStreaming}
            isLatest={isLatest}
            onChoice={onChoice}
            onResize={onResizeTextbox}
            present={present}
          />
        ) : (
          <div
            className="msg-content"
            dangerouslySetInnerHTML={{
              __html: bodyRenderer(textContent) + (isStreaming ? '<span class="cursor"></span>' : '')
            }}
          />
        )}
        {msg.error && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', border: '1px solid var(--danger)', background: 'color-mix(in srgb, var(--danger) 8%, transparent)', padding: '7px 10px', fontSize: 11, color: 'var(--danger)', marginBottom: 4 }}>
            <span style={{ flex: '1 1 200px' }}>⚠ {msg.error}</span>
            {!isUser && <button className="btn-secondary btn-sm" onClick={() => onRegen?.()}>RETRY</button>}
            {!isUser && <button className="btn-secondary btn-sm" onClick={() => onFix?.()}>SWITCH PROVIDER</button>}
            <button className="btn-secondary btn-sm" onClick={() => onDelete?.(msg.id)}>DISMISS</button>
          </div>
        )}
        {msg.search && <SearchSources search={msg.search} streaming={isStreaming} />}
        <div className="msg-footer">
          {hasBranches && (
            <div className="branch-nav">
              <button className="branch-btn" disabled={msg.currentBranch === 0} onClick={() => onBranch(msg.id, -1)}>‹</button>
              <span className="branch-indicator">{msg.currentBranch + 1}/{msg.branches.length}</span>
              <button className="branch-btn" disabled={msg.currentBranch === msg.branches.length - 1} onClick={() => onBranch(msg.id, 1)}>›</button>
            </div>
          )}
          {mobile && (
            <button type="button" className="m-msg-more" title="Message actions" onClick={() => setSheetOpen(true)}>⋯</button>
          )}
          <div className="msg-actions">
            {/* G5: the newest reply can be retold as another branch. */}
            {!isUser && isLatest && onVary && !msg.isSummary && !msg.error && (
              <span className="msg-vary">
                {varyOpen && <span className="msg-vary-backdrop" onClick={() => setVaryOpen(false)} />}
                <button className={`msg-action-btn${varyOpen ? ' active' : ''}`} onClick={() => setVaryOpen(v => !v)} title="Vary this reply — keep the original as another branch">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none"><path d="M3 6H6.5C8.4 6 9.2 6.7 10.4 8.4L13.6 13.6C14.8 15.3 15.6 16 17.5 16H21" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M18 13L21 16L18 19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><path d="M3 16H6.5C8.4 16 9.2 15.3 10.4 13.6" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M18 3L21 6L18 9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><path d="M13.6 8.4C14.8 6.7 15.6 6 17.5 6H21" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
                </button>
                {varyOpen && (
                  <div className="msg-vary-menu" role="menu" onClick={e => e.stopPropagation()}>
                    <div className="msg-vary-head">VARY THIS REPLY</div>
                    {msgVaryActions().map(a => (
                      <button key={a.id} type="button" role="menuitem" className="msg-vary-item"
                        onClick={() => { setVaryOpen(false); onVary(msg.id, a.id); }}>
                        <span className="msg-vary-label">{a.label}</span>
                        <span className="msg-vary-hint">{a.hint}</span>
                      </button>
                    ))}
                  </div>
                )}
              </span>
            )}
            {/* G19: any message in the transcript can be the assist's source. */}
            {!msg.isSummary && <button className="msg-action-btn" onClick={() => onAssist?.(msg.id)} title="Assist this message — rewrite it as a diff">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none"><path d="M12 3L13.4 8.6L19 10L13.4 11.4L12 17L10.6 11.4L5 10L10.6 8.6L12 3Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/><path d="M18.5 15.5L19.2 18.3L22 19L19.2 19.7L18.5 22.5L17.8 19.7L15 19L17.8 18.3L18.5 15.5Z" fill="currentColor"/></svg>
            </button>}
            <button className="msg-action-btn" onClick={() => onPin?.(msg.id)} title={msg.pinned ? 'Unpin from context' : 'Pin to context'}>
              {msg.pinned ? '📌' : <svg width="11" height="11" viewBox="0 0 24 24" fill="none"><path d="M12 17V22M8 7L8 11L4 14V16H20V14L16 11L16 7L18 5H6L8 7Z" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>}
            </button>
            <button className="msg-action-btn" onClick={handleCopy} title="Copy">
              {copied ? '✓' : <svg width="11" height="11" viewBox="0 0 24 24" fill="none"><rect x="9" y="9" width="13" height="13" stroke="currentColor" strokeWidth="2"/><path d="M5 15H4C2.9 15 2 14.1 2 13V4C2 2.9 2.9 2 4 2H13C14.1 2 15 2.9 15 4V5" stroke="currentColor" strokeWidth="2"/></svg>}
            </button>
            {isUser ? (
              <button className="msg-action-btn" onClick={startEdit} title="Edit &amp; Resend">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none"><path d="M11 4H4C2.9 4 2 4.9 2 6V20C2 21.1 2.9 22 4 22H18C19.1 22 20 21.1 20 20V13" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M18.5 2.5C19.3 1.7 20.7 1.7 21.5 2.5C22.3 3.3 22.3 4.7 21.5 5.5L12 15L8 16L9 12L18.5 2.5Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
              </button>
            ) : (
              <>
                <button className="msg-action-btn" onClick={startEdit} title="Edit in place (rewrite a span, keep the rest)">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none"><path d="M11 4H4C2.9 4 2 4.9 2 6V20C2 21.1 2.9 22 4 22H18C19.1 22 20 21.1 20 20V13" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M18.5 2.5C19.3 1.7 20.7 1.7 21.5 2.5C22.3 3.3 22.3 4.7 21.5 5.5L12 15L8 16L9 12L18.5 2.5Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </button>
                <button className="msg-action-btn" onClick={() => onRegen?.(msg.id)} title="Regenerate">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none"><path d="M1 4V10H7" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M23 20V14H17" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M20.49 9A9 9 0 0 0 5.64 5.64L1 10M23 14L18.36 18.36A9 9 0 0 1 3.51 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
                </button>
                <button className="msg-action-btn" onClick={() => onRegenGuided?.(msg.id)} title="Regenerate with direction">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none"><path d="M12 20H9C7.3 20 6 18.7 6 17V7C6 5.3 7.3 4 9 4H15C16.7 4 18 5.3 18 7V9" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M15 16H22M22 16L19 13M22 16L19 19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </button>
              </>
            )}
            <button className="msg-action-btn danger" onClick={() => onDelete?.(msg.id)} title="Delete">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none"><path d="M3 6H21M8 6V4C8 2.9 8.9 2 10 2H14C15.1 2 16 2.9 16 4V6M19 6V20C19 21.1 18.1 22 17 22H7C5.9 22 5 21.1 5 20V6H19Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
            </button>
          </div>
        </div>
      </div>
      {mobile && sheetOpen && window.MobileSheet && (
        <window.MobileSheet title="Message" onClose={closeSheet}>
          {!msg.isSummary && <button type="button" className="m-sheet-item" onClick={() => sheetAction(() => onAssist?.(msg.id))}>Assist this message</button>}
          <button type="button" className="m-sheet-item" onClick={() => sheetAction(() => onPin?.(msg.id))}>{msg.pinned ? 'Unpin from context' : 'Pin to context'}</button>
          <button type="button" className="m-sheet-item" onClick={() => sheetAction(handleCopy)}>Copy</button>
          <button type="button" className="m-sheet-item" onClick={() => sheetAction(startEdit)}>{isUser ? 'Edit and resend' : 'Edit in place'}</button>
          {!isUser && <button type="button" className="m-sheet-item" onClick={() => sheetAction(() => onRegen?.(msg.id))}>Regenerate</button>}
          {!isUser && <button type="button" className="m-sheet-item" onClick={() => sheetAction(() => onRegenGuided?.(msg.id))}>Regenerate with direction</button>}
          {!isUser && isLatest && onVary && !msg.isSummary && !msg.error && msgVaryActions().map(a => (
            <button key={a.id} type="button" className="m-sheet-item" onClick={() => sheetAction(() => onVary(msg.id, a.id))}>{a.label}</button>
          ))}
          <button type="button" className="m-sheet-item danger" onClick={() => sheetAction(() => onDelete?.(msg.id))}>Delete</button>
        </window.MobileSheet>
      )}
    </div>
  );
}

function VariationsPanel({ messages, char, settings, onClose, onUse, addToast }) {
  const [count, setCount] = useState(3);
  const [items, setItems] = useState([]);
  const [running, setRunning] = useState(false);

  const generate = async () => {
    if (running) return;
    const apiMsgs = messages
      .filter((m, i) => !(m.role === 'assistant' && i === messages.length - 1))
      .map(m => ({ role: m.role, content: typeof m.content === 'string' ? m.content : m.content?.find?.(c => c.type === 'text')?.text || '' }))
      .filter(m => m.content);
    if (!apiMsgs.length || apiMsgs[apiMsgs.length - 1].role !== 'user') {
      addToast('Send a message first', 'warning'); return;
    }
    setRunning(true);
    setItems(Array.from({ length: count }, (_, i) => ({ id: i, status: 'loading', text: '' })));
    await Promise.all(Array.from({ length: count }, async (_, i) => {
      try {
        const text = await callAI(apiMsgs, char, settings || S.settings());
        setItems(prev => prev.map(x => x.id === i ? { id: i, status: 'done', text } : x));
      } catch (e) {
        setItems(prev => prev.map(x => x.id === i ? { id: i, status: 'error', text: e.message } : x));
      }
    }));
    setRunning(false);
  };

  return (
    <div className="var-panel">
      <div className="var-header">
        <span className="var-title">VARIATIONS</span>
        <button className="btn-icon" onClick={onClose} style={{ width: 24, height: 24, fontSize: 18 }}>×</button>
      </div>
      <div className="var-controls">
        <span style={{ fontSize: 10, color: 'var(--text3)' }}>COUNT</span>
        <select value={count} onChange={e => setCount(Number(e.target.value))} style={{ padding: '2px 6px', fontSize: 11, width: 52 }}>
          {[2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}
        </select>
        <button className="btn-primary btn-sm" onClick={generate} disabled={running}>
          {running ? 'RUNNING...' : 'GENERATE'}
        </button>
      </div>
      <div className="var-list">
        {items.length === 0 && (
          <p style={{ fontSize: 11, color: 'var(--text3)', padding: '16px 8px', lineHeight: 1.7, textAlign: 'center' }}>
            Generate multiple response variations and pick your favorite.
          </p>
        )}
        {items.map(item => (
          <div key={item.id} className="var-card">
            <div className="var-num">VARIATION {item.id + 1}</div>
            {item.status === 'loading'
              ? <div className="typing" style={{ padding: '8px 0' }}><div className="typing-dot"/><div className="typing-dot"/><div className="typing-dot"/></div>
              : <>
                  <div className="var-text" style={item.status === 'error' ? { color: 'var(--danger)' } : {}}>{item.text}</div>
                  {item.status === 'done' && (
                    <div className="var-actions">
                      <button className="btn-primary btn-sm" onClick={() => onUse(item.text)}>USE THIS</button>
                      <button className="btn-secondary btn-sm" onClick={() => navigator.clipboard.writeText(item.text)}>COPY</button>
                    </div>
                  )}
                </>
            }
          </div>
        ))}
      </div>
    </div>
  );
}

function WelcomeScreen({ chars, onNewChar, onImport, onSelectChar }) {
  // F42: chat bodies are not resident at boot, so the welcome screen reads the
  // same small F36 summary map the sidebar uses instead of every history.
  const meta = S.chatMeta();
  const countFor = id => meta[id]?.count || 0;
  const totalMsgs = chars.reduce((s, c) => s + countFor(c.id), 0);

  // Recent convos: chars with messages, sorted by updatedAt
  const recent = [...chars]
    .filter(c => countFor(c.id) > 0)
    .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))
    .slice(0, 4);

  return (
    <div className="welcome" style={{ alignItems: 'flex-start', overflowY: 'auto', padding: '48px 24px' }}>
      <div className="welcome-inner" style={{ margin: '0 auto', maxWidth: 640, width: '100%', textAlign: 'left', padding: 0 }}>
        {/* Hero */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 8 }}>
          <svg className="welcome-logo" width="40" height="40" viewBox="0 0 24 24" fill="none" style={{ marginBottom: 0, flexShrink: 0 }}>
            <path d="M12 2L2 7L12 12L22 7L12 2Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
            <path d="M2 17L12 22L22 17" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
            <path d="M2 12L12 17L22 12" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
          </svg>
          <div>
            <h2 className="welcome-title" style={{ marginBottom: 2, fontSize: 22 }}>Inkling<span style={{ color: 'var(--accent)' }}>.</span></h2>
            <p className="welcome-sub" style={{ marginBottom: 0, lineHeight: 1.6 }}>Unrestricted AI roleplay. Your characters, your rules.</p>
          </div>
        </div>
        <div className="welcome-meta">
          {chars.length} CHARACTER{chars.length !== 1 ? 'S' : ''} · {chars.filter(c => c.favorite).length} FAV · {totalMsgs.toLocaleString()} MESSAGES
        </div>
        <div className="welcome-actions" style={{ justifyContent: 'flex-start', marginBottom: 32 }}>
          <button className="btn-primary" onClick={onNewChar}>CREATE CHARACTER</button>
          <button className="btn-secondary" onClick={onImport}>IMPORT PNG / JSON</button>
        </div>

        {chars.length === 0 && (
          <div className="welcome-empty">
            <div className="welcome-empty-title">No characters yet.</div>
            <div>Create one from scratch or drop in a TavernAI / SillyTavern PNG card.</div>
          </div>
        )}

        {recent.length > 0 && (
          <div>
            <div className="welcome-eyebrow">CONTINUE WHERE YOU LEFT OFF</div>
            <div className="welcome-recent">
              {recent.map(c => {
                const m = meta[c.id] || {};
                const preview = String(m.preview || '').replace(/\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 72);
                const lastAuthor = m.lastRole === 'user' ? 'You' : c.name;
                const when = c.updatedAt ? formatDate(c.updatedAt) : '';
                return (
                  <div key={c.id} className="welcome-recent-row" onClick={() => onSelectChar(c.id)}>
                    <CharAvatar char={c} size={38} />
                    <div className="welcome-recent-main">
                      <div className="welcome-recent-top">
                        <span className="welcome-recent-name">{c.name}</span>
                        <span className="welcome-recent-when">{when}</span>
                        <span className="welcome-recent-count">{countFor(c.id)} msgs</span>
                      </div>
                      <div className="welcome-recent-preview">
                        <span className="welcome-recent-author">{lastAuthor}:</span>{preview || '—'}
                      </div>
                    </div>
                    <div className="welcome-recent-arrow">›</div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {chars.length > 0 && (
          <div style={{ marginTop: 28 }}>
            <div className="welcome-eyebrow">ALL CHARACTERS</div>
            <div className="welcome-grid">
              {chars.map(c => {
                const count = countFor(c.id);
                return (
                  <div key={c.id} className="welcome-tile" onClick={() => onSelectChar(c.id)}>
                    {c.favorite && <span className="welcome-tile-star">★</span>}
                    <CharAvatar char={c} size={56} />
                    <div className="welcome-tile-text">
                      <div className="welcome-tile-name">{c.name}</div>
                      <div className="welcome-tile-meta">
                        {count > 0 ? `${count} MSG${count !== 1 ? 'S' : ''}` : (c.tags?.[0] || 'NEW').toUpperCase().slice(0, 14)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ChatView({ onMobileBack } = {}) {
  const ctx = useContext(AppCtx);
  const char = ctx.currentChar;
  // A chat can carry its own persona; otherwise the global one applies.
  const chatPersonaId = S.chatPersonaId(char?.id);
  const activePersona = (ctx.personas || []).find(p => p.id === chatPersonaId) || ctx.activePersona;
  const settings = { ...ctx.settings, activePersona };

  const [messages, setMessages] = useState([]);
  const [streamingId, setStreamingId] = useState(null);
  const [generating, setGenerating] = useState(false);
  const abortRef = useRef(null);
  // Fresh AbortController per generation; pass as callAI opts
  // msgId: the streaming message to attach web-search activity/sources to
  const startAbortable = msgId => {
    abortRef.current = new AbortController();
    return {
      signal: abortRef.current.signal,
      onSearch: msgId ? ev => setMessages(prev => prev.map(m => m.id === msgId
        ? { ...m, search: ev.active || ev.sources.length || ev.queries.length || ev.error ? ev : m.search }
        : m)) : undefined,
    };
  };
  const stopGeneration = () => abortRef.current?.abort();

  // ── Group chat support — char.isGroup with memberIds ──────────
  const members = char?.isGroup
    ? (char.memberIds || []).map(id => ctx.chars.find(c => c.id === id)).filter(Boolean)
    : null;
  const memberName = id => members?.find(m => m.id === id)?.name || char?.name || '?';

  // Mentioned member answers; otherwise round-robin after the last speaker.
  const pickSpeaker = (userText, baseMsgs) => nextGroupSpeaker(members, baseMsgs, { mentionText: userText });

  // B15: group options live on the group record, so they sync with it.
  const patchGroup = patch => {
    ctx.setChars(prev => {
      const next = prev.map(c => c.id === char.id ? { ...c, ...patch, updatedAt: new Date().toISOString() } : c);
      S.saveChars(next);
      return next;
    });
    ctx.setCurrentChar(prev => ({ ...prev, ...patch }));
  };

  // Group history: other characters' lines carry a name prefix so the model
  // can tell the speakers apart
  const groupApiMsgs = baseMsgs => baseMsgs
    .filter(m => m.role === 'user' || m.role === 'assistant')
    .map(m => {
      let t = typeof m.content === 'string' ? m.content : m.content?.find?.(c => c.type === 'text')?.text || '';
      if (m.narrator) t = `[NARRATOR: ${t}]`;
      if (m.role === 'assistant') return { role: 'assistant', content: `${memberName(m.charId)}: ${t}` };
      return { role: 'user', content: t };
    })
    .filter(m => m.content);

  const groupSystem = (speaker, baseMsgs) =>
    // The facts ledger belongs to the group chat, not to the member speaking.
    buildSystemPrompt(speaker, aiSettings(), baseMsgs, S.facts(char.id)) +
    `\n\n[GROUP SCENE]\nThis is a group roleplay with several characters. Also present:\n` +
    members.filter(m => m.id !== speaker.id)
      .map(m => `- ${m.name}: ${(m.personality || m.description || '').replace(/\s+/g, ' ').slice(0, 140)}`)
      .join('\n') +
    `\nIn the conversation, other characters' lines are prefixed with their name. Write the next reply ONLY as ${speaker.name}. Never speak, act, or decide for the other characters or for the user. Do NOT prefix your reply with your name.`;

  // Generate a reply as one member; intoMsgId regenerates an existing message
  const generateAs = async (speaker, baseMsgs, intoMsgId = null) => {
    const streamMsgId = intoMsgId || genId();
    if (!intoMsgId) {
      setMessages([...baseMsgs, { id: streamMsgId, role: 'assistant', charId: speaker.id, content: '', timestamp: new Date().toISOString() }]);
    }
    setStreamingId(streamMsgId);
    setGenerating(true);
    let text = '';
    try {
      text = await callAI(groupApiMsgs(baseMsgs), speaker, aiSettings(), (partial, done, usage) => {
        setMessages(prev => prev.map(m => m.id === streamMsgId ? { ...m, content: partial, charId: speaker.id, usage: usage || m.usage } : m));
        if (done) {
          setStreamingId(null);
          setMessages(prev => {
            const f = partial
              ? prev.map(m => m.id === streamMsgId ? { ...m, content: partial, charId: speaker.id } : m)
              : (intoMsgId ? prev : prev.filter(m => m.id !== streamMsgId)); // regen keeps the bubble for restore
            saveAndSync(f); return f;
          });
        }
      }, { ...startAbortable(streamMsgId), system: groupSystem(speaker, baseMsgs), search: true, roleplay: true });
    } catch (e) {
      ctx.addToast(`Error: ${e.message}`, 'error');
      setStreamingId(null);
      setMessages(prev => {
        const f = prev.map(m => m.id === streamMsgId ? { ...m, content: '', error: e.message } : m);
        saveAndSync(f); return f;
      });
      return { id: streamMsgId, text: '' };
    } finally {
      setGenerating(false);
    }
    // B15: the caller chains this reply into the next member's turn.
    return { id: streamMsgId, text: text || '' };
  };

  // B15 director: a cheap utility model picks the next speaker from the last
  // few lines. Any unparseable answer (or a failed call) falls back to rotation,
  // so enabling it can never stall a turn.
  const directorPick = async (baseMsgs, { mentionText = '' } = {}) => {
    if (!members?.length) return null;
    const lastId = [...baseMsgs].reverse().find(m => m.role === 'assistant' && m.charId)?.charId;
    const lastSpeaker = members.find(m => m.id === lastId);
    const excludeId = members.length > 1 ? lastSpeaker?.id : undefined;
    const transcript = groupApiMsgs(baseMsgs).slice(-10)
      .map(m => `${m.role === 'user' ? 'User' : 'Scene'}: ${m.content}`).join('\n');
    const sys = `You direct a group roleplay. Members: ${members.map(m => m.name).join(', ')}.`
      + (lastSpeaker && members.length > 1 ? ` ${lastSpeaker.name} just spoke; choose someone else.` : '')
      + ' Pick the member whose reply would make the scene most interesting next.'
      + ' Reply with ONLY their exact name, nothing else.';
    const prompt = `${transcript || '(no lines yet)'}\n\n${mentionText ? `The user is addressing ${mentionText}. ` : ''}Who speaks next? Reply with one name.`;
    const fake = { name: 'Director', description: '', personality: '', scenario: '', firstMessage: '', exampleDialogues: '', systemPrompt: '' };
    try {
      const out = await callAI([{ role: 'user', content: prompt }], fake, utilitySettings(aiSettings()), null, { system: sys, throwOnError: true });
      const picked = parseDirectorChoice(out, members, { excludeId });
      if (picked) return picked;
    } catch (e) {
      console.warn('Director pick failed, rotating instead:', e);
    }
    return nextGroupSpeaker(members, baseMsgs, { mentionText });
  };

  // B15: one user turn can produce 1–3 replies, each seeing the previous one.
  const runGroupTurn = async (baseMsgs, { count = 1, mentionText = '' } = {}) => {
    let convo = baseMsgs;
    for (let i = 0; i < count; i++) {
      if (!members?.length) return;
      const speaker = char.director
        ? await directorPick(convo, { mentionText: i === 0 ? mentionText : '' })
        : nextGroupSpeaker(members, convo, { mentionText: i === 0 ? mentionText : '' });
      if (!speaker) return;
      const res = await generateAs(speaker, convo);
      if (!res || !res.text) return;
      convo = [...convo, { id: res.id, role: 'assistant', charId: speaker.id, content: res.text, timestamp: new Date().toISOString() }];
    }
  };
  const [inputVal, setInputVal] = useState('');
  const [pendingImages, setPendingImages] = useState([]);
  // Images waiting for the crop dialog, one at a time.
  const [cropJobs, setCropJobs] = useState([]);
  const [showVarPanel, setShowVarPanel] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  // The header's backdrop-filter traps position:fixed, so the menu backdrop
  // only covers the header. A document listener closes the menu from anywhere.
  useEffect(() => {
    if (!showHeaderMenu) return;
    const onDown = e => {
      if (e.target.closest?.('.hdr-menu') || e.target.closest?.('[title="More actions"]')) return;
      setShowHeaderMenu(false);
    };
    const onKey = e => { if (e.key === 'Escape') setShowHeaderMenu(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [showHeaderMenu]);
  const [searchQ, setSearchQ] = useState('');
  const [searchIdx, setSearchIdx] = useState(0);
  const [present, setPresent] = useState(false);
  // C19: present mode owns the keyboard while it is open; Space/→ advance the
  // latest textbox (registered by Textbox itself), ← goes back a page, Esc exits.
  useEffect(() => {
    if (!present) return;
    document.body.classList.add('present-mode');
    const onKey = e => {
      if (e.key === 'Escape') { setPresent(false); return; }
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return;
      if (e.key === ' ' || e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); window.__hmmPresentAdvance?.(); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); window.__hmmPresentBack?.(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { document.body.classList.remove('present-mode'); window.removeEventListener('keydown', onKey); };
  }, [present]);
  const [regenModal, setRegenModal] = useState({ open: false });
  const [tempPreset, setTempPreset] = useState('balanced');
  const [replyLen, setReplyLen] = useState('auto');
  const [avatarLightbox, setAvatarLightbox] = useState(false);
  const [lightboxSrc, setLightboxSrc] = useState(null);
  useEffect(() => { window.__hmmLightbox = src => setLightboxSrc(src); return () => { delete window.__hmmLightbox; }; }, []);

  const [showPersonaSwitcher, setShowPersonaSwitcher] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false); // phone composer tray
  const [aiAssisting, setAiAssisting] = useState(null); // 'write'|'enhance'|'continue'|'impersonate'
  // G18: the assist is a docked sidebar now — always openable, streaming, and
  // showing its suggestion as a real diff against the draft.
  const [assistOpen, setAssistOpen] = useState(false);
  const [assistMode, setAssistMode] = useState('write');
  const [assistLive, setAssistLive] = useState(null); // {text, base} while streaming
  const [assistReview, setAssistReview] = useState(null); // {mode,direction,length,original,variants,index}
  const [assistError, setAssistError] = useState(null); // G9: the classified failure + the request to replay
  const [assistDir, setAssistDir] = useState('');
  const [assistLen, setAssistLen] = useState('medium');
  const [assistTone, setAssistTone] = useState('');
  // G8: length/direction are remembered per chat, so reopening a conversation
  // picks up where the last run left off instead of resetting to MED.
  const assistPrefsLoaded = useRef(null);
  useEffect(() => {
    const prefs = S.assistPrefs(char.id);
    assistPrefsLoaded.current = null;
    setAssistLen(prefs.length);
    setAssistDir(prefs.direction);
    setAssistTone(prefs.tone);
  }, [char.id]);
  useEffect(() => {
    // The first pass after a load only adopts the stored values; writing it back
    // here would overwrite them with the defaults the state still holds.
    if (assistPrefsLoaded.current !== char.id) { assistPrefsLoaded.current = char.id; return; }
    S.saveAssistPrefs(char.id, assistPrefsPatch(S.assistPrefs(char.id), { length: assistLen, direction: assistDir, tone: assistTone }));
  }, [char.id, assistLen, assistDir, assistTone]);
  // G19: which message the assist is working on, if not the composer, plus the
  // little button that appears when text is selected inside the transcript.
  const [msgTarget, setMsgTarget] = useState(null);
  const [selBar, setSelBar] = useState(null);
  // F3: a beat preview for the draft, F7: the scene map, F5: card-from-chat,
  // F2: the voice drift check. All four are chat-side and throwaway, so they
  // live here rather than in a global modal.
  const [showBeats, setShowBeats] = useState(false);
  const [sceneMapOpen, setSceneMapOpen] = useState(false);
  // G16: chapters and the story-so-far recap.
  const [chaptersOpen, setChaptersOpen] = useState(false);
  const [story, setStory] = useState(null); // {busy,error,text,scope}
  const [currentChapter, setCurrentChapter] = useState(0);
  // G17: the per-chat facts ledger.
  const [factsOpen, setFactsOpen] = useState(false);
  const [facts, setFacts] = useState(() => (char?.id ? S.facts(char.id) : []));
  const [factDraft, setFactDraft] = useState('');
  const [editingFact, setEditingFact] = useState(null); // {id, text}
  const [distill, setDistill] = useState(null); // {busy,error,fields}
  const [voiceCheck, setVoiceCheck] = useState(null); // {busy,error,findings}
  const personas = ctx.personas;
  // `activePersona` above already resolves to this chat's persona.

  const msgsEndRef = useRef(null);
  // G11: which slice of the transcript is mounted. `null` follows the tail.
  const [winFrom, setWinFrom] = useState(null);
  const winAnchor = useRef(null);
  const inputRef = useRef(null);
  const fileRef = useRef(null);
  const cameraRef = useRef(null);
  const regenInstrRef = useRef(null);
  const assistAbort = useRef(null);
  const assistBase = useRef('');
  const assistRaf = useRef(0);
  const assistPending = useRef(null);
  // Tracks whether the user dragged the textarea's own resize handle, so
  // typing afterward doesn't fight their chosen height.
  const manualResized = useRef(false);
  const lastAutoHeight = useRef('');
  const pendingAutoGrow = useRef(false);
  const COMPOSER_MAX = 320;

  // One place that grows and shrinks the composer. Height is reset to auto
  // first: scrollHeight never reports less than the current height, so a box
  // measured without that reset can only ever get taller. Every programmatic
  // resize goes through here and records its result, otherwise the next
  // keystroke mistakes the change for a manual drag and stops auto-sizing.
  const fitComposer = (ta = inputRef.current, max = COMPOSER_MAX) => {
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, max) + 'px';
    lastAutoHeight.current = ta.style.height;
  };

  const getTempVal = () => tempPreset === 'precise' ? 0.3 : tempPreset === 'creative' ? 1.0 : 0.7;
  const REPLY_HINTS = {
    auto: null,
    short: 'Keep your response short — 1-2 sentences.',
    medium: 'Keep your response to a moderate length — 2-4 sentences.',
    long: 'Write a long, detailed response — a full rich paragraph or more with vivid sensory detail.',
  };
  const aiSettings = () => ({ ...settings, temperature: getTempVal(), replyLengthHint: REPLY_HINTS[replyLen] });

  // Build the opening message, wiring alternate greetings into the branch system for swiping
  const buildGreeting = () => {
    const greetings = [char.firstMessage, ...(char.alternateGreetings || [])]
      .filter(g => g && g.trim())
      .map(g => substituteMacros(g, char, settings));
    if (!greetings.length) return null;
    const msg = { id: genId(), role: 'assistant', content: greetings[0], timestamp: new Date().toISOString() };
    if (greetings.length > 1) { msg.branches = greetings; msg.currentBranch = 0; }
    return msg;
  };

  // Load messages when char changes
  useEffect(() => {
    if (!char) return;
    const saved = S.chat(char.id);
    if (saved.length === 0 && (char.firstMessage || char.alternateGreetings?.length)) {
      const g = buildGreeting();
      const first = g ? [g] : [];
      setMessages(first);
      S.saveChat(char.id, first);
    } else {
      setMessages(saved);
    }
    setInputVal(S.draft(char.id));
    manualResized.current = false;
    lastAutoHeight.current = '';
    pendingAutoGrow.current = true;
    if (inputRef.current) inputRef.current.style.height = 'auto';
    setShowSearch(false);
    setSearchQ('');
    setWinFrom(null);
    winAnchor.current = null;
    setShowVarPanel(false);
    setAssistReview(null);
    setAssistLive(null);
    setAssistOpen(false);
    setMsgTarget(null);
    setSelBar(null);
    // Facts are per chat: switching characters must never carry them across.
    setFacts(char?.id ? S.facts(char.id) : []);
    setFactDraft('');
    setEditingFact(null);
    setFactsOpen(false);
  }, [char?.id]);

  // Grow the composer to fit a restored draft once it actually lands in the
  // DOM (a char switch sets inputVal, but that commits one render after this
  // effect runs, so the resize has to happen on the follow-up render instead).
  useEffect(() => {
    if (!pendingAutoGrow.current) return;
    pendingAutoGrow.current = false;
    fitComposer();
  }, [inputVal]);

  // Auto-scroll
  useEffect(() => {
    if (settings.autoScroll && msgsEndRef.current) {
      msgsEndRef.current.scrollTop = msgsEndRef.current.scrollHeight;
    }
  }, [messages, streamingId]);

  // G16: which chapter is on screen. Read from the divider elements so a
  // message added above, a resize or a filtered search all stay honest.
  useEffect(() => {
    const el = msgsEndRef.current;
    if (!el) return undefined;
    let raf = 0;
    const read = () => {
      raf = 0;
      const top = el.getBoundingClientRect().top + 10;
      let idx = 0;
      el.querySelectorAll('[data-chapter-start]').forEach(node => {
        if (node.getBoundingClientRect().top <= top) idx = Number(node.dataset.chapterStart) || 0;
      });
      setCurrentChapter(prev => (prev === idx ? prev : idx));
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(read); };
    el.addEventListener('scroll', onScroll, { passive: true });
    read();
    return () => { el.removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf); };
  }, [messages.length, searchQ]);

  // Ctrl+F search shortcut
  useEffect(() => {
    const fn = e => {
      if (e.ctrlKey && e.key === 'f' && ctx.currentChar) { e.preventDefault(); setShowSearch(s => !s); }
      // G18: the assist sidebar is always one key away.
      if (e.ctrlKey && e.key === '.' && ctx.currentChar) { e.preventDefault(); setAssistOpen(s => !s); }
    };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [ctx.currentChar]);

  // G19: selecting text inside a message offers that text to the assist. Only a
  // selection that lives inside one message counts — a drag across two replies
  // has no single source to rewrite.
  useEffect(() => {
    const onUp = () => setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) { setSelBar(null); return; }
      const range = sel.getRangeAt(0);
      const node = range.commonAncestorContainer;
      const el = node.nodeType === 1 ? node : node.parentElement;
      const host = el?.closest?.('[data-msg-id]');
      const text = sel.toString().trim();
      if (!host || text.length < 2) { setSelBar(null); return; }
      const rect = range.getBoundingClientRect();
      if (!rect.width && !rect.height) { setSelBar(null); return; }
      setSelBar({ x: rect.left + rect.width / 2, y: rect.top, text, msgId: host.dataset.msgId });
    }, 0);
    document.addEventListener('mouseup', onUp);
    document.addEventListener('touchend', onUp);
    return () => { document.removeEventListener('mouseup', onUp); document.removeEventListener('touchend', onUp); };
  }, []);

  const draftSaveTimer = useRef(null);
  const updateInput = v => {
    // G1: a review only applies to the draft it was generated from — editing
    // the composer meanwhile means the user moved on, so drop the offer. A
    // review of a message is not about the draft at all and stays put.
    if (assistReview && !assistReview.target && v !== assistReview.original) setAssistReview(null);
    setInputVal(v);
    if (!char) return;
    clearTimeout(draftSaveTimer.current);
    if (!v) { S.saveDraft(char.id, v); return; } // clearing — persist right away
    draftSaveTimer.current = setTimeout(() => S.saveDraft(char.id, v), 400);
  };

  const handleInputChange = e => {
    updateInput(e.target.value);
    const ta = e.target;
    if (!manualResized.current && ta.style.height && ta.style.height !== lastAutoHeight.current) {
      manualResized.current = true; // height changed since we last set it — a manual drag-resize
    }
    if (!manualResized.current) fitComposer(ta);
  };

  // ── Composer formatting ───────────────────────────────────────────
  // All three helpers rewrite the textarea and restore a sensible selection so
  // you can keep typing (or hit the button again to toggle back off).
  const applyToInput = (nextVal, selStart, selEnd) => {
    setInputVal(nextVal);
    requestAnimationFrame(() => {
      const ta = inputRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(selStart, selEnd);
      fitComposer(ta, 160);
    });
  };

  // Inline marks: **bold**, *italic*, __underline__, ~~strike~~, `code`
  const fmtWrap = (mark, placeholder) => {
    const ta = inputRef.current;
    if (!ta) return;
    const val = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
    const sel = val.slice(s, e);
    // Already wrapped → unwrap
    if (sel && val.slice(s - mark.length, s) === mark && val.slice(e, e + mark.length) === mark) {
      const next = val.slice(0, s - mark.length) + sel + val.slice(e + mark.length);
      return applyToInput(next, s - mark.length, e - mark.length);
    }
    const body = sel || placeholder;
    const next = val.slice(0, s) + mark + body + mark + val.slice(e);
    applyToInput(next, s + mark.length, s + mark.length + body.length);
  };

  // Line prefixes: headings, quotes, bullets, numbers. mk(i) builds each line's
  // prefix so ordered lists can count.
  const fmtPrefix = mk => {
    const ta = inputRef.current;
    if (!ta) return;
    const val = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
    const ls = val.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
    let le = val.indexOf('\n', e);
    if (le === -1) le = val.length;
    const rows = val.slice(ls, le).split('\n');
    const on = rows.every((r, i) => r.startsWith(mk(i)));
    const next = rows.map((r, i) => (on ? r.slice(mk(i).length) : mk(i) + r)).join('\n');
    const out = val.slice(0, ls) + next + val.slice(le);
    applyToInput(out, ls, ls + next.length);
  };

  // Block alignment: wraps the touched lines in a ":::center … :::" fence
  const fmtAlign = mode => {
    const ta = inputRef.current;
    if (!ta) return;
    const val = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
    const ls = val.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
    let le = val.indexOf('\n', e);
    if (le === -1) le = val.length;
    const body = val.slice(ls, le) || 'text';
    const open = `:::${mode}\n`;
    const lead = ls > 0 ? '\n' : '';
    const out = val.slice(0, ls) + lead + open + body + '\n:::\n' + val.slice(le);
    const bodyAt = ls + lead.length + open.length;
    applyToInput(out, bodyAt, bodyAt + body.length);
  };

  // A8: the latest reply's provider-reported usage is the real context size;
  // only fall back to the character estimate when nothing has reported yet.
  const usageInfo = contextTokensFromMessages(messages);
  const totalTokens = usageInfo.tokens;
  const contextLength = modelContextLength(settings);
  const tokenPct = Math.min(100, (totalTokens / contextLength) * 100);

  const saveAndSync = (msgs) => {
    S.saveChat(char.id, msgs);
    ctx.setChars(prev => {
      const next = prev.map(c => c.id === char.id ? { ...c, updatedAt: new Date().toISOString() } : c);
      S.saveChars(next);
      return next;
    });
  };

  const sendMessage = async (override) => {
    const fromComposer = typeof override !== 'string';
    const body = fromComposer ? inputVal : override;
    if (!body.trim() || !char || generating) return;
    const text = body.trim();
    // A string override (e.g. a clicked textbox choice) is not the composer's
    // draft — clearing it here would destroy whatever the user was mid-typing.
    if (fromComposer) {
      updateInput('');
      setAssistReview(null);
      // A sent message starts compact again, even after a manual drag.
      manualResized.current = false;
      requestAnimationFrame(() => fitComposer());
    }

    if (char.isGroup) {
      if (!members?.length) { ctx.addToast('Group has no members — edit the group first', 'warning'); return; }
      setPendingImages([]); // group scenes are text-only for now
      const userMsg = { id: genId(), role: 'user', content: text, timestamp: new Date().toISOString() };
      await runGroupTurn([...messages, userMsg], { count: normalizeGroupReplies(char.groupReplies), mentionText: text });
      return;
    }

    let userContent = text;
    if (pendingImages.length) {
      userContent = [
        ...pendingImages.map(img => ({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.base64 } })),
        { type: 'text', text }
      ];
      setPendingImages([]);
    }

    const userMsg = { id: genId(), role: 'user', content: userContent, timestamp: new Date().toISOString() };
    const withUser = [...messages, userMsg];
    const streamMsgId = genId();
    const streamMsg = { id: streamMsgId, role: 'assistant', content: '', timestamp: new Date().toISOString() };
    setMessages([...withUser, streamMsg]);
    setStreamingId(streamMsgId);
    setGenerating(true);

    try {
      await callAI(withUser, char, aiSettings(), (partial, done, usage) => {
        setMessages(prev => prev.map(m => m.id === streamMsgId ? { ...m, content: partial, usage: usage || m.usage } : m));
        if (done) {
          setStreamingId(null);
          // Stopped before any text arrived → drop the empty bubble
          setMessages(prev => {
            const f = partial
              ? prev.map(m => m.id === streamMsgId ? { ...m, content: partial } : m)
              : prev.filter(m => m.id !== streamMsgId);
            saveAndSync(f); return f;
          });
        }
      }, startAbortable(streamMsgId));
    } catch (e) {
      ctx.addToast(`Error: ${e.message}`, 'error');
      setStreamingId(null);
      // Keep the bubble and put the reason in it: a toast disappears, and the
      // retry needs something to attach to.
      setMessages(prev => {
        const f = prev.map(m => m.id === streamMsgId ? { ...m, content: '', error: e.message } : m);
        saveAndSync(f); return f;
      });
    } finally {
      setGenerating(false);
    }
  };

  // A chosen textbox option is just a user message - reuse the normal send
  // path so branching, history and token accounting all behave identically.
  const sendChoice = text => {
    if (generating) return;
    sendMessage(text);
  };

  // Textbox size is a display preference like font size, so it is global
  // rather than per character, and persists through the normal settings path.
  const resizeTextbox = useCallback((cols, rows) => {
    ctx.saveSettings({ ...ctx.settings, textboxCols: cols, textboxRows: rows });
  }, [ctx]);

  const regenerate = async (instruction = null) => {
    if (generating) return;
    let lastIdx = -1;
    for (let i = messages.length - 1; i >= 0; i--) { if (messages[i].role === 'assistant') { lastIdx = i; break; } }
    if (lastIdx === -1) return;

    if (char.isGroup) {
      const gLast = messages[lastIdx];
      const speaker = members.find(m => m.id === gLast.charId) || pickSpeaker('', messages.slice(0, lastIdx));
      if (!speaker) return;
      let base = messages.slice(0, lastIdx);
      if (instruction && base.length && base[base.length - 1].role === 'user') {
        base = [...base.slice(0, -1), { ...base[base.length - 1], content: `${base[base.length - 1].content}\n\n[Direction: ${instruction}]` }];
      }
      setMessages(prev => prev.map(m => m.id === gLast.id ? { ...m, content: '', search: undefined } : m));
      await generateAs(speaker, base, gLast.id);
      // Stopped before any text arrived → put the original reply back
      setMessages(prev => {
        if (!prev.some(m => m.id === gLast.id && !(m.content || '').trim())) return prev;
        const f = prev.map(m => m.id === gLast.id ? { ...m, content: gLast.content } : m);
        saveAndSync(f); return f;
      });
      return;
    }

    const last = messages[lastIdx];
    const apiMsgs = messages.slice(0, lastIdx).map(m => ({
      role: m.role,
      content: Array.isArray(m.content) ? m.content.find(c => c.type === 'text')?.text || '' : m.content
    }));
    if (instruction && apiMsgs.length > 0 && apiMsgs[apiMsgs.length - 1].role === 'user') {
      apiMsgs[apiMsgs.length - 1] = { ...apiMsgs[apiMsgs.length - 1], content: `${apiMsgs[apiMsgs.length - 1].content}\n\n[Direction: ${instruction}]` };
    }

    setGenerating(true);
    setStreamingId(last.id);
    setMessages(prev => prev.map(m => m.id === last.id ? { ...m, content: '', search: undefined, error: undefined } : m));

    try {
      await callAI(apiMsgs, char, aiSettings(), (partial, done, usage) => {
        setMessages(prev => prev.map(m => m.id === last.id ? { ...m, content: partial, usage: usage || m.usage } : m));
        if (done) {
          setStreamingId(null);
          setMessages(prev => {
            const f = prev.map(m => {
              if (m.id !== last.id) return m;
              // Stopped before any text arrived → restore the original reply
              if (!partial) return { ...m, content: last.content };
              const branches = [...(m.branches || [last.content]), partial];
              return { ...m, content: partial, branches, currentBranch: branches.length - 1 };
            });
            saveAndSync(f);
            return f;
          });
        }
      }, startAbortable(last.id));
    } catch (e) {
      ctx.addToast(`Error: ${e.message}`, 'error');
      setStreamingId(null);
      setMessages(prev => {
        const f = prev.map(m => m.id === last.id ? { ...m, content: last.content, error: e.message } : m);
        saveAndSync(f); return f;
      });
    }
    finally { setGenerating(false); }
  };

  const editAndResend = async (msgId, newText) => {
    if (generating) return;
    const idx = messages.findIndex(m => m.id === msgId);
    if (idx === -1) return;
    const edited = { ...messages[idx], content: newText, edited: true };
    const trimmed = [...messages.slice(0, idx), edited];
    if (char.isGroup) {
      if (!members?.length) { ctx.addToast('Group has no members — edit the group first', 'warning'); return; }
      setMessages(trimmed);
      await runGroupTurn(trimmed, { count: normalizeGroupReplies(char.groupReplies), mentionText: newText });
      return;
    }
    const streamMsgId = genId();
    const streamMsg = { id: streamMsgId, role: 'assistant', content: '', timestamp: new Date().toISOString() };
    setMessages([...trimmed, streamMsg]);
    setStreamingId(streamMsgId);
    setGenerating(true);

    const apiMsgs = trimmed.map(m => ({
      role: m.role,
      content: Array.isArray(m.content) ? m.content.find(c => c.type === 'text')?.text || '' : m.content
    }));

    try {
      await callAI(apiMsgs, char, aiSettings(), (partial, done, usage) => {
        setMessages(prev => prev.map(m => m.id === streamMsgId ? { ...m, content: partial, usage: usage || m.usage } : m));
        if (done) {
          setStreamingId(null);
          setMessages(prev => {
            const f = partial
              ? prev.map(m => m.id === streamMsgId ? { ...m, content: partial } : m)
              : prev.filter(m => m.id !== streamMsgId);
            saveAndSync(f); return f;
          });
        }
      }, startAbortable(streamMsgId));
    } catch (e) {
      ctx.addToast(`Error: ${e.message}`, 'error');
      setStreamingId(null);
      setMessages(prev => {
        const f = prev.map(m => m.id === streamMsgId ? { ...m, content: '', error: e.message } : m);
        saveAndSync(f); return f;
      });
    }
    finally { setGenerating(false); }
  };

  // B13: save an edit without resending and without truncating what follows.
  const editInPlace = (msgId, text) => {
    setMessages(prev => {
      const f = prev.map(m => m.id === msgId ? { ...m, content: text, edited: true } : m);
      saveAndSync(f); return f;
    });
    ctx.addToast('Message updated', 'success');
  };

  const deleteMessage = id => setMessages(prev => {
    const target = prev.find(m => m.id === id);
    // G4: deleting a summary is the one way to lose what it folded away, so it
    // asks first and points at the reversible action instead.
    if (target?.isSummary && target.hiddenMessages?.length
      && !window.confirm(`Delete this summary? The ${target.hiddenMessages.length} messages it folded away will be gone for good. Use Undo Summary to bring them back instead.`)) return prev;
    const f = prev.filter(m => m.id !== id);
    saveAndSync(f); return f;
  });

  const togglePin = id => setMessages(prev => {
    const f = prev.map(m => m.id === id ? { ...m, pinned: !m.pinned } : m);
    saveAndSync(f);
    return f;
  });

  const sendAsNarrator = async () => {
    if (!inputVal.trim() || !char || generating) return;
    const text = inputVal.trim();
    updateInput('');
    manualResized.current = false;
    requestAnimationFrame(() => fitComposer());

    const narratorMsg = { id: genId(), role: 'user', content: text, timestamp: new Date().toISOString(), narrator: true };
    const withNarr = [...messages, narratorMsg];
    if (char.isGroup) {
      if (!members?.length) { ctx.addToast('Group has no members — edit the group first', 'warning'); return; }
      await runGroupTurn(withNarr, { count: normalizeGroupReplies(char.groupReplies), mentionText: text });
      return;
    }
    const streamMsgId = genId();
    const streamMsg = { id: streamMsgId, role: 'assistant', content: '', timestamp: new Date().toISOString() };
    setMessages([...withNarr, streamMsg]);
    setStreamingId(streamMsgId);
    setGenerating(true);

    try {
      await callAI(withNarr, char, aiSettings(), (partial, done, usage) => {
        setMessages(prev => prev.map(m => m.id === streamMsgId ? { ...m, content: partial, usage: usage || m.usage } : m));
        if (done) {
          setStreamingId(null);
          setMessages(prev => {
            const f = partial
              ? prev.map(m => m.id === streamMsgId ? { ...m, content: partial } : m)
              : prev.filter(m => m.id !== streamMsgId);
            saveAndSync(f); return f;
          });
        }
      }, startAbortable(streamMsgId));
    } catch (e) {
      ctx.addToast(`Error: ${e.message}`, 'error');
      setStreamingId(null);
      setMessages(prev => prev.filter(m => m.id !== streamMsgId));
    } finally {
      setGenerating(false);
    }
  };

  const summarizeContext = async ({ auto = false } = {}) => {
    if (messages.length < 8) { ctx.addToast('Need at least 8 messages to summarize', 'warning'); return; }
    if (!auto && !window.confirm(`Summarize the first ${messages.length - 4} messages into a compact note? The last 4 messages stay intact. Original messages can be unhidden later.`)) return;
    setGenerating(true);
    ctx.addToast('Generating summary...', 'info');
    try {
      const summary = await summarizeMessages(messages, char, settings);
      if (!summary) throw new Error('Summary returned empty');
      // G4: the summary carries every message it replaces, so the transcript is
      // never destroyed — the last four stay visible and the rest are undoable.
      const folded = summaryFold(messages, { summary, id: genId(), at: new Date().toISOString() });
      if (!folded) throw new Error('Nothing to summarize');
      const f = [folded.msg, ...folded.kept];
      setMessages(f);
      saveAndSync(f);
      ctx.addToast(auto ? `Context ${Math.round(tokenPct)}% full — earlier messages summarized` : 'Conversation summarized', 'success');
    } catch(e) { ctx.addToast(`Summarize error: ${e.message}`, 'error'); }
    setGenerating(false);
  };

  // G4: put back exactly what the last summary replaced, then forget the summary
  // itself (so it cannot linger as a message or be undone twice).
  const undoSummary = () => {
    const res = summaryUndo(messages);
    if (!res) { ctx.addToast('Nothing to undo — this summary predates undo', 'warning'); return; }
    setMessages(res.messages);
    saveAndSync(res.messages);
    ctx.addToast(`${res.restored} message${res.restored === 1 ? '' : 's'} restored`, 'success');
  };

  // G7: what the next send will actually contain — the built system prompt, the
  // transcript size and the window — before it is sent, with the summarizer one
  // button away because that is what an over-full window needs.
  const openContextInspector = () => {
    const system = char.isGroup
      ? groupSystem(members?.[0] || char, messages)
      : buildSystemPrompt(char, settings, messages);
    ctx.openModal('context', {
      name: char.name,
      info: contextInspector({ system, messages, contextLength: modelContextLength(settings) }),
      onSummarize: () => { ctx.closeModal(); setTimeout(() => summarizeContext(), 0); },
    });
  };

  // B10: at ~75% of the context window, fold the oldest turns into a summary on
  // its own. The guard is the history length: one attempt per length, so a
  // successful summary is never repeated and a failed one is retried only once
  // the conversation has grown.
  const autoSummaryAtRef = useRef(0);
  useEffect(() => {
    if (!shouldAutoSummarize({ tokenPct, messageCount: messages.length, generating, lastSummarizedCount: autoSummaryAtRef.current })) return;
    autoSummaryAtRef.current = messages.length;
    summarizeContext({ auto: true });
  }, [tokenPct, messages.length, generating]);

  const navigateBranch = (msgId, dir) => setMessages(prev => {
    const f = prev.map(m => {
      if (m.id !== msgId || !m.branches) return m;
      const nb = m.currentBranch + dir;
      if (nb < 0 || nb >= m.branches.length) return m;
      return { ...m, currentBranch: nb, content: m.branches[nb] };
    });
    saveAndSync(f);
    return f;
  });

  const useVariation = text => {
    setMessages(prev => {
      const f = [...prev];
      const idx = f.map(m => m.role).lastIndexOf('assistant');
      if (idx >= 0) {
        const m = f[idx];
        const branches = [...(m.branches || [m.content]), text];
        f[idx] = { ...m, content: text, branches, currentBranch: branches.length - 1 };
      } else {
        f.push({ id: genId(), role: 'assistant', content: text, timestamp: new Date().toISOString() });
      }
      saveAndSync(f);
      return f;
    });
    setShowVarPanel(false);
    ctx.addToast('Variation applied', 'success');
  };

  const newChat = () => {
    if (messages.length > 0) {
      const hist = S.history(char.id);
      const firstUser = messages.find(m => m.role === 'user');
      const titleText = firstUser ? (typeof firstUser.content === 'string' ? firstUser.content : firstUser.content?.find?.(c => c.type === 'text')?.text || '') : 'Session';
      S.saveHistory(char.id, [{ id: genId(), title: titleText.slice(0, 60), messages: [...messages], savedAt: new Date().toISOString(), messageCount: messages.length }, ...hist].slice(0, 50));
    }
    const g = buildGreeting();
    const fresh = g ? [g] : [];
    setMessages(fresh);
    S.saveChat(char.id, fresh);
    ctx.addToast('New chat started — previous session saved to history', 'info');
  };

  // B18: per-chat export in three formats, all fed by one row model.
  const exportChat = (format = 'md') => {
    const text = format === 'json' ? chatToJson(messages, char, settings)
      : format === 'html' ? chatToHtml(messages, char, settings)
      : chatToMarkdown(messages, char, settings);
    const mime = format === 'json' ? 'application/json' : format === 'html' ? 'text/html' : 'text/markdown';
    const stamp = new Date().toISOString().slice(0, 10);
    const base = (char.name || 'chat').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'chat';
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    Object.assign(document.createElement('a'), { href: url, download: `${base}_chat_${stamp}.${format}` }).click();
    URL.revokeObjectURL(url);
    ctx.addToast(`Chat exported as ${format.toUpperCase()}`, 'success');
  };

  // B14: solo chats get a "keep going" that needs no invented user turn.
  const continueStory = async () => {
    if (generating || char.isGroup) return;
    if (!messages.length) { ctx.addToast('Send a message to begin', 'warning'); return; }
    const streamMsgId = genId();
    setMessages([...messages, { id: streamMsgId, role: 'assistant', content: '', timestamp: new Date().toISOString() }]);
    setStreamingId(streamMsgId);
    setGenerating(true);
    const settingsNow = aiSettings();
    const sys = buildSystemPrompt(char, settingsNow, messages)
      + '\n\nIMPORTANT: Continue the scene from exactly where the last message stopped. Write only the continuation, do not repeat anything already written, and never speak or act for the user.';
    try {
      await callAI(messages, { ...char, systemPrompt: sys }, settingsNow, (partial, done, usage) => {
        setMessages(prev => prev.map(m => m.id === streamMsgId ? { ...m, content: partial, usage: usage || m.usage } : m));
        if (done) {
          setStreamingId(null);
          setMessages(prev => {
            const f = partial
              ? prev.map(m => m.id === streamMsgId ? { ...m, content: partial } : m)
              : prev.filter(m => m.id !== streamMsgId);
            saveAndSync(f); return f;
          });
        }
      }, startAbortable(streamMsgId));
    } catch (e) {
      ctx.addToast(`Error: ${e.message}`, 'error');
      setStreamingId(null);
      setMessages(prev => {
        const f = prev.map(m => m.id === streamMsgId ? { ...m, content: '', error: e.message } : m);
        saveAndSync(f); return f;
      });
    } finally {
      setGenerating(false);
    }
  };

  const toggleFav = () => {
    ctx.setChars(prev => { const n = prev.map(c => c.id === char.id ? { ...c, favorite: !c.favorite } : c); S.saveChars(n); return n; });
    ctx.setCurrentChar(prev => ({ ...prev, favorite: !prev.favorite }));
  };

  const addPendingImage = async (src, name, type) => {
    const url = await compressImage(src, 1024, 0.85);
    const mediaType = url.startsWith('data:image/webp') ? 'image/webp' : type;
    setPendingImages(prev => prev.length >= 4 ? prev : [...prev, { base64: url.split(',')[1], mediaType, name, previewUrl: url }]);
  };
  // B16: one path for the picker, clipboard paste and drag-drop. Each image is
  // offered to the crop dialog first (SKIP CROP keeps it whole), then downscaled
  // before storage; up to four ride along with the next message.
  const addImages = files => {
    const list = Array.from(files || []).filter(f => f && f.type && f.type.startsWith('image/')).slice(0, 4);
    if (!list.length) return;
    const jobs = new Array(list.length);
    let left = list.length;
    list.forEach((file, i) => {
      const reader = new FileReader();
      reader.onload = ev => {
        jobs[i] = { src: ev.target.result, name: file.name || 'Pasted image', type: file.type };
        if (--left === 0) setCropJobs(prev => [...prev, ...jobs.filter(Boolean)]);
      };
      reader.readAsDataURL(file);
    });
  };
  const handleImgAttach = e => { addImages(e.target.files); e.target.value = ''; };

  const filtered = searchQ
    ? messages.filter(m => { const t = typeof m.content === 'string' ? m.content : m.content?.find?.(c => c.type === 'text')?.text || ''; return t.toLowerCase().includes(searchQ.toLowerCase()); })
    : messages;

  // G11: only the tail of a long transcript is mounted. Search shows every hit
  // (the list is short by construction); a jump to an old message grows the
  // window until the target exists, then scrolls it into view.
  const winStart = searchQ ? 0 : chatWindowStart(filtered.length, winFrom);
  const shown = winStart > 0 ? filtered.slice(winStart) : filtered;
  // G11: reaching the top of the mounted window mounts the page above it. What
  // gets prepended is paid for with scrollTop, so the reading position holds.
  const onTranscriptScroll = e => {
    if (searchQ || winStart === 0 || winAnchor.current) return;
    const el = e.currentTarget;
    if (el.scrollTop > 240) return;
    winAnchor.current = { height: el.scrollHeight, top: el.scrollTop };
    setWinFrom(chatWindowGrow(winStart));
  };
  useLayoutEffect(() => {
    const a = winAnchor.current;
    const el = msgsEndRef.current;
    if (!a || !el) return;
    const grew = el.scrollHeight - a.height;
    if (grew > 0) el.scrollTop = a.top + grew;
    winAnchor.current = null;
  }, [winStart]);
  const revealMsg = id => {
    const total = filtered.length;
    let from = winStart;
    let tries = 12;
    const attempt = () => {
      const el = document.querySelector(`[data-msg-id="${id}"]`);
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        el.style.outline = '2px solid var(--accent)';
        setTimeout(() => { el.style.outline = ''; }, 1500);
        return;
      }
      const idx = filtered.findIndex(m => m.id === id);
      if (idx < 0 || tries <= 0) return;
      tries -= 1;
      const next = Math.max(0, Math.min(from, chatWindowReveal(from, idx, total)));
      from = next === from ? chatWindowGrow(from) : next;
      winAnchor.current = null;
      setWinFrom(from);
      setTimeout(attempt, 60);
    };
    attempt();
  };

  // B12: a palette hit names a message id; scroll to it once the chat renders.
  useEffect(() => {
    if (!ctx.jumpTo || ctx.jumpTo.charId !== char.id) return;
    const id = ctx.jumpTo.msgId;
    const t = setTimeout(() => { revealMsg(id); ctx.setJumpTo(null); }, 150);
    return () => clearTimeout(t);
  }, [ctx.jumpTo, char.id]);

  // B12: match counter plus prev/next jumping inside the current chat.
  useEffect(() => setSearchIdx(0), [searchQ]);
  const jumpSearch = dir => {
    if (!filtered.length) return;
    const next = (searchIdx + dir + filtered.length) % filtered.length;
    setSearchIdx(next);
    revealMsg(filtered[next].id);
  };

  // Newest assistant message in the real history (not the search view) — the
  // only one that still types out and offers clickable choices.
  let lastAssistantId = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant') { lastAssistantId = messages[i].id; break; }
  }

  // ── AI assist helpers ──────────────────────────────────────────
  // G9: what a failed assist says, in the sidebar, without decoding an HTTP code.
const ASSIST_FAIL_LABELS = {
  auth: 'KEY REFUSED', 'rate-limit': 'RATE LIMITED', model: 'NO SUCH MODEL',
  network: 'NO ANSWER', format: 'UNUSABLE REPLY', unknown: 'FAILED',
};

  // G18: the streamed suggestion is throttled to one frame, so a fast model
  // cannot re-diff the whole panel on every token.
  const pushAssistLive = text => {
    assistPending.current = text;
    if (assistRaf.current) return;
    assistRaf.current = requestAnimationFrame(() => {
      assistRaf.current = 0;
      const next = assistPending.current;
      if (next == null) return;
      setAssistLive(prev => (prev && prev.text === next ? prev : { text: next, base: assistBase.current }));
    });
  };
  const onAssistChunk = text => pushAssistLive(assistStreamText(text));
  const stopAssist = () => { if (assistAbort.current) assistAbort.current.abort(); };

  const ASSIST_MODE_HINTS = {
    write: 'Writes your next line from the scene so far.',
    enhance: 'Rewrites your draft, or just the part you selected.',
    continue: 'Carries on the last reply, appended to it.',
    impersonate: 'Answers as your persona.',
  };

  const assist = async (mode, opts = {}) => {
    if (generating || aiAssisting) return;
    // G19: a message the user picked (whole, or a selected span of it) replaces
    // the composer as the thing being rewritten.
    const target = mode === 'enhance' ? (opts.target ?? msgTarget) : null;
    const originalDraft = target ? target.base : inputVal;
    // G2: read the composer selection now — the panel takes focus before the
    // request runs — and only Enhance rewrites a fragment.
    const composerEl = inputRef.current;
    const scope = mode === 'enhance'
      ? (target ? target.scope : assistScopeFromDraft(inputVal, composerEl?.selectionStart ?? 0, composerEl?.selectionEnd ?? 0))
      : null;
    // Slash commands pass nothing: they run with what the panel shows.
    const tone = mode === 'enhance' ? (opts.tone ?? assistTone) : '';
    const direction = (opts.direction ?? assistDir).trim();
    const length = opts.length ?? assistLen;
    const picks = assistOptionsBlock({ length, tone, direction });
    // G18: whatever the assist produces lands in the sidebar as a live diff, so
    // it opens for the run and the suggestion never has to be imagined.
    setAssistOpen(true);
    setAssistMode(mode);
    setAiAssisting(mode);
    setAssistError(null);
    const ctl = new AbortController();
    assistAbort.current = ctl;
    assistBase.current = mode === 'enhance' && scope?.scoped ? scope.text : originalDraft;
    setAssistLive({ text: '', base: assistBase.current });
    try {
      // A7: assists use the configured utility model when there is one.
      // The token ceiling is headroom, not a length: reasoning models spend it
      // before writing, and LENGTH is what sizes the answer.
      const settingsNow = utilitySettings({ ...settings, temperature: 0.9, maxTokens: Math.max(4096, settings.maxTokens || 1024) });
      let cutOff = false;
      const base = { signal: ctl.signal, throwOnError: true, onFinish: f => { cutOff = f.truncated; } };
      // G8: the card's own voice wins over the global style guidelines.
      const assistStyle = assistStyleFor(char, settings).style;
      const styleHint = assistStyle
        ? `\n\nStyle guidelines to follow: ${assistStyle}`
        : '';
      let result;

      if (mode === 'write') {
        const history = messages.map(m => {
          const t = typeof m.content === 'string' ? m.content : m.content?.find?.(c=>c.type==='text')?.text||'';
          return `${m.role === 'user' ? (activePersona?.name||'You') : char.name}: ${t}`;
        }).join('\n');
        const sysMsg = `You are helping write the NEXT message from ${activePersona?.name||'You'} in a roleplay with ${char.name}.${activePersona?.description ? ` ${activePersona.name} is: ${activePersona.description}.` : ''} Write ONLY the message text — no quotes, no labels, no explanation. Make it natural and fitting the tone.${styleHint}\n\n${picks}`;
        const fakeChar = { name: activePersona?.name||'You', description: '', personality: '', scenario: '', firstMessage: '', exampleDialogues: '', systemPrompt: '' };
        const fakeMsgs = [{ role: 'user', content: `Conversation so far:\n${history}\n\nWrite ${activePersona?.name||'You'}'s next message.\n\n${picks}` }];
        result = await callAI(fakeMsgs, fakeChar, settingsNow, onAssistChunk, { ...base, system: sysMsg, plain: true, throwOnError: true });

      } else if (mode === 'enhance') {
        const scoped = !!scope?.scoped;
        // G19: the thing being rewritten is the message when one is targeted —
        // the composer can be empty while a reply is on the table.
        const draft = (scoped ? scope.text : originalDraft).trim();
        if (!draft) {
          ctx.addToast(target ? 'That message has no text to rewrite' : 'Type something to enhance first', 'warning');
          return;
        }
        const history = messages.slice(-6).map(m => {
          const t = typeof m.content === 'string' ? m.content : m.content?.find?.(c=>c.type==='text')?.text||'';
          return `${m.role === 'user' ? (activePersona?.name||'You') : char.name}: ${t}`;
        }).join('\n');
        // "Make it vivid" argues with Plainer and Shorten, so it is only the
        // ask when the user gave none of their own.
        const goal = tone || direction
          ? 'change it the way the options below ask'
          : 'make it more vivid, expressive and immersive';
        // A scoped rewrite has to be a drop-in replacement for the selection, so
        // the prompt asks for the fragment alone and the rest of the draft is
        // never sent as the thing to rewrite.
        // G19: name what is being rewritten — a message from the transcript
        // reads differently from a draft the user has not sent yet.
        const where = target ? `a passage from ${target.author}'s message in an ongoing roleplay` : "the user's draft message";
        const sysMsg = scoped
          ? `You are a creative writing assistant. Rewrite ONLY the fragment the user selected from ${where}. The reply must be a drop-in replacement for that fragment: same core intent and point of view, no greeting, no label, no quotes, no surrounding text.${styleHint}\n\n${picks}\n\nReturn ONLY the rewritten fragment — no explanation, no quotes.`
          : `You are a creative writing assistant. Enhance ${where} — ${goal} while keeping the same core intent.${styleHint}\n\n${picks}\n\nReturn ONLY the enhanced text — no explanation, no quotes.`;
        const fakeChar = { name: 'Assistant', description: '', personality: '', scenario: '', firstMessage: '', exampleDialogues: '', systemPrompt: '' };
        const label = target ? `The text (${target.author}'s message)` : 'My draft';
        const fakeMsgs = [{ role: 'user', content: scoped
          ? `Recent context:\n${history}\n\n${label}: "${originalDraft.trim()}"\n\nRewrite only this fragment: "${draft}"\n\n${picks}`
          : `Recent context:\n${history}\n\n${label}: "${draft}"\n\nEnhance it.\n\n${picks}` }];
        result = await callAI(fakeMsgs, fakeChar, settingsNow, onAssistChunk, { ...base, system: sysMsg, plain: true, throwOnError: true });

      } else if (mode === 'continue') {
        let lastIdx = -1;
        for (let i = messages.length - 1; i >= 0; i--) { if (messages[i].role === 'assistant') { lastIdx = i; break; } }
        if (lastIdx === -1) { ctx.addToast('No assistant message to continue', 'warning'); setAiAssisting(null); return; }
        const lastAsst = messages[lastIdx];
        const before = messages.slice(0, lastIdx);
        const lastText = typeof lastAsst.content === 'string' ? lastAsst.content : lastAsst.content?.find?.(c=>c.type==='text')?.text||'';
        // G3: a group has no voice of its own — the continuation has to run as
        // the member who wrote the line, with the usual group transcript so the
        // other members' lines stay attributed. A line with no member voice is
        // refused rather than written as the group.
        const speaker = char.isGroup ? groupContinueSpeaker(members, lastAsst) : char;
        if (!speaker) {
          ctx.addToast('Only a member’s message can be continued in a group', 'warning');
          setAiAssisting(null); return;
        }
        // The line being continued has to be in the history, or "your last
        // message" is the one before it.
        const through = [...before, lastAsst];
        const history = char.isGroup
          ? [...groupApiMsgs(before), ...groupApiMsgs([lastAsst])]
          : through.map(m => ({ role: m.role, content: typeof m.content==='string'?m.content:m.content?.find?.(c=>c.type==='text')?.text||'' }));
        const apiMsgs = [
          ...history,
          { role: 'user', content: `Continue your last message naturally from where it left off. Do NOT repeat what was already said. Continue from: "…${lastText.slice(-120)}"\n\n${picks}` }
        ];
        const continuation = `IMPORTANT: You are continuing your previous message as ${speaker.name}. Write ONLY the continuation — do not repeat anything already written.\n\n${picks}`;
        const sysMsg = char.isGroup
          ? groupSystem(speaker, before) + `\n\n${continuation}`
          : buildSystemPrompt(char, settings, through) + `\n\n${continuation}`;
        // Passed as the system prompt itself: handing it to callAI as the
        // character's prompt wrapped a second roleplay prompt around it.
        result = await callAI(apiMsgs, speaker, settingsNow, onAssistChunk, { ...base, system: sysMsg, search: true, roleplay: true, throwOnError: true });
        setMessages(prev => {
          const f = prev.map(m => {
            if (m.id !== lastAsst.id) return m;
            const newContent = lastText + ' ' + result;
            const branches = [...(m.branches || [lastText]), newContent];
            return { ...m, content: newContent, branches, currentBranch: branches.length - 1 };
          });
          saveAndSync(f);
          return f;
        });
        ctx.addToast(cutOff ? 'Continued, but it hit the max-token limit' : char.isGroup ? `${speaker.name} continued` : 'Message continued', cutOff ? 'warning' : 'success');
        setAiAssisting(null);
        return;

      } else if (mode === 'impersonate') {
        const history = messages.slice(-8).map(m => {
          const t = typeof m.content === 'string' ? m.content : m.content?.find?.(c=>c.type==='text')?.text||'';
          return `${m.role === 'user' ? (activePersona?.name||'You') : char.name}: ${t}`;
        }).join('\n');
        const sysMsg = `You are writing dialogue AS ${activePersona?.name||'You'}${activePersona?.description ? ` (${activePersona.description})` : ''} in a roleplay with ${char.name}. Write a natural, in-character response from ${activePersona?.name||'You'}'s perspective.${styleHint}\n\n${picks}\n\nReturn ONLY the message text.`;
        const fakeChar = { name: activePersona?.name||'You', description: '', personality: '', scenario: '', firstMessage: '', exampleDialogues: '', systemPrompt: '' };
        const fakeMsgs = [{ role: 'user', content: `Conversation:\n${history}\n\nWrite ${activePersona?.name||'You'}'s response.\n\n${picks}` }];
        result = await callAI(fakeMsgs, fakeChar, settingsNow, onAssistChunk, { ...base, system: sysMsg, plain: true, throwOnError: true });
      }

      if (!result && !ctl.signal.aborted) {
        ctx.addToast(cutOff ? 'Nothing came back: the model used the whole token limit' : 'The model came back empty — try again', 'warning');
      }
      if (cutOff && result) ctx.addToast('The suggestion was cut off at the max-token limit', 'warning');
      if (result) {
        const clean = assistCleanText(result);
        // G1/G18: never write into the composer from here — the sidebar shows
        // the suggestion as a diff so the user decides what lands.
        if (clean) setAssistReview(prev => assistReviewNext(prev, {
          mode, direction, length, original: originalDraft, text: clean, retry: !!opts.retry,
          ...(scope ? { scope } : {}),
          ...(tone ? { tone } : {}),
          ...(target ? { target } : {}),
        }));
        if (ctl.signal.aborted) ctx.addToast(clean ? 'Stopped — kept what had arrived' : 'Assist stopped', 'info');
      }
    } catch(e) {
      // G9: say which failure it was, and keep the request so RETRY can send
      // exactly this again once the key, model or pause is sorted out.
      if (e.name === 'AbortError') ctx.addToast('Assist stopped', 'info');
      else {
        const failure = assistFailure(e, { mode, opts });
        setAssistError(failure);
        ctx.addToast(`Assist failed — ${failure.message}`, 'error');
      }
    } finally {
      setAiAssisting(null);
      setAssistLive(null);
      assistPending.current = null;
      assistAbort.current = null;
      if (assistRaf.current) { cancelAnimationFrame(assistRaf.current); assistRaf.current = 0; }
    }
  };

  const retryAssistFailure = () => {
    const next = assistRetryRequest(assistError);
    if (!next) return;
    // G5: a variation replays through its own path — the assist modes do not
    // know about it and would send the message text as a draft instead.
    if (next.mode === 'vary') varyMessage(next.opts.msgId, next.opts.actionId, next.opts);
    else assist(next.mode, next.opts);
  };

  const acceptAssist = () => {
    if (!assistReview) return;
    const v = assistReviewText(assistReview);
    // G5: a variation is kept beside the reply it came from, not spliced over
    // it — the original stays one swipe away in the branch arrows.
    if (assistReview.branch) {
      const id = assistReview.target?.msgId;
      const label = msgVaryAction(assistReview.action)?.label || 'VARIATION';
      const before = messages.find(m => m.id === id);
      setAssistReview(null);
      setAssistOpen(false);
      if (!id) return;
      const count = msgVaryBranch(before, v)?.branches?.length || 1;
      setMessages(prev => {
        const f = prev.map(m => (m.id === id ? msgVaryBranch(m, v) : m));
        saveAndSync(f);
        return f;
      });
      ctx.addToast(`${label} added — ${count} variations, use ‹ › to compare`, 'success');
      return;
    }
    // G2: a fragment rewrite goes back over the span it was generated for, so
    // the rest of the draft and the text around it are untouched.
    const out = assistTargetSplice(assistReview.target, v);
    const scoped = !!assistReview.scope?.scoped;
    const targetId = assistReview.target?.msgId;
    setAssistReview(null);
    setAssistOpen(false);
    // G19: a message rewrite lands in the transcript, through the same in-place
    // edit path the message editor uses (so the edit is marked and saved).
    if (assistReview.target) {
      setMsgTarget(null);
      if (targetId) editInPlace(targetId, out.value);
      return;
    }
    updateInput(out.value);
    requestAnimationFrame(() => {
      const ta = inputRef.current;
      if (!ta) return;
      fitComposer(ta);
      ta.focus();
      if (scoped) ta.setSelectionRange(out.start, out.end);
    });
  };

  const retryAssist = () => {
    if (!assistReview || aiAssisting || generating) return;
    if (assistReview.mode === 'vary') {
      varyMessage(assistReview.target?.msgId, assistReview.action, { retry: true });
      return;
    }
    // What is selected now, not what made the last version: changing LENGTH or
    // TONE and pressing TRY AGAIN used to send the old picks.
    assist(assistReview.mode, { direction: assistDir, length: assistLen, tone: assistTone, target: assistReview.target, retry: true });
  };

  // Slash command handler
  const handleSlash = e => {
    if (e.key === 'Tab' && inputVal.startsWith('/')) {
      e.preventDefault();
      const cmd = inputVal.toLowerCase().trim();
      if (cmd === '/write' || cmd === '/w') { updateInput(''); assist('write'); }
      else if (cmd === '/enhance' || cmd === '/e') { assist('enhance'); }
      else if (cmd === '/continue' || cmd === '/c') { updateInput(''); assist('continue'); }
      else if (cmd === '/imp' || cmd === '/impersonate') { updateInput(''); assist('impersonate'); }
    }
  };

  // F3: the two marks the beat renderer actually reads — smart quotes for
  // speech and *asterisks* for an action — one tap away instead of typed.
  const fmtSay = () => {
    const ta = inputRef.current;
    if (!ta) return;
    const val = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
    const sel = val.slice(s, e) || 'what are you doing here?';
    const next = val.slice(0, s) + '“' + sel + '”' + val.slice(e);
    applyToInput(next, s + 1, s + 1 + sel.length);
  };
  const fmtBeat = () => fmtWrap('*', 'she looks away');

  // ── Chat-side tools (F2, F5, F7) ─────────────────────────────
  const textOf = m => typeof m.content === 'string'
    ? m.content
    : Array.isArray(m.content) ? (m.content.find?.(c => c && c.type === 'text')?.text || '') : '';
  const jumpToMessage = id => {
    revealMsg(id);
    setSceneMapOpen(false);
    setChaptersOpen(false);
  };
  const sceneList = sceneBeats(messages);
  // Built from `messages`, not `filtered`: searching must not redraw the
  // chapters, and a chapter should still know about messages search hides.
  const chapters = buildChapters(messages);
  const chapterOf = new Map(chapters.map(c => [c.msgId, c]));
  // G4: how many messages the newest summary could bring back.
  const undoableSummary = summaryUndoCount(messages);

  // G19: what the panel is working on — the message the user picked, or the
  // draft in the composer.
  const assistSource = msgTarget ? msgTarget.base : inputVal;
  const pickMessageTarget = (msgId, selection = '') => {
    const msg = messages.find(m => m.id === msgId);
    if (!msg) return;
    const author = msg.role === 'user'
      ? (settings?.activePersona?.name || 'You')
      : (msg.narrator ? 'Narrator' : char.name);
    setMsgTarget(assistMessageTarget(textOf(msg), selection, { msgId, author }));
    setAssistMode('enhance');
    setAssistOpen(true);
    setSelBar(null);
    window.getSelection()?.removeAllRanges?.();
  };

  // G5: retell the newest reply — same scene, different telling — and offer it
  // as a branch. Nothing here writes into the transcript until Accept.
  const varyMessage = async (msgId, actionId, opts = {}) => {
    if (aiAssisting || generating) return;
    const msg = messages.find(m => m.id === msgId);
    const action = msgVaryAction(actionId);
    if (!msg || !action) return;
    const text = textOf(msg).trim();
    if (!text) { ctx.addToast('That message has no text to vary', 'warning'); return; }
    const idx = messages.findIndex(m => m.id === msgId);
    const author = msg.role === 'user' ? (activePersona?.name || 'You') : (msg.narrator ? 'Narrator' : char.name);
    const context = messages.slice(Math.max(0, idx - 4), idx)
      .map(m => `${m.role === 'user' ? (activePersona?.name || 'You') : char.name}: ${textOf(m)}`)
      .join('\n');
    const prompt = msgVaryPrompt(actionId, { text, speaker: author, persona: activePersona?.name || '', context });
    if (!prompt) return;
    const ctl = new AbortController();
    assistAbort.current = ctl;
    setAssistOpen(true);
    setMsgTarget(null);
    setAssistError(null);
    assistBase.current = text;
    setAssistLive({ text: '', base: text });
    setAiAssisting('vary');
    try {
      const result = await callAI(
        [{ role: 'user', content: prompt.user }],
        { name: 'Assistant', description: '', personality: '', scenario: '', firstMessage: '', exampleDialogues: '', systemPrompt: '' },
        utilitySettings({ ...settings, temperature: 0.9 }), onAssistChunk,
        { system: prompt.system, plain: true, signal: ctl.signal, throwOnError: true });
      const clean = assistCleanText(result);
      if (clean) setAssistReview(prev => assistReviewNext(prev, {
        mode: 'vary', original: text, text: clean, retry: !!opts.retry,
        action: actionId, branch: true,
        target: { kind: 'message', msgId, author, base: text },
      }));
      if (ctl.signal.aborted) ctx.addToast(clean ? 'Stopped — kept what had arrived' : 'Variation stopped', 'info');
    } catch (e) {
      if (e.name === 'AbortError') ctx.addToast('Variation stopped', 'info');
      else {
        const failure = assistFailure(e, { mode: 'vary', opts: { msgId, actionId } });
        setAssistError(failure);
        ctx.addToast(`${action.label} failed — ${failure.message}`, 'error');
      }
    } finally {
      setAiAssisting(null);
      setAssistLive(null);
      assistPending.current = null;
      assistAbort.current = null;
      if (assistRaf.current) { cancelAnimationFrame(assistRaf.current); assistRaf.current = 0; }
    }
  };

  const runDistill = async () => {
    if (distill?.busy) return;
    if (messages.length < 4) { ctx.addToast('Play a few turns first — there is nothing to distill yet', 'warning'); return; }
    setDistill({ busy: true, error: '', fields: {} });
    try {
      const { system, user, fields } = distillChatPrompt({ char, persona: activePersona, messages });
      const out = await callAI([{ role: 'user', content: user }],
        { name: 'Distiller', description: '', personality: '', scenario: '', firstMessage: '', exampleDialogues: '', systemPrompt: '' },
        utilitySettings({ ...settings, temperature: 0.7 }), null, { structured: true, system, throwOnError: true });
      const txt = String(out || '').replace(/```(?:json)?/gi, '').trim();
      const a = txt.indexOf('{'), b = txt.lastIndexOf('}');
      const parsed = JSON.parse(a >= 0 && b > a ? txt.slice(a, b + 1) : txt);
      const got = normalizeDistilledFields(parsed, fields);
      if (!Object.keys(got).length) throw new Error('Nothing usable came back — play a little more, then retry.');
      setDistill({ busy: false, error: '', fields: got });
    } catch (e) {
      setDistill({ busy: false, error: classifyAIError(e).message, fields: {} });
    }
  };
  const applyDistilled = key => {
    const value = distill?.fields?.[key];
    if (!value) return;
    ctx.setChars(prev => {
      const next = prev.map(c => c.id === char.id ? { ...c, [key]: value, updatedAt: new Date().toISOString() } : c);
      S.saveChars(next); return next;
    });
    ctx.setCurrentChar(prev => ({ ...prev, [key]: value }));
    setDistill(d => d ? { ...d, fields: { ...d.fields, [key]: '' } } : d);
    ctx.addToast(`${key} updated from this chat`, 'success');
  };

  const runVoiceCheck = async () => {
    if (voiceCheck?.busy) return;
    setVoiceCheck({ busy: true, error: '', findings: [] });
    try {
      const { system, user } = auditDriftPrompt({ char, persona: activePersona, messages });
      const out = await callAI([{ role: 'user', content: user }],
        { name: 'Continuity', description: '', personality: '', scenario: '', firstMessage: '', exampleDialogues: '', systemPrompt: '' },
        utilitySettings({ ...settings, temperature: 0.4 }), null, { structured: true, system, throwOnError: true });
      setVoiceCheck({ busy: false, error: '', findings: normalizeDriftFindings(out) });
    } catch (e) {
      setVoiceCheck({ busy: false, error: classifyAIError(e).message, findings: [] });
    }
  };

  // G17: every write goes through here, so the panel and storage cannot drift.
  const persistFacts = next => {
    setFacts(next);
    S.saveFacts(char.id, next);
  };
  const addFactNow = () => {
    const text = factDraft.trim();
    if (!text) return;
    persistFacts(addFact(facts, text));
    setFactDraft('');
  };
  const saveFactEdit = () => {
    if (!editingFact) return;
    persistFacts(updateFact(facts, editingFact.id, editingFact.text));
    setEditingFact(null);
  };
  const removeFactNow = id => persistFacts(deleteFact(facts, id));

  // G16: the recap of everything played, or of everything up to one chapter.
  const runStorySoFar = async chapterIndex => {
    if (story?.busy) return;
    const ch = typeof chapterIndex === 'number' ? chapters[chapterIndex] : null;
    const list = ch ? messages.slice(0, ch.endIndex + 1) : messages;
    if (!list.length) { ctx.addToast('Nothing has been played yet', 'warning'); return; }
    const scope = ch ? ch.title : '';
    setStory({ busy: true, error: '', text: '', scope });
    try {
      const { system, user } = storySoFarPrompt({ char, persona: activePersona, messages: list, scope, facts });
      const out = await callAI([{ role: 'user', content: user }],
        { name: 'Recap', description: '', personality: '', scenario: '', firstMessage: '', exampleDialogues: '', systemPrompt: '' },
        utilitySettings({ ...settings, temperature: 0.5 }), null, { system, throwOnError: true });
      const text = normalizeStoryRecap(out);
      if (!text) throw new Error('The recap came back empty — try again.');
      setStory({ busy: false, error: '', text, scope });
    } catch (e) {
      setStory({ busy: false, error: classifyAIError(e).message, text: '', scope });
    }
  };

  // G12: the palette's `>` mode runs these instead of opening a dialog. The ref
  // is refreshed every render, so a command never works from a stale list of
  // messages — nothing here re-renders, so there is no update loop.
  useEffect(() => {
    if (!ctx.chatActions) return;
    ctx.chatActions.current = [
      { label: 'Summarize Context', sub: `${messages.length} messages · fold the oldest into one summary`, run: () => summarizeContext() },
      ...(undoableSummary ? [{ label: 'Undo Summary', sub: `put back ${undoableSummary} message${undoableSummary === 1 ? '' : 's'}`, run: undoSummary }] : []),
      { label: 'New Chat', sub: 'Archive this session and greet afresh', run: newChat },
      { label: 'Context Inspector', sub: 'What the next send contains and what it costs', run: openContextInspector },
      { label: 'Export Chat', sub: 'Download this conversation as Markdown', run: () => exportChat('md') },
      ...(char.isGroup ? [] : [
        { label: 'Distill Chat Into Card', sub: 'Pull the played scene into the character card', run: runDistill },
        { label: 'Check Character Voice', sub: 'Audit the replies for drift from the card', run: runVoiceCheck },
      ]),
      { label: 'Chapters & Story So Far', sub: 'Chapter breaks and a recap of what has happened', run: () => setChaptersOpen(true) },
      { label: 'Scene Map', sub: 'Jump to any beat in the conversation', run: () => setSceneMapOpen(true) },
      { label: 'Facts & Continuity', sub: `${facts.length} fact${facts.length === 1 ? '' : 's'} kept in every prompt`, run: () => setFactsOpen(true) },
      { label: 'Present Mode', sub: 'Full-screen transcript with no chrome', run: () => setPresent(true) },
    ];
  });

  const iconBtn = (title, active, danger, onClick, icon) => (
    <button key={title} className={`btn-icon${active ? ' active' : ''}${danger ? ' danger' : ''}`} onClick={onClick} title={title}>{icon}</button>
  );

  const headerMenuItem = (label, icon, onClick, danger = false) => (
    <div key={label} className={`hdr-menu-item${danger ? ' danger' : ''}`} onClick={() => { onClick(); setShowHeaderMenu(false); }}>
      <span className="hdr-menu-icon">{icon}</span>
      <span>{label}</span>
    </div>
  );

  return (
    <div className={`chat-view${present ? ' present' : ''}${ctx.isMobile ? ' m-chat' : ''}`}>
      {present && (
        <button className="present-exit" onClick={() => setPresent(false)} title="Exit present mode (Esc)">EXIT · ESC</button>
      )}
      {/* Header */}
      {ctx.isMobile ? (
        <div className="m-chat-header">
          <button type="button" className="m-icon-btn" title="Back to chats" onClick={() => onMobileBack ? onMobileBack() : ctx.setCurrentChar(null)}>‹</button>
          <div onClick={() => char.avatar && !char.avatar.startsWith('/assets/') && setAvatarLightbox(true)}>
            <CharAvatar char={char} size={36} />
          </div>
          <div className="m-chat-header-text">
            <div className="chat-name">{char.name}</div>
            <div className="chat-status">{generating ? 'typing...' : (activePersona?.name ? `as ${activePersona.name}` : 'online')}</div>
          </div>
          {iconBtn('Search Messages (Ctrl+F)', showSearch, false, () => setShowSearch(v => !v),
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="8" stroke="currentColor" strokeWidth="2"/><path d="M21 21L16.65 16.65" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
          )}
          <div style={{ position: 'relative' }}>
            {iconBtn('More actions', showHeaderMenu, false, () => setShowHeaderMenu(v => !v),
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/></svg>
            )}
            {showHeaderMenu && (
              <>
                <div style={{ position: 'fixed', inset: 0, zIndex: 190 }} onClick={() => setShowHeaderMenu(false)} />
                <div className="hdr-menu" onClick={e => e.stopPropagation()}>
                  {headerMenuItem(char.isGroup ? 'Edit Group' : 'Edit Character',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M11 4H4C2.9 4 2 4.9 2 6V20C2 21.1 2.9 22 4 22H18C19.1 22 20 21.1 20 20V13" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M18.5 2.5C19.3 1.7 20.7 1.7 21.5 2.5C22.3 3.3 22.3 4.7 21.5 5.5L12 15L8 16L9 12L18.5 2.5Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>,
                    () => ctx.openModal(char.isGroup ? 'group-editor' : 'char-editor', char.id))}
                  {headerMenuItem(char.favorite ? 'Unfavorite' : 'Favorite',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill={char.favorite ? 'currentColor' : 'none'}><path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/></svg>,
                    toggleFav)}
                  {headerMenuItem('AI Assist',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 3L13.4 8.6L19 10L13.4 11.4L12 17L10.6 11.4L5 10L10.6 8.6L12 3Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/></svg>,
                    () => setAssistOpen(v => !v))}
                  {headerMenuItem('Chat History',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 8V12L15 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M3.05 11A9 9 0 1 0 4 7.4M3 4V8H7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>,
                    () => ctx.openModal('history'))}
                  {headerMenuItem('New Chat',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 5V19M5 12H19" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/></svg>,
                    newChat)}
                  {headerMenuItem('Present Mode',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><rect x="2" y="4" width="20" height="16" stroke="currentColor" strokeWidth="2"/><path d="M10 9L15 12L10 15V9Z" fill="currentColor"/></svg>,
                    () => setPresent(true))}
                  {headerMenuItem('Context Inspector',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 3C7 3 3 5 3 7.5V16.5C3 19 7 21 12 21C17 21 21 19 21 16.5V7.5C21 5 17 3 12 3Z" stroke="currentColor" strokeWidth="2"/></svg>,
                    openContextInspector)}
                  {headerMenuItem(`Facts & Continuity${facts.length ? ` (${facts.length})` : ''}`,
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M5 4H16L19 7V20H5V4Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/></svg>,
                    () => setFactsOpen(true))}
                  {headerMenuItem('Chapters & Story So Far',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M4 4H9C10.7 4 12 5.3 12 7V20C12 18.3 10.7 17 9 17H4V4Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/></svg>,
                    () => setChaptersOpen(true))}
                  {headerMenuItem('Scene Map',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M4 6H20M4 12H14M4 18H20" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>,
                    () => setSceneMapOpen(true))}
                  {headerMenuItem('Export Chat · Markdown',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M21 15V19C21 20.1 20.1 21 19 21H5C3.9 21 3 20.1 3 19V15" stroke="currentColor" strokeWidth="2"/></svg>,
                    () => exportChat('md'))}
                  <div className="hdr-menu-sep" />
                  {headerMenuItem('Delete Character',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M3 6H21M8 6V4C8 2.9 8.9 2 10 2H14C15.1 2 16 2.9 16 4V6M19 6V20C19 21.1 18.1 22 17 22H7C5.9 22 5 21.1 5 20V6H19Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>,
                    () => {
                      if (!window.confirm(`Delete "${char.name}"? It goes to Trash for 30 days.`)) return;
                      S.snapshotNow(`before deleting ${char.name}`);
                      S.addTrash({ type: 'character', charId: char.id, character: char, chat: S.chat(char.id), history: S.history(char.id) });
                      ctx.setChars(prev => { const n = prev.filter(c => c.id !== char.id); S.saveChars(n); return n; });
                      S.deleteCharData(char.id);
                      ctx.setCurrentChar(null);
                      ctx.addToast('Character deleted', 'info');
                    }, true)}
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
      <div className="chat-header">
        <div className="chat-header-left">
          <div onClick={() => char.avatar && !char.avatar.startsWith('/assets/') && setAvatarLightbox(true)} style={{ cursor: char.avatar && !char.avatar.startsWith('/assets/') ? 'pointer' : 'default' }} title={char.avatar && !char.avatar.startsWith('/assets/') ? 'View avatar' : ''}>
            <CharAvatar char={char} size={avatarPx(settings, 40)} />
          </div>
          <div>
            <div className="chat-name">{char.name}</div>
            <div className="chat-status">{generating ? 'typing...' : 'online'}</div>
          </div>
        </div>
        <div className="chat-header-right">
          {iconBtn('Favorite', char.favorite, false, toggleFav,
            <svg width="15" height="15" viewBox="0 0 24 24" fill={char.favorite ? 'currentColor' : 'none'}><path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/></svg>
          )}
          {iconBtn('Search Messages (Ctrl+F)', showSearch, false, () => setShowSearch(v => !v),
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="8" stroke="currentColor" strokeWidth="2"/><path d="M21 21L16.65 16.65" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
          )}
          <div style={{ position: 'relative' }}>
            {iconBtn('More actions', showHeaderMenu, false, () => setShowHeaderMenu(v => !v),
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/></svg>
            )}
            {showHeaderMenu && (
              <>
                <div style={{ position: 'fixed', inset: 0, zIndex: 190 }} onClick={() => setShowHeaderMenu(false)} />
                <div className="hdr-menu" onClick={e => e.stopPropagation()}>
                  {headerMenuItem(char.isGroup ? 'Edit Group' : 'Edit Character',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M11 4H4C2.9 4 2 4.9 2 6V20C2 21.1 2.9 22 4 22H18C19.1 22 20 21.1 20 20V13" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M18.5 2.5C19.3 1.7 20.7 1.7 21.5 2.5C22.3 3.3 22.3 4.7 21.5 5.5L12 15L8 16L9 12L18.5 2.5Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>,
                    () => ctx.openModal(char.isGroup ? 'group-editor' : 'char-editor', char.id))}
                  {headerMenuItem('AI Assist (Ctrl+.)',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 3L13.4 8.6L19 10L13.4 11.4L12 17L10.6 11.4L5 10L10.6 8.6L12 3Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/></svg>,
                    () => setAssistOpen(v => !v))}
                  {headerMenuItem('Chat History',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 8V12L15 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M3.05 11A9 9 0 1 0 4 7.4M3 4V8H7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>,
                    () => ctx.openModal('history'))}
                  {headerMenuItem('New Chat',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 5V19M5 12H19" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/></svg>,
                    newChat)}
                  <div className="hdr-menu-sep" />
                  {headerMenuItem('Present Mode',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><rect x="2" y="4" width="20" height="16" stroke="currentColor" strokeWidth="2"/><path d="M10 9L15 12L10 15V9Z" fill="currentColor"/></svg>,
                    () => setPresent(true))}
                  {headerMenuItem('Context Inspector',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 3C7 3 3 5 3 7.5V16.5C3 19 7 21 12 21C17 21 21 19 21 16.5V7.5C21 5 17 3 12 3Z" stroke="currentColor" strokeWidth="2"/><path d="M3 7.5C3 10 7 12 12 12C17 12 21 10 21 7.5" stroke="currentColor" strokeWidth="2"/><path d="M3 12C3 14.5 7 16.5 12 16.5C17 16.5 21 14.5 21 12" stroke="currentColor" strokeWidth="1.5"/></svg>,
                    openContextInspector)}
                  {headerMenuItem(`Facts & Continuity${facts.length ? ` (${facts.length})` : ''}`,
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M5 4H16L19 7V20H5V4Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/><path d="M8 9H16M8 13H16M8 17H12" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>,
                    () => setFactsOpen(true))}
                  {undoableSummary > 0 && headerMenuItem(`Undo Summary (${undoableSummary} message${undoableSummary === 1 ? '' : 's'})`,
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M3 10V4H9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><path d="M3.5 10A9 9 0 1 1 4 16" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>,
                    undoSummary)}
                  {headerMenuItem('Chapters & Story So Far',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M4 4H9C10.7 4 12 5.3 12 7V20C12 18.3 10.7 17 9 17H4V4Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/><path d="M20 4H15C13.3 4 12 5.3 12 7V20C12 18.3 13.3 17 15 17H20V4Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/></svg>,
                    () => setChaptersOpen(true))}
                  {headerMenuItem('Scene Map',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M4 6H20M4 12H14M4 18H20" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><circle cx="18.5" cy="12" r="1.6" fill="currentColor"/></svg>,
                    () => setSceneMapOpen(true))}
                  {!char.isGroup && headerMenuItem('Distill Chat Into Card',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 3V15M12 15L8 11M12 15L16 11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><path d="M4 17V20C4 21.1 4.9 22 6 22H18C19.1 22 20 21.1 20 20V17" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>,
                    () => { setDistill({ busy: false, error: '', fields: {} }); runDistill(); })}
                  {!char.isGroup && headerMenuItem('Check Character Voice',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 2L20 6V12C20 17 16.4 20.7 12 22C7.6 20.7 4 17 4 12V6L12 2Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/><path d="M9 12L11 14L15 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>,
                    () => { setVoiceCheck({ busy: false, error: '', findings: [] }); runVoiceCheck(); })}
                  {headerMenuItem('Variations Panel',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><rect x="2" y="3" width="20" height="18" stroke="currentColor" strokeWidth="2"/><path d="M8 3V21M16 3V21" stroke="currentColor" strokeWidth="2"/></svg>,
                    () => setShowVarPanel(v => !v))}
                  {headerMenuItem('Export Chat · Markdown',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M21 15V19C21 20.1 20.1 21 19 21H5C3.9 21 3 20.1 3 19V15" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M7 10L12 15L17 10M12 15V3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>,
                    () => exportChat('md'))}
                  {headerMenuItem('Export Chat · JSON',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M21 15V19C21 20.1 20.1 21 19 21H5C3.9 21 3 20.1 3 19V15" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M7 10L12 15L17 10M12 15V3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>,
                    () => exportChat('json'))}
                  {headerMenuItem('Export Chat · HTML',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M21 15V19C21 20.1 20.1 21 19 21H5C3.9 21 3 20.1 3 19V15" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M7 10L12 15L17 10M12 15V3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>,
                    () => exportChat('html'))}
                  {char.isGroup && headerMenuItem(`${char.director ? '✓ ' : ''}Director Picks Speakers`,
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 2L15 9L22 12L15 15L12 22L9 15L2 12L9 9L12 2Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/></svg>,
                    () => patchGroup({ director: !char.director }))}
                  {char.isGroup && headerMenuItem(`Replies Per Turn: ${normalizeGroupReplies(char.groupReplies)}`,
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M17 1L21 5L17 9M21 5H8C5.8 5 4 6.8 4 9V11M7 23L3 19L7 15M3 19H16C18.2 19 20 17.2 20 15V13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>,
                    () => patchGroup({ groupReplies: normalizeGroupReplies(char.groupReplies) % 3 + 1 }))}
                  {!char.isGroup && headerMenuItem('Duplicate Character',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><rect x="9" y="9" width="12" height="12" stroke="currentColor" strokeWidth="2"/><path d="M5 15H4C2.9 15 2 14.1 2 13V4C2 2.9 2.9 2 4 2H13C14.1 2 15 2.9 15 4V5" stroke="currentColor" strokeWidth="2"/></svg>,
                    () => {
                      const copy = { ...char, id: genId(), name: `${char.name} (copy)`, favorite: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
                      ctx.setChars(prev => { const n = [...prev, copy]; S.saveChars(n); return n; });
                      ctx.addToast(`Duplicated as "${copy.name}"`, 'success');
                    })}
                  {!char.isGroup && headerMenuItem('Download PNG Card',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="18" height="18" stroke="currentColor" strokeWidth="2"/><circle cx="8.5" cy="8.5" r="1.5" fill="currentColor"/><path d="M21 15L16 10L5 21" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/></svg>,
                    () => downloadCharPng(char)
                      .then(() => ctx.addToast('PNG card downloaded', 'success'))
                      .catch(e => ctx.addToast(`Export failed: ${e.message}`, 'error')))}
                  {!char.isGroup && headerMenuItem('Download JSON Card',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M8 3H7C5.9 3 5 3.9 5 5V9C5 10.1 4.1 11 3 11V13C4.1 13 5 13.9 5 15V19C5 20.1 5.9 21 7 21H8M16 3H17C18.1 3 19 3.9 19 5V9C19 10.1 19.9 11 21 11V13C19.9 13 19 13.9 19 15V19C19 20.1 18.1 21 17 21H16" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>,
                    () => { downloadCharJson(char); ctx.addToast('JSON card downloaded', 'success'); })}
                  <div className="hdr-menu-sep" />
                  {headerMenuItem('Delete Character',
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M3 6H21M8 6V4C8 2.9 8.9 2 10 2H14C15.1 2 16 2.9 16 4V6M19 6V20C19 21.1 18.1 22 17 22H7C5.9 22 5 21.1 5 20V6H19Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>,
                    () => {
                      if (!window.confirm(`Delete "${char.name}"? It goes to Trash for 30 days.`)) return;
                      S.snapshotNow(`before deleting ${char.name}`);
                      S.addTrash({ type: 'character', charId: char.id, character: char, chat: S.chat(char.id), history: S.history(char.id) });
                      ctx.setChars(prev => { const n = prev.filter(c => c.id !== char.id); S.saveChars(n); return n; });
                      S.deleteCharData(char.id);
                      ctx.setCurrentChar(null);
                      ctx.addToast('Character deleted', 'info');
                    }, true)}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
      )}

      {/* G7: the bar is the shortest path to what is filling it. */}
      <div className="context-bar" role="button" tabIndex={0} title={`Context ${Math.round(tokenPct)}% full — open the context inspector`}
        onClick={openContextInspector}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openContextInspector(); } }}>
        <div className={`context-fill${tokenPct > 80 ? ' crit' : tokenPct > 55 ? ' warn' : ''}`} style={{ width: `${tokenPct}%` }} />
      </div>

      {/* Search */}
      {showSearch && (
        <div className="search-bar">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" style={{ color: 'var(--text3)', flexShrink: 0 }}>
            <circle cx="11" cy="11" r="8" stroke="currentColor" strokeWidth="2"/>
            <path d="M21 21L16.65 16.65" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
          </svg>
          <input autoFocus placeholder="Search messages..." value={searchQ} onChange={e => setSearchQ(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') { setShowSearch(false); setSearchQ(''); }
              if (e.key === 'Enter') { e.preventDefault(); jumpSearch(e.shiftKey ? -1 : 1); }
            }} />
          {searchQ && <span className="search-count">{filtered.length ? `${searchIdx + 1} of ${filtered.length}` : '0 matches'}</span>}
          {searchQ && filtered.length > 0 && (
            <>
              <button className="btn-icon" style={{ width: 20, height: 20, fontSize: 14 }} title="Previous match (Shift+Enter)" onClick={() => jumpSearch(-1)}>‹</button>
              <button className="btn-icon" style={{ width: 20, height: 20, fontSize: 14 }} title="Next match (Enter)" onClick={() => jumpSearch(1)}>›</button>
            </>
          )}
          <button className="btn-icon" style={{ width: 22, height: 22, fontSize: 16 }} onClick={() => { setShowSearch(false); setSearchQ(''); }}>×</button>
        </div>
      )}

      {/* Body */}
      <div className="chat-body">
        <div className="messages-container" ref={msgsEndRef} onScroll={onTranscriptScroll}>
          {chapters.length > 1 && !searchQ && (
            <button type="button" className="chapter-sticky" onClick={() => setChaptersOpen(true)} title="Open chapters and story so far">
              <span className="chapter-sticky-num">CH {Math.min(currentChapter, chapters.length - 1) + 1}/{chapters.length}</span>
              <span className="chapter-sticky-title">{chapters[Math.min(currentChapter, chapters.length - 1)]?.title}</span>
              <span className="chapter-sticky-more">▾</span>
            </button>
          )}
          {filtered.length === 0 && (
            <div className="chat-empty">
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" style={{ color: 'var(--text3)' }}>
                <path d="M21 15C21 15.5 20.8 16 20.4 16.4C20 16.8 19.5 17 19 17H7L3 21V5C3 4.5 3.2 4 3.6 3.6C4 3.2 4.5 3 5 3H19C19.5 3 20 3.2 20.4 3.6C20.8 4 21 4.5 21 5V15Z" stroke="currentColor" strokeWidth="1.5"/>
              </svg>
              <span style={{ fontSize: 12, color: 'var(--text3)' }}>{searchQ ? 'No messages match' : 'Send a message to begin'}</span>
            </div>
          )}
          {shown.map((msg, j) => {
            const i = winStart + j;
            const prev = filtered[i - 1];
            const grouped = !!prev && prev.role === msg.role && prev.charId === msg.charId && !msg.narrator && !prev.narrator && !msg.pinned && !prev.pinned &&
              (new Date(msg.timestamp) - new Date(prev.timestamp)) < 5 * 60 * 1000;
            const chapter = !searchQ ? chapterOf.get(msg.id) : null;
            return (
            <React.Fragment key={msg.id}>
            {chapter && chapters.length > 1 && (
              // A chapter that opens on a written break draws the divider in
              // place of the message: the break itself has nothing to read, so
              // it would otherwise show as an empty card with an avatar.
              <div className="chapter-divider" data-chapter-start={chapter.index} data-msg-id={chapter.isBreak && msg.id === chapter.msgId ? msg.id : undefined}>
                <span className="chapter-num">CHAPTER {chapter.index + 1}</span>
                <span className="chapter-title">{chapter.title}</span>
              </div>
            )}
            {chapter && chapter.isBreak && msg.id === chapter.msgId ? null : <Message
              msg={msg}
              char={msg.role === 'assistant' && msg.charId ? (members?.find(m => m.id === msg.charId) || char) : char}
              settings={settings}
              // Only the newest assistant reply animates its typewriter and
              // shows live choice buttons; older boxes render instant and inert
              // so the whole history doesn't re-type on load/resize and you
              // can't click choices from ten turns ago.
              isLatest={msg.id === lastAssistantId}
              isStreaming={msg.id === streamingId} grouped={grouped}
              onDelete={deleteMessage} onCopy={() => ctx.addToast('Copied', 'success')}
              onRegen={() => regenerate(null)}
              onRegenGuided={() => setRegenModal({ open: true })}
              onEdit={editAndResend} onInPlace={editInPlace} onBranch={navigateBranch} onPin={togglePin}
              onChoice={sendChoice}
              onResizeTextbox={resizeTextbox}
              onFix={() => ctx.openModal('settings')}
              onAssist={pickMessageTarget}
              onVary={varyMessage}
              onUndoSummary={undoSummary}
              present={present}
              mobile={!!ctx.isMobile}
            />}
            </React.Fragment>
            );
          })}
        </div>
        {/* G18: the assist sidebar — docked beside the transcript, live streaming,
            and showing every suggestion as a green/red diff before it lands. */}
        {assistOpen && (
          <aside className="assist-side" aria-label="AI assist">
            <div className="assist-side-head">
              <span className="assist-side-title">✦ ASSIST</span>
              {assistReview && <span className="assist-side-count">{assistReview.variants.length} VAR</span>}
              {aiAssisting && <span className="assist-side-count">{assistLive?.text ? 'WRITING' : 'THINKING'}</span>}
              <button className="btn-icon" style={{ marginLeft: 'auto', width: 22, height: 22, fontSize: 16 }}
                title="Close assist (Ctrl+.)" onClick={() => setAssistOpen(false)}>×</button>
            </div>
            <div className="assist-side-modes">
              {[['write', 'WRITE'], ['enhance', 'ENHANCE'], ['continue', 'CONTINUE'], ['impersonate', 'IMPERSONATE']].map(([m, label]) => (
                <button key={m} type="button" className={`assist-mode${assistMode === m ? ' active' : ''}`}
                  title={ASSIST_MODE_HINTS[m]}
                  onClick={() => { setAssistMode(m); if (m !== 'enhance') setMsgTarget(null); }}>{label}</button>
              ))}
            </div>
            {msgTarget && (
              <div className="assist-target">
                <span className="assist-target-label">ON {msgTarget.author.toUpperCase()}</span>
                <span className="assist-target-kind">{msgTarget.selected ? 'SELECTED TEXT' : 'WHOLE MESSAGE'}</span>
                <button className="btn-icon" style={{ width: 18, height: 18, fontSize: 13, marginLeft: 'auto' }}
                  title="Work on the composer again"
                  onClick={() => { setMsgTarget(null); setAssistReview(r => (r && r.target ? null : r)); }}>×</button>
              </div>
            )}
            <div className="assist-stage">
              {assistLive ? (
                <>
                  <div className="assist-stage-label">
                    <span className="assist-live-dot" />
                    {assistLive.text ? 'WRITING' : 'THINKING'}
                    <span className="assist-stage-hint">{ASSIST_MODE_HINTS[assistMode]}</span>
                  </div>
                  {assistLive.text
                    ? <AssistDiffView base={assistLive.base} next={assistLive.text} />
                    : <div className="assist-thinking">
                        <div className="typing" style={{ gap: 3 }}><div className="typing-dot" /><div className="typing-dot" /><div className="typing-dot" /></div>
                        Reading the scene…
                      </div>}
                </>
              ) : assistError ? (
                <div className="assist-failure" role="status">
                  <div className="assist-failure-head">
                    <span className="assist-failure-kind">{ASSIST_FAIL_LABELS[assistError.kind] || 'FAILED'}</span>
                    <span className="assist-failure-msg">{assistError.message}</span>
                  </div>
                  {assistError.hint && <div className="assist-failure-hint">{assistError.hint}</div>}
                  <div className="assist-review-actions">
                    {assistError.retryable && (
                      <button className="btn-primary btn-sm" onClick={retryAssistFailure} disabled={!!aiAssisting || generating}>RETRY</button>
                    )}
                    {assistError.fixes && (
                      <button className="btn-secondary btn-sm" onClick={() => ctx.openModal('settings')}>OPEN SETTINGS</button>
                    )}
                    <button className="btn-secondary btn-sm" onClick={() => setAssistError(null)}>DISMISS</button>
                  </div>
                </div>
              ) : assistReview ? (
                <div className="assist-review">
                  <div className="assist-review-head">
                    <span className="assist-review-label">
                      ✦ {assistReview.mode === 'vary'
                        ? `${msgVaryAction(assistReview.action)?.label || 'VARIATION'} · VARIATION`
                        : assistReview.mode === 'write' ? 'WRITE FOR ME'
                        : assistReview.mode === 'enhance'
                          ? (assistReview.target
                            ? (assistReview.scope?.scoped ? 'REWRITTEN PASSAGE' : 'REWRITTEN MESSAGE')
                            : (assistReview.scope?.scoped ? 'ENHANCED FRAGMENT' : 'ENHANCED DRAFT'))
                          : 'IMPERSONATION'}
                    </span>
                    <span className="assist-review-count">{assistReview.index + 1}/{assistReview.variants.length}</span>
                    <button className="btn-icon" style={{ width: 20, height: 20, fontSize: 15 }} title="Previous variant"
                      disabled={assistReview.variants.length < 2}
                      onClick={() => setAssistReview(r => assistReviewCycle(r, -1))}>‹</button>
                    <button className="btn-icon" style={{ width: 20, height: 20, fontSize: 15 }} title="Next variant"
                      disabled={assistReview.variants.length < 2}
                      onClick={() => setAssistReview(r => assistReviewCycle(r, 1))}>›</button>
                  </div>
                  <AssistDiffView
                    base={assistReview.original}
                    next={assistScopeSplice(assistReview.original, assistReview.scope, assistReviewText(assistReview)).value}
                  />
                  <div className="assist-review-actions">
                    <button className="btn-primary btn-sm" onClick={acceptAssist}>
                      {assistReview.branch ? 'ADD VARIATION · CTRL+↵'
                        : assistReview.target ? (assistReview.scope?.scoped ? 'REPLACE IN MESSAGE · CTRL+↵' : 'UPDATE MESSAGE · CTRL+↵')
                        : assistReview.scope?.scoped ? 'REPLACE FRAGMENT · CTRL+↵' : 'ACCEPT · CTRL+↵'}
                    </button>
                    <button className="btn-secondary btn-sm" onClick={retryAssist} disabled={!!aiAssisting || generating}>
                      {aiAssisting ? '⟳ GENERATING…' : 'TRY AGAIN'}
                    </button>
                    <button className="btn-secondary btn-sm" onClick={() => setAssistReview(null)}>KEEP ORIGINAL</button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="assist-stage-label">NO SUGGESTION YET<span className="assist-stage-hint">{ASSIST_MODE_HINTS[assistMode]}</span></div>
                  {assistSource.trim()
                    ? <div className="assist-draft"><span className="assist-draft-label">{msgTarget ? msgTarget.author.toUpperCase() : 'YOUR DRAFT'}</span>{assistSource}</div>
                    : <div className="assist-side-empty">Pick a length and an optional direction, then run. The suggestion streams in here as green additions and red removals, so you can read the change before it touches your draft.</div>}
                </>
              )}
            </div>
            <div className="assist-side-controls">
              <div className="assist-ctl-row">
                <span className="assist-ctl-label">LENGTH</span>
                <div className="assist-seg">
                  {[['short', 'SHORT'], ['medium', 'MED'], ['long', 'LONG']].map(([v, l]) => (
                    <button key={v} type="button" className={`assist-seg-btn${assistLen === v ? ' active' : ''}`} onClick={() => setAssistLen(v)}>{l}</button>
                  ))}
                </div>
              </div>
              {assistMode === 'enhance' && (
                <div className="assist-ctl-row assist-ctl-wrap">
                  <span className="assist-ctl-label">TONE</span>
                  <div className="assist-chips">
                    {assistTonePresets().map(p => (
                      <button key={p.id} type="button" title={p.hint}
                        className={`assist-chip${assistTone === p.id ? ' active' : ''}`}
                        onClick={() => setAssistTone(t => t === p.id ? '' : p.id)}>{p.label.toUpperCase()}</button>
                    ))}
                  </div>
                </div>
              )}
              <textarea
                className="assist-dir"
                value={assistDir}
                onChange={e => setAssistDir(e.target.value)}
                onKeyDown={e => {
                  if (e.ctrlKey && e.key === 'Enter' && !aiAssisting && !generating) {
                    e.preventDefault();
                    assist(assistMode, { direction: assistDir, length: assistLen, tone: assistTone });
                  }
                }}
                placeholder={assistMode === 'enhance' ? 'e.g. more tension, darker tone, add body language…' : assistMode === 'continue' ? 'e.g. escalate, introduce a twist, slow it down…' : 'e.g. flirtatious, suspicious, change the subject to…'}
              />
              <button className="btn-primary assist-run"
                onClick={() => aiAssisting ? stopAssist() : assist(assistMode, { direction: assistDir, length: assistLen, tone: assistTone })}>
                {aiAssisting ? '■ STOP (KEEPS PARTIAL)' : `RUN ${assistMode.toUpperCase()} →`}
              </button>
              <div className="assist-side-foot">
                {assistStyleFor(char, settings).source === 'character' && <span className="assist-style-src" title="This character carries its own style, which overrides Settings → AI Assist.">VOICE: CARD</span>}
                {assistMode === 'enhance' ? 'With text selected, only that part is rewritten.' : 'Ctrl+↵ runs · Ctrl+. opens this panel'}
              </div>
            </div>
          </aside>
        )}
        {showVarPanel && (
          <VariationsPanel messages={messages} char={char} settings={settings} onClose={() => setShowVarPanel(false)} onUse={useVariation} addToast={ctx.addToast} />
        )}
      </div>

      {/* G19: a selection inside a message can become the assist's source. */}
      {selBar && (
        <button
          type="button" className="assist-sel-btn"
          style={{ left: selBar.x, top: selBar.y }}
          onMouseDown={e => e.preventDefault()}
          onClick={() => pickMessageTarget(selBar.msgId, selBar.text)}
          title="Rewrite this selection as a green/red diff"
        >✦ ASSIST SELECTION</button>
      )}

      {/* F7: scene map — one entry per spoken beat and scene break */}
      {sceneMapOpen && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setSceneMapOpen(false)}>
          <div className="modal" style={{ maxWidth: 580, width: '92vw' }} role="dialog" aria-modal="true" aria-label="Scene map">
            <div className="modal-header">
              <span className="modal-title">SCENE MAP</span>
              <button className="modal-close" onClick={() => setSceneMapOpen(false)}>×</button>
            </div>
            <div className="modal-body chat-tool-body">
              {sceneList.length === 0 && <div className="chat-tool-muted">No spoken beats yet — the map fills in as the scene is played.</div>}
              {sceneList.map((b, i) => (
                <button key={`${b.msgId}-${i}`} type="button" className="scene-row" onClick={() => jumpToMessage(b.msgId)}>
                  <span className="scene-kind">{b.kind === 'break' ? '—' : '“'}</span>
                  <span className="scene-text">{b.kind === 'break' ? 'scene break' : b.text}</span>
                  {(b.who || (b.charId ? memberName(b.charId) : '')) && <span className="scene-who">{b.who || memberName(b.charId)}</span>}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* G17: the per-chat facts ledger */}
      {factsOpen && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setFactsOpen(false)}>
          <div className="modal" style={{ maxWidth: 560, width: '92vw' }} role="dialog" aria-modal="true" aria-label="Chat facts">
            <div className="modal-header">
              <span className="modal-title">CHAT FACTS</span>
              <button className="modal-close" onClick={() => setFactsOpen(false)}>×</button>
            </div>
            <div className="modal-body chat-tool-body">
              <div className="chat-tool-muted">What this story must not forget — a scar, a promise, a name. These go to the model with every reply and into the story-so-far recap.</div>
              <div className="fact-add">
                <input
                  className="form-input"
                  placeholder="e.g. Mira has a burn across her left hand"
                  value={factDraft}
                  onChange={e => setFactDraft(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addFactNow(); } }}
                />
                <button className="btn-primary btn-sm" onClick={addFactNow} disabled={!factDraft.trim()}>ADD</button>
              </div>
              {facts.length === 0 && <div className="chat-tool-muted">No facts recorded yet.</div>}
              <div className="fact-list">
                {facts.map(f => (
                  <div key={f.id} className="fact-row">
                    {editingFact?.id === f.id ? (
                      <>
                        <textarea
                          className="form-textarea" rows={2} autoFocus value={editingFact.text}
                          onChange={e => setEditingFact({ ...editingFact, text: e.target.value })}
                          onKeyDown={e => {
                            if (e.key === 'Escape') setEditingFact(null);
                            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveFactEdit(); }
                          }}
                        />
                        <div className="fact-actions">
                          <button className="btn-secondary btn-sm" onClick={() => setEditingFact(null)}>CANCEL</button>
                          <button className="btn-primary btn-sm" onClick={saveFactEdit}>SAVE</button>
                        </div>
                      </>
                    ) : (
                      <>
                        <button type="button" className="fact-text" onClick={() => setEditingFact({ id: f.id, text: f.text })} title="Click to edit">{f.text}</button>
                        <div className="fact-actions">
                          <button className="btn-secondary btn-sm" onClick={() => setEditingFact({ id: f.id, text: f.text })}>EDIT</button>
                          <button className="btn-secondary btn-sm" onClick={() => removeFactNow(f.id)} title="Delete this fact">DELETE</button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* G16: chapters + story so far */}
      {chaptersOpen && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setChaptersOpen(false)}>
          <div className="modal" style={{ maxWidth: 620, width: '92vw' }} role="dialog" aria-modal="true" aria-label="Chapters">
            <div className="modal-header">
              <span className="modal-title">CHAPTERS</span>
              <button className="modal-close" onClick={() => setChaptersOpen(false)}>×</button>
            </div>
            <div className="modal-body chat-tool-body">
              {chapters.length === 0 && <div className="chat-tool-muted">Nothing played yet — chapters appear as the story goes.</div>}
              {chapters.length > 1 && (
                <div className="chapter-list">
                  {chapters.map(c => (
                    <div key={c.index} className={`chapter-row${c.index === currentChapter ? ' current' : ''}`}>
                      <button type="button" className="chapter-jump" onClick={() => jumpToMessage(c.msgId)} title="Jump to the start of this chapter">
                        <span className="chapter-row-num">{String(c.index + 1).padStart(2, '0')}</span>
                        <span className="chapter-row-title">{c.title}</span>
                        <span className="chapter-row-meta">{c.count} msg{c.count === 1 ? '' : 's'}{c.at ? ` · ${formatTime(c.at)}` : ''}</span>
                      </button>
                      <button className="btn-secondary btn-sm" onClick={() => runStorySoFar(c.index)} disabled={story?.busy} title="Recap the story up to the end of this chapter">RECAP</button>
                    </div>
                  ))}
                </div>
              )}
              {chapters.length === 1 && (
                <div className="chat-tool-muted">One chapter so far — a scene break (---) or every {window.CHAPTER_TURNS || 12} turns starts a new one.</div>
              )}
              {chapters.length > 0 && (
                <div className="chapter-story">
                  <div className="chapter-story-head">
                    <span className="chat-tool-label">STORY SO FAR</span>
                    <button className="btn-primary btn-sm" onClick={() => runStorySoFar(null)} disabled={story?.busy}>{story?.busy ? 'WRITING…' : 'RECAP WHOLE CHAT'}</button>
                  </div>
                  {story?.error && (
                    <div className="chat-tool-error">
                      <span>{story.error}</span>
                      <button className="btn-secondary btn-sm" onClick={() => runStorySoFar(null)}>RETRY</button>
                    </div>
                  )}
                  {story?.text && (
                    <>
                      <div className="chat-tool-muted">{story.scope ? `Up to the end of “${story.scope}”.` : 'Everything played, in one recap.'}</div>
                      <textarea className="form-textarea" rows={7} readOnly value={story.text} />
                      <div className="chapter-story-actions">
                        <button className="btn-secondary btn-sm" onClick={() => { navigator.clipboard?.writeText(story.text); ctx.addToast('Recap copied', 'success'); }}>COPY</button>
                        <button className="btn-secondary btn-sm" onClick={() => { updateInput(story.text); setChaptersOpen(false); ctx.addToast('Recap put in the composer', 'success'); }}>PUT IN COMPOSER</button>
                      </div>
                    </>
                  )}
                  {!story && <div className="chat-tool-muted">What has happened and what is still hanging — so you can pick the scene back up, or hand it to the model as context.</div>}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* F5: turn the played scene back into card text */}
      {distill && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setDistill(null)}>
          <div className="modal" style={{ maxWidth: 620, width: '92vw' }} role="dialog" aria-modal="true" aria-label="Card from chat">
            <div className="modal-header">
              <span className="modal-title">CARD FROM THIS CHAT</span>
              <button className="modal-close" onClick={() => setDistill(null)}>×</button>
            </div>
            <div className="modal-body chat-tool-body">
              <div className="chat-tool-muted">Write this scene back into the card, so it plays the way it has been playing.</div>
              {distill.busy && <div className="chat-tool-muted">Reading the scene…</div>}
              {distill.error && (
                <div className="chat-tool-error">
                  <span>{distill.error}</span>
                  <button className="btn-secondary btn-sm" onClick={runDistill}>RETRY</button>
                </div>
              )}
              {Object.entries(distill.fields || {}).filter(([, v]) => v).map(([k, v]) => (
                <div key={k} className="chat-tool-block">
                  <div className="chat-tool-label">{k.replace(/([A-Z])/g, ' $1').toUpperCase()}</div>
                  <textarea className="form-textarea" rows={4} readOnly value={v} />
                  <button className="btn-primary btn-sm" onClick={() => applyDistilled(k)}>APPLY TO CARD</button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* F2: voice drift check */}
      {voiceCheck && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setVoiceCheck(null)}>
          <div className="modal" style={{ maxWidth: 580, width: '92vw' }} role="dialog" aria-modal="true" aria-label="Voice check">
            <div className="modal-header">
              <span className="modal-title">VOICE CHECK</span>
              <button className="modal-close" onClick={() => setVoiceCheck(null)}>×</button>
            </div>
            <div className="modal-body chat-tool-body">
              <div className="chat-tool-muted">Reads the last beat of the scene against {char.name}'s card.</div>
              {voiceCheck.busy && <div className="chat-tool-muted">Checking the scene…</div>}
              {voiceCheck.error && (
                <div className="chat-tool-error">
                  <span>{voiceCheck.error}</span>
                  <button className="btn-secondary btn-sm" onClick={runVoiceCheck}>RETRY</button>
                </div>
              )}
              {!voiceCheck.busy && !voiceCheck.error && voiceCheck.findings.length === 0 && (
                <div className="chat-tool-muted">No drift found — the voice holds.</div>
              )}
              {voiceCheck.findings.map((f, i) => (
                <div key={i} className="chat-tool-found">
                  <span className={`chat-tool-sev ${f.severity}`}>{f.severity.toUpperCase()}</span>
                  <div>
                    <div>{f.problem}</div>
                    {f.quote && <div className="chat-tool-quote">{f.quote}</div>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Input */}
      <div className={`input-area${toolsOpen ? ' tools-open' : ''}`}
        onDragOver={e => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); }}
        onDrop={e => { if (e.dataTransfer?.files?.length) { e.preventDefault(); addImages(e.dataTransfer.files); } }}>
        {char.isGroup && members?.length > 0 && (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '7px 16px 0', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 9, color: 'var(--text3)', letterSpacing: '0.12em', flexShrink: 0 }}>SPEAK ▸</span>
            {char.director && <span style={{ fontSize: 9, color: 'var(--accent)', letterSpacing: '0.1em' }}>DIRECTOR</span>}
            {normalizeGroupReplies(char.groupReplies) > 1 && <span style={{ fontSize: 9, color: 'var(--accent2)', letterSpacing: '0.1em' }}>×{normalizeGroupReplies(char.groupReplies)}</span>}
            {members.map(m => (
              <button
                key={m.id} className="btn-secondary btn-sm" disabled={generating}
                style={{ opacity: generating ? 0.5 : 1 }}
                title={`${m.name} replies now (no user message)`}
                onClick={() => generateAs(m, messages)}
              >{m.name.toUpperCase()}</button>
            ))}
          </div>
        )}
        <div className="input-statusbar">
          <div className="input-meta">
            <span
              className="token-count"
              title={`${usageInfo.exact ? 'Reported by the provider for the latest reply' : 'Estimated at 4 characters per token'} · context window ${contextLength.toLocaleString()}`}
            >
              {usageInfo.exact ? '' : '~'}{totalTokens.toLocaleString()} tkns
            </span>
            {inputVal.trim() && <span style={{ color: 'var(--text3)' }}>· {inputVal.trim().split(/\s+/).length}w</span>}
            <span style={{ color: 'var(--text3)' }}>|</span>
            <span>{providerProfile(settings).model.replace(/^claude-/, '').replace(/-20\d{6}$/, '')}</span>
            <span style={{ color: 'var(--text3)' }}>|</span>
            {/* Persona switcher */}
            <div style={{ position: 'relative' }}>
              <button
                onClick={() => setShowPersonaSwitcher(v => !v)}
                style={{ display: 'flex', alignItems: 'center', gap: 5, background: 'transparent', border: '1px solid var(--border2)', padding: '2px 7px 2px 4px', cursor: 'pointer', fontSize: 10, color: 'var(--text2)', fontFamily: 'var(--font)' }}
                title="Switch persona"
              >
                <UserAvatar persona={activePersona} size={16} />
                <span>{activePersona?.name || 'You'}</span>
                <span style={{ color: 'var(--text3)', fontSize: 8 }}>▾</span>
              </button>
              {showPersonaSwitcher && (
                <div style={{ position: 'absolute', bottom: '100%', left: 0, marginBottom: 4, background: 'var(--surface)', border: '1px solid var(--border3)', minWidth: 180, zIndex: 100, boxShadow: '0 8px 24px rgba(0,0,0,0.5)' }}>
                  {personas.map(p => (
                    <div
                      key={p.id}
                      onClick={() => { if (char) S.setChatPersonaId(char.id, p.id); else ctx.setActivePersonaId(p.id); setShowPersonaSwitcher(false); }}
                      style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', cursor: 'pointer', background: p.id === ctx.activePersonaId ? 'var(--surface3)' : 'transparent', borderLeft: p.id === ctx.activePersonaId ? '2px solid var(--accent)' : '2px solid transparent' }}
                      onMouseEnter={e => e.currentTarget.style.background = 'var(--surface2)'}
                      onMouseLeave={e => e.currentTarget.style.background = p.id === ctx.activePersonaId ? 'var(--surface3)' : 'transparent'}
                    >
                      <UserAvatar persona={p} size={24} />
                      <div>
                        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text)' }}>{p.name}</div>
                        {p.description && <div style={{ fontSize: 10, color: 'var(--text3)', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.description}</div>}
                      </div>
                      {p.id === (chatPersonaId || ctx.activePersonaId) && <span style={{ marginLeft: 'auto', color: 'var(--accent)', fontSize: 10 }}>✓</span>}
                    </div>
                  ))}
                  <div style={{ display: 'flex', gap: 10, borderTop: '1px solid var(--border2)', padding: '6px 10px' }}>
                    {chatPersonaId && (
                      <button
                        onClick={() => { S.setChatPersonaId(char.id, ''); setShowPersonaSwitcher(false); }}
                        style={{ fontSize: 10, color: 'var(--text2)', fontFamily: 'var(--font)', letterSpacing: '0.06em', cursor: 'pointer' }}
                      >USE GLOBAL</button>
                    )}
                    <button
                      onClick={() => { ctx.setActivePersonaId(activePersona?.id || 'default'); setShowPersonaSwitcher(false); ctx.addToast(`Global persona is now ${activePersona?.name || 'You'}`, 'success'); }}
                      style={{ fontSize: 10, color: 'var(--text3)', fontFamily: 'var(--font)', letterSpacing: '0.06em', cursor: 'pointer' }}
                    >SET AS GLOBAL</button>
                    <button
                      onClick={() => { ctx.openModal('personas'); setShowPersonaSwitcher(false); }}
                      style={{ fontSize: 10, color: 'var(--accent2)', fontFamily: 'var(--font)', letterSpacing: '0.06em', cursor: 'pointer' }}
                    >MANAGE PERSONAS →</button>
                  </div>
                </div>
              )}
            </div>
            <span style={{ color: 'var(--text3)' }}>|</span>
            <div className="temp-presets">
              {[['precise','PRECISE'],['balanced','BALANCED'],['creative','CREATIVE']].map(([v,l]) => (
                <button key={v} className={`temp-preset${tempPreset===v?' active':''}`} onClick={() => setTempPreset(v)} title={v==='precise'?'Temp: 0.3':v==='balanced'?'Temp: 0.7':'Temp: 1.0'}>{l}</button>
              ))}
            </div>
            <span style={{ color: 'var(--text3)' }}>|</span>
            <span style={{ color: 'var(--text3)', fontSize: 9 }}>REPLY</span>
            <div className="temp-presets">
              {[['auto','AUTO'],['short','S'],['medium','M'],['long','L']].map(([v,l]) => (
                <button key={v} className={`temp-preset${replyLen===v?' active':''}`} onClick={() => setReplyLen(v)} title={`AI reply length: ${v}`}>{l}</button>
              ))}
            </div>
          </div>
          <div className="input-actions-row">
            <button className="btn-icon" style={{ width: 26, height: 26 }} title="Send as Narrator — scene-setting in third person" onClick={sendAsNarrator} disabled={!inputVal.trim() || generating}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M3 12L9 6V10H21V14H9V18L3 12Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" transform="rotate(180 12 12)"/></svg>
            </button>
            {!char.isGroup && messages.some(m => m.role === 'assistant') && (
              <button className="btn-icon" style={{ width: 26, height: 26 }} title="Continue the scene without sending a message" onClick={continueStory} disabled={generating}>
                <span style={{ fontSize: 10 }}>▶</span>
              </button>
            )}
            <button className="btn-icon" style={{ width: 26, height: 26 }} title="Summarize old messages to save context" onClick={summarizeContext} disabled={messages.length < 8 || generating}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M3 6H21M3 12H15M3 18H21" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
            </button>
            <button className="btn-icon" style={{ width: 26, height: 26 }} title='Format dialogue "quotes"' onClick={() => {
              if (inputRef.current?.value) {
                const v = inputRef.current.value.replace(/(?<!")\"([^\"]+)\"/g, '\u201c$1\u201d');
                updateInput(v);
              }
            }}><span style={{ fontSize: 13, fontWeight: 700 }}>"</span></button>
            <button className="btn-icon" style={{ width: 26, height: 26 }} title="Take a photo" onClick={() => cameraRef.current?.click()}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M4 8H7L9 5H15L17 8H20V19H4V8Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/><circle cx="12" cy="13" r="3.5" stroke="currentColor" strokeWidth="2"/></svg>
            </button>
            <button className="btn-icon" style={{ width: 26, height: 26 }} title="Clear chat" onClick={() => { if (window.confirm('Clear all messages? The chat is kept in Trash for 30 days.')) { S.snapshotNow(`before clearing ${char.name}'s chat`); S.addTrash({ type: 'chat', charId: char.id, characterName: char.name, chat: S.chat(char.id) }); setMessages([]); S.saveChat(char.id, []); } }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M3 6H21M8 6V4C8 2.9 8.9 2 10 2H14C15.1 2 16 2.9 16 4V6M19 6V20C19 21.1 18.1 22 17 22H7C5.9 22 5 21.1 5 20V6H19Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
            </button>
          </div>
        </div>
        {pendingImages.length > 0 && (
          <div className="image-preview-bar" style={{ flexWrap: 'wrap' }}>
            {pendingImages.map((img, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <img src={img.previewUrl} alt={img.name} />
                <button className="btn-icon danger" title={`Remove ${img.name}`} style={{ width: 22, height: 22, fontSize: 16 }} onClick={() => setPendingImages(prev => prev.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
            <div className="img-info">
              <div style={{ fontSize: 11, color: 'var(--text)' }}>{pendingImages.length} image{pendingImages.length === 1 ? '' : 's'}</div>
              <div style={{ fontSize: 10, color: 'var(--text3)' }}>Will be sent with next message</div>
            </div>
          </div>
        )}
        {/* F3: how the draft will read once sent — the same beat renderer, so
            a wall of text that will split into speech and action shows up now. */}
        {showBeats && inputVal.trim() && (
          <div className="composer-beats" aria-label="Draft beat preview">
            <div className="composer-beats-label">BEAT PREVIEW</div>
            <div className="composer-beats-body" dangerouslySetInnerHTML={{ __html: renderChatMarkdown(inputVal) }} />
          </div>
        )}
        {/* Formatting toolbar */}
        <div className="fmt-bar">
          <button type="button" className="fmt-btn" title="Bold (**text**)" onClick={() => fmtWrap('**', 'bold')}>
            <span style={{ fontWeight: 800 }}>B</span>
          </button>
          <button type="button" className="fmt-btn" title="Italic (*text*)" onClick={() => fmtWrap('*', 'italic')}>
            <span style={{ fontStyle: 'italic', fontFamily: 'Georgia, serif' }}>I</span>
          </button>
          <button type="button" className="fmt-btn" title="Say it — wrap the selection in dialogue quotes" onClick={fmtSay}>
            <span style={{ fontSize: 12, fontWeight: 700 }}>“”</span>
          </button>
          <button type="button" className="fmt-btn" title="An action beat (*she looks away*)" onClick={fmtBeat}>
            <span style={{ fontStyle: 'italic', fontSize: 12, fontWeight: 700 }}>*a*</span>
          </button>
          <button type="button" className={`fmt-btn${showBeats ? ' active' : ''}`} title="Preview how this draft reads as dialogue, action and prose" onClick={() => setShowBeats(v => !v)}>
            <span style={{ fontSize: 12 }}>◑</span>
          </button>
          <button type="button" className="fmt-btn" title="Underline (__text__)" onClick={() => fmtWrap('__', 'underline')}>
            <span style={{ textDecoration: 'underline', textUnderlineOffset: 2 }}>U</span>
          </button>
          <button type="button" className="fmt-btn" title="Strikethrough (~~text~~)" onClick={() => fmtWrap('~~', 'struck')}>
            <span style={{ textDecoration: 'line-through' }}>S</span>
          </button>
          <button type="button" className="fmt-btn" title="Inline code (`text`)" onClick={() => fmtWrap('`', 'code')}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M9 7L4 12L9 17M15 7L20 12L15 17" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
          </button>

          <span className="fmt-sep" />

          <button type="button" className="fmt-btn" title="Heading (# text)" onClick={() => fmtPrefix(() => '# ')}>
            <span style={{ fontWeight: 800 }}>H</span>
          </button>
          <button type="button" className="fmt-btn" title="Quote (&gt; text)" onClick={() => fmtPrefix(() => '> ')}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M5 5V19M10 8H19M10 12H19M10 16H16" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
          </button>
          <button type="button" className="fmt-btn" title="Bullet list (- text)" onClick={() => fmtPrefix(() => '- ')}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M9 6H20M9 12H20M9 18H20" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><rect x="3" y="5" width="2.5" height="2.5" fill="currentColor"/><rect x="3" y="11" width="2.5" height="2.5" fill="currentColor"/><rect x="3" y="17" width="2.5" height="2.5" fill="currentColor"/></svg>
          </button>
          <button type="button" className="fmt-btn" title="Numbered list (1. text)" onClick={() => fmtPrefix(i => `${i + 1}. `)}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M9 6H20M9 12H20M9 18H20" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><text x="2" y="8" fontSize="7" fill="currentColor" fontFamily="monospace">1</text><text x="2" y="14.5" fontSize="7" fill="currentColor" fontFamily="monospace">2</text><text x="2" y="21" fontSize="7" fill="currentColor" fontFamily="monospace">3</text></svg>
          </button>
          <button type="button" className="fmt-btn" title="Divider (---)" onClick={() => {
            const ta = inputRef.current;
            if (!ta) return;
            const val = ta.value, c = ta.selectionStart;
            const ins = (c > 0 && val[c - 1] !== '\n' ? '\n' : '') + '---\n';
            applyToInput(val.slice(0, c) + ins + val.slice(c), c + ins.length, c + ins.length);
          }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M3 12H21" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
          </button>

          <span className="fmt-sep" />

          {[
            ['left',    'Align left',    'M4 6H20M4 12H14M4 18H18'],
            ['center',  'Align center',  'M4 6H20M7 12H17M5 18H19'],
            ['right',   'Align right',   'M4 6H20M10 12H20M6 18H20'],
            ['justify', 'Justify',       'M4 6H20M4 12H20M4 18H20'],
          ].map(([mode, label, d]) => (
            <button
              key={mode} type="button" className="fmt-btn"
              title={`${label} — wraps the line in a :::${mode} block`}
              onClick={() => fmtAlign(mode)}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d={d} stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
            </button>
          ))}
        </div>

        <div className="input-main">
          {/* Assist buttons */}
          <div className="assist-col" style={{ display: 'flex', flexDirection: 'column', gap: 3, flexShrink: 0, position: 'relative' }}>
            {[
              ['write',       <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 20H21" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M16.5 3.5L20.5 7.5L9 19L4 20L5 15L16.5 3.5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/></svg>,  'Write for me',  'Generate a message for you'],
              ['enhance',     <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 3L13.5 9.5L20 11L13.5 12.5L12 19L10.5 12.5L4 11L10.5 9.5L12 3Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/></svg>, 'Enhance draft', 'Improve what you\'ve typed'],
              ['continue',    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M5 12H19M13 6L19 12L13 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>,      'Continue',      'AI continues its last message'],
              ['impersonate', <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="8" r="4" stroke="currentColor" strokeWidth="2"/><path d="M4 21C4 17 7.6 15 12 15C16.4 15 20 17 20 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>, 'Impersonate',   'AI writes as your persona'],
            ].map(([mode, icon, label, tip]) => (
              <button
                key={mode}
                title={`${label} — ${tip}\nClick for options · Slash: /${mode.slice(0,1)} + Tab`}
                onClick={() => { setAssistOpen(true); setAssistMode(mode); setToolsOpen(false); }}
                disabled={!!aiAssisting || generating}
                style={{
                  width: 36, height: 36,
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                  background: (aiAssisting === mode || (assistOpen && assistMode === mode)) ? 'var(--accent3)' : 'var(--surface2)',
                  border: `1px solid ${(aiAssisting === mode || (assistOpen && assistMode === mode)) ? 'var(--accent3)' : 'var(--border2)'}`,
                  color: (aiAssisting === mode || (assistOpen && assistMode === mode)) ? 'var(--accent)' : 'var(--text3)',
                  fontSize: 14, cursor: aiAssisting || generating ? 'not-allowed' : 'pointer',
                  opacity: aiAssisting && aiAssisting !== mode ? 0.4 : 1,
                  transition: 'all 0.1s', fontFamily: 'var(--font)',
                  gap: 1,
                }}
                onMouseEnter={e => { if (!aiAssisting && !generating && !(assistOpen && assistMode === mode)) { e.currentTarget.style.color = 'var(--accent)'; e.currentTarget.style.borderColor = 'var(--accent3)'; }}}
                onMouseLeave={e => { if (aiAssisting !== mode && !(assistOpen && assistMode === mode)) { e.currentTarget.style.color = 'var(--text3)'; e.currentTarget.style.borderColor = 'var(--border2)'; }}}
              >
                {aiAssisting === mode
                  ? <div className="typing" style={{ gap: 2 }}><div className="typing-dot"/><div className="typing-dot"/></div>
                  : <span>{icon}</span>
                }
                <span style={{ fontSize: 7, letterSpacing: '0.03em', lineHeight: 1, opacity: 0.85 }}>{label.split(' ')[0].toUpperCase()}</span>
              </button>
            ))}

          </div>
          <button
            type="button" className="btn-icon composer-attach" title="Attach images (or paste / drop them)"
            onClick={() => fileRef.current?.click()}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="18" height="18" stroke="currentColor" strokeWidth="2"/><circle cx="8.5" cy="8.5" r="1.5" fill="currentColor"/><path d="M21 15L16 10L5 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
          </button>
          <button
            type="button" className="composer-tools-btn" aria-expanded={toolsOpen}
            title={toolsOpen ? 'Hide tools' : 'Show tools'}
            onClick={() => setToolsOpen(v => !v)}
          >{toolsOpen ? '×' : '+'}</button>
          <div className="input-wrap">
            <textarea
              ref={inputRef} className="msg-input" rows={1}
              placeholder={window.matchMedia(PHONE_MQ).matches ? 'Message…' : window.matchMedia('(pointer: coarse)').matches ? `Message ${char.name}...` : `Message ${char.name}... (Ctrl+Enter to send)`}
              value={inputVal} onChange={handleInputChange}
              onPaste={e => {
                const files = Array.from(e.clipboardData?.files || []);
                if (files.some(f => f.type && f.type.startsWith('image/'))) { e.preventDefault(); addImages(files); }
              }}
              onKeyDown={e => {
                if (assistReview && e.ctrlKey && e.key === 'Enter') { e.preventDefault(); acceptAssist(); return; }
                if (assistReview && e.key === 'Escape') { e.preventDefault(); setAssistReview(null); return; }
                handleSlash(e);
                if (settings.sendOnEnter && e.key === 'Enter' && !e.shiftKey && !e.ctrlKey) { e.preventDefault(); sendMessage(); }
                else if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); sendMessage(); }
                else if (e.key === 'Escape' && generating) { e.preventDefault(); stopGeneration(); }
              }}
            />
            {inputVal && (
              <button type="button" className="input-clear-btn" title="Clear draft" onClick={() => {
                updateInput('');
                manualResized.current = false;
                requestAnimationFrame(() => { fitComposer(); inputRef.current?.focus(); });
              }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M6 6L18 18M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
              </button>
            )}
          </div>
          <button
            className="btn-send"
            onClick={generating ? stopGeneration : sendMessage}
            disabled={!generating && !inputVal.trim()}
            title={generating ? 'Stop generating (Esc)' : 'Send (Ctrl+Enter)'}
          >
            {generating
              ? <svg width="15" height="15" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" fill="currentColor" /></svg>
              : <svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M22 2L11 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M22 2L15 22L11 13L2 9L22 2Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
            }
          </button>
        </div>
      </div>

      <input ref={fileRef} type="file" accept="image/*" multiple className="sr-only" onChange={handleImgAttach} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="sr-only" onChange={handleImgAttach} />

      {/* Avatar / image lightbox */}
      {(avatarLightbox && char.avatar || lightboxSrc) && (
        <div onClick={() => { setAvatarLightbox(false); setLightboxSrc(null); }} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.9)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 5000, padding: 40 }}>
          <img src={lightboxSrc || char.avatar} alt={char.name} style={{ maxWidth: '90%', maxHeight: '90%', objectFit: 'contain', border: '1px solid var(--border3)' }} />
          <button className="btn-icon" style={{ position: 'absolute', top: 20, right: 20, width: 40, height: 40, fontSize: 24, color: '#fff' }} onClick={() => { setAvatarLightbox(false); setLightboxSrc(null); }}>×</button>
        </div>
      )}

      {/* Regen guided modal */}
      {regenModal.open && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setRegenModal({ open: false })}>
          <div className="modal" style={{ maxWidth: 440 }}>
            <div className="modal-header">
              <span className="modal-title">REGENERATE WITH DIRECTION</span>
              <button className="modal-close" onClick={() => setRegenModal({ open: false })}>×</button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: 12, color: 'var(--text2)', marginBottom: 12 }}>Tell the AI how to approach this response:</p>
              <textarea ref={regenInstrRef} autoFocus className="form-textarea" rows={3} placeholder="e.g. Make it more dramatic, be shorter, add more detail..."
                onKeyDown={e => { if (e.ctrlKey && e.key === 'Enter') { const v = regenInstrRef.current?.value?.trim(); setRegenModal({ open: false }); regenerate(v || null); } }}
              />
            </div>
            <div className="modal-footer">
              <button className="btn-secondary" onClick={() => setRegenModal({ open: false })}>CANCEL</button>
              <button className="btn-primary" onClick={() => { const v = regenInstrRef.current?.value?.trim(); setRegenModal({ open: false }); regenerate(v || null); }}>REGENERATE</button>
            </div>
          </div>
        </div>
      )}

      {/* Crop before an attachment joins the draft. Loaded after this file, so
          the component is read off window at render time rather than here. */}
      {cropJobs.length > 0 && window.ImageCropModal && (() => {
        const job = cropJobs[0];
        const next = () => setCropJobs(q => q.slice(1));
        return (
          <window.ImageCropModal
            src={job.src}
            title={cropJobs.length > 1 ? `CROP IMAGE (${cropJobs.length} LEFT)` : 'CROP IMAGE'}
            confirmLabel="CROP & ATTACH"
            onCancel={next}
            onSkip={() => { addPendingImage(job.src, job.name, job.type); next(); }}
            onConfirm={url => { addPendingImage(url, job.name, 'image/webp'); next(); }}
          />
        );
      })()}
    </div>
  );
}

Object.assign(window, { WelcomeScreen, ChatView, UserAvatar, AssistDiffView });
