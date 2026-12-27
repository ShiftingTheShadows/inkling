// hmm-buddy.jsx — Buddy: a separate GPT-style personal chatbot with its own
// chats, personality and long-term memories. It is not a character card and
// shares no chat with the roleplay side of the app.
//
// Like the character assist's "Chat it out" mode, Buddy can search the web
// (the 🌐 WEB toggle, remembered in settings), shows what it searched and
// which sources it read, and proposes edits in a fenced ```edit block that
// open as diffs with APPLY / ✎ EDIT / DISMISS before anything is saved. It
// also supports editing your own lines, retrying a reply, copy and delete.
//
// Buddy has the whole character library (see buddyTurn in hmm-utils): he reads
// and searches cards himself, @Name points him at one, and the changes he
// proposes to a card land only when you apply them.
const { useState, useEffect, useRef, useContext } = React;
const { AppCtx, S, genId, callAI, renderMarkdown, utilitySettings, AssistDiffView,
  buddyTurn, buddyMentionQuery, buddyMentionSuggest, parseBuddyReads, parseBuddyCardEdits, buddyApplyCardEdit, buddyUndoCardEdit,
  buddyMemoryTranscript, ASSIST_EDIT_LABELS, buddyMemoryPrompt, parseBuddyMemories, mergeBuddyMemories, buddyChatTitle,
  parseBuddyEdits, applyBuddyEdits, BUDDY_EDIT_LABELS, stripAssistEditStream,
  normalizeSearchEvent, searchEventEmpty, searchEventHasData, thinkingLabel } = window;

// Search + thinking trace under a Buddy reply: live while the request runs,
// then a collapsed list of the searches and the pages it read.
function BuddyTrace({ thinking = '', live = false, ms = 0, search, unsupported = false }) {
  const s = search || {};
  const hasSearch = !!(s.active || s.error || (s.queries?.length) || (s.sources?.length));
  if (!live && !thinking && !hasSearch) return null;
  const seconds = Math.max(0, Math.round((ms || 0) / 1000));
  const head = live
    ? `✦ ${thinking ? 'THINKING' : (s.active ? 'SEARCHING' : 'WORKING')} · ${seconds}s`
    : `✦ ${thinkingLabel(ms)}`;
  return (
    <details className={`assist-trace${live ? ' live' : ''}`} open={live || undefined}>
      <summary>
        <span className="assist-trace-label">{head}</span>
        {hasSearch && !s.active && (
          <span className="assist-trace-count">
            🌐 {s.queries.length} search{s.queries.length === 1 ? '' : 'es'}{s.sources.length ? ` · ${s.sources.length} source${s.sources.length === 1 ? '' : 's'}` : ''}
          </span>
        )}
      </summary>
      {thinking
        ? <div className="assist-trace-text">{thinking}</div>
        : (live && <div className="assist-trace-text muted">{s.doing || (unsupported ? 'this model does not share its reasoning' : 'thinking…')}</div>)}
      {s.error && <div className="assist-trace-note warn">🌐 search failed: {s.error}</div>}
      {s.queries?.length > 0 && (
        <div className="assist-trace-queries">{s.queries.map((q, i) => <span key={i}>“{q}”</span>)}</div>
      )}
      {s.sources?.length > 0 && (
        <ul className="assist-trace-sources">
          {s.sources.map(x => <li key={x.url}><a href={x.url} target="_blank" rel="noopener noreferrer">{x.title}</a></li>)}
        </ul>
      )}
    </details>
  );
}

const BUDDY_FIELD_VALUES = { remember: 'Remember', forget: 'Forget' };
// How many times one message may go back for more cards before answering.
const BUDDY_READ_ROUNDS = 3;

function BuddyView({ mobile, onMobilePane } = {}) {
  const ctx = useContext(AppCtx);
  const isMobile = !!(mobile || ctx.isMobile);
  const [pane, setPane] = useState('list');
  const [profile, setProfile] = useState(() => S.buddy());
  const [chats, setChats] = useState(() => S.buddyChats());
  const [activeId, setActiveId] = useState(() => {
    const list = S.buddyChats();
    const saved = S.buddyActiveChat();
    return list.some(c => c.id === saved) ? saved : (list[0]?.id || '');
  });
  const [input, setInput] = useState('');
  const [generating, setGenerating] = useState(false);
  const [streamingId, setStreamingId] = useState(null);
  const [panel, setPanel] = useState(null); // 'memory' | 'personality' | null
  const [memDraft, setMemDraft] = useState('');
  const [form, setForm] = useState(null); // draft copy of the profile while the personality panel is open
  // Web search toggle, remembered in settings like the character assist's.
  const [web, setWeb] = useState(() => !!ctx.settings.webSearch);
  // Live trace for the reply in flight.
  const [think, setThink] = useState('');
  const [thinkUnsupported, setThinkUnsupported] = useState(false);
  const [searchLive, setSearchLive] = useState(searchEventEmpty);
  const [elapsed, setElapsed] = useState(0);
  // Editing a message in place: { index, text } | null.
  const [editing, setEditing] = useState(null);
  // Correcting a proposed edit before it lands: { msgId, field, text } | null.
  const [editProp, setEditProp] = useState(null);

  const abortRef = useRef(null);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const chatsRef = useRef(chats);
  const profileRef = useRef(profile);
  const traceRef = useRef({ thinking: '', search: searchEventEmpty(), started: 0 });
  chatsRef.current = chats;
  profileRef.current = profile;

  const active = chats.find(c => c.id === activeId) || null;
  const messages = active?.messages || [];
  const buddyName = (profile.name || 'Buddy').trim() || 'Buddy';
  const chars = ctx.chars || [];
  const charsRef = useRef(chars);
  charsRef.current = chars;
  // The @mention being typed: { start, caret, query, pick } | null.
  const [mention, setMention] = useState(null);
  const suggestions = mention ? buddyMentionSuggest(chars, mention.query) : [];
  const trackMention = el => {
    const next = buddyMentionQuery(el.value, el.selectionStart ?? el.value.length);
    setMention(m => next && { ...next, pick: m && m.query === next.query ? m.pick : 0 });
  };
  const insertMention = card => {
    const head = `${input.slice(0, mention.start)}@${card.name} `;
    setInput(head + input.slice(mention.caret));
    setMention(null);
    setTimeout(() => { inputRef.current?.focus(); inputRef.current?.setSelectionRange(head.length, head.length); }, 0);
  };

  useEffect(() => {
    if (endRef.current) endRef.current.scrollTop = endRef.current.scrollHeight;
  }, [messages.length, streamingId, activeId]);

  // Tick the trace timer while a reply runs.
  useEffect(() => {
    if (!generating) return undefined;
    const t = setInterval(() => setElapsed(Date.now() - (traceRef.current.started || Date.now())), 500);
    return () => clearInterval(t);
  }, [generating]);

  // Esc stops a reply, matching the rest of the app.
  useEffect(() => {
    if (!generating) return undefined;
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); abortRef.current?.abort(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [generating]);

  const persistProfile = next => {
    const clean = { ...next, updatedAt: new Date().toISOString() };
    profileRef.current = clean;
    setProfile(clean);
    S.saveBuddy(clean);
  };

  const toggleWeb = () => setWeb(w => {
    const next = !w;
    ctx.saveSettings({ ...S.settings(), webSearch: next });
    return next;
  });

  // save=true writes to storage and schedules a sync push; streaming ticks pass
  // save=false so only the finished reply is written once.
  const updateChat = (id, patch, save = true) => {
    const list = chatsRef.current;
    const exists = list.some(c => c.id === id);
    const next = exists
      ? list.map(c => {
          if (c.id !== id) return c;
          const p = typeof patch === 'function' ? patch(c) : patch;
          return { ...c, ...p, updatedAt: new Date().toISOString() };
        })
      : list;
    chatsRef.current = next;
    setChats(next);
    if (save) S.saveBuddyChats(next);
    return next.find(c => c.id === id) || null;
  };

  const newChat = () => {
    const now = new Date().toISOString();
    const chat = { id: genId(), title: 'New chat', messages: [], createdAt: now, updatedAt: now };
    const next = [chat, ...chatsRef.current];
    chatsRef.current = next;
    setChats(next);
    S.saveBuddyChats(next);
    setActiveId(chat.id);
    S.setBuddyActiveChat(chat.id);
    setPanel(null);
    setInput('');
    if (isMobile) setPane('chat');
    setTimeout(() => inputRef.current?.focus(), 30);
  };

  const selectChat = id => {
    if (generating) abortRef.current?.abort();
    setActiveId(id);
    S.setBuddyActiveChat(id);
    setEditing(null);
    setEditProp(null);
    setMention(null);
    if (isMobile) setPane('chat');
  };

  const deleteChat = id => {
    if (!window.confirm('Delete this chat? This cannot be undone.')) return;
    if (streamingId && active?.id === id) abortRef.current?.abort();
    const next = chatsRef.current.filter(c => c.id !== id);
    chatsRef.current = next;
    setChats(next);
    S.saveBuddyChats(next);
    if (activeId === id) {
      const nextId = next[0]?.id || '';
      setActiveId(nextId);
      S.setBuddyActiveChat(nextId);
    }
  };

  const renameChat = id => {
    const cur = chatsRef.current.find(c => c.id === id);
    if (!cur) return;
    const name = window.prompt('Chat name', cur.title || 'New chat');
    if (name == null) return;
    updateChat(id, { title: name.trim().slice(0, 80) || 'New chat' });
  };

  // Ask the utility model for new durable facts about the user, in the
  // background, after a reply. Failures are silent: memory is a bonus, never
  // something that blocks or spoils a chat.
  const extractMemories = async (msgs, userOnly) => {
    const p = profileRef.current;
    if (p.memoryEnabled === false) return;
    const transcript = buddyMemoryTranscript(msgs, buddyName, userOnly);
    if (!transcript) return;
    const fake = { name: buddyName, description: '', personality: '', scenario: '', firstMessage: '', exampleDialogues: '', systemPrompt: '' };
    try {
      const out = await callAI(
        [{ role: 'user', content: transcript }], fake, utilitySettings(S.settings()), null,
        { system: buddyMemoryPrompt(p.memories || []), structured: true, throwOnError: true },
      );
      const incoming = parseBuddyMemories(out);
      if (!incoming.length) return;
      const existing = profileRef.current.memories || [];
      const merged = mergeBuddyMemories(existing, incoming);
      if (merged.length === existing.length) return;
      persistProfile({ ...profileRef.current, memories: merged });
    } catch (e) {
      console.warn('Buddy memory extraction skipped:', e);
    }
  };

  const stop = () => abortRef.current?.abort();

  const resetTrace = () => {
    traceRef.current = { thinking: '', search: searchEventEmpty(), started: Date.now() };
    setThink('');
    setThinkUnsupported(false);
    setSearchLive(searchEventEmpty());
    setElapsed(0);
  };

  // One reply for one history: streams into a placeholder message, strips any
  // half-streamed edit block, then stores the prose, proposals, search trace
  // and title on the chat.
  const runReply = async (chatId, baseMsgs) => {
    const chat = chatsRef.current.find(c => c.id === chatId);
    const streamId = genId();
    const streamMsg = { id: streamId, role: 'assistant', content: '', timestamp: new Date().toISOString() };
    updateChat(chatId, { messages: [...baseMsgs, streamMsg] });
    const ctl = new AbortController();
    abortRef.current = ctl;
    resetTrace();
    setStreamingId(streamId);
    setGenerating(true);
    setEditing(null);
    setEditProp(null);
    const fake = { name: buddyName, description: '', personality: '', scenario: '', firstMessage: '', exampleDialogues: '', systemPrompt: '' };
    const baseSettings = S.settings();
    const callSettings = { ...baseSettings, webSearch: web, maxTokens: Math.max(4096, baseSettings.maxTokens || 1024) };
    let acc = '';
    const show = content => updateChat(chatId, c => ({
      messages: (c.messages || []).map(m => m.id === streamId ? { ...m, content } : m),
    }), false);
    try {
      // Buddy may open or search cards and then answer, a few times at most.
      const library = charsRef.current;
      const opened = [];
      const searches = [];
      const now = new Date().toLocaleString();
      let turn, finalText, card;
      for (let round = 0; ; round++) {
        turn = buddyTurn({
          profile: profileRef.current, chat, history: baseMsgs, chars: library,
          opened, searches, canRead: round < BUDDY_READ_ROUNDS, now,
        });
        acc = '';
        const result = await callAI(baseMsgs, fake, callSettings, partial => {
          if (ctl.signal.aborted && !partial) return;
          acc = partial;
          show(stripAssistEditStream(partial));
        }, {
          system: turn.system,
          search: web,
          signal: ctl.signal,
          thinking: true,
          throwOnError: true,
          onThinking: (text, meta) => {
            if (meta?.unsupported) setThinkUnsupported(true);
            if (text) { traceRef.current.thinking = text; setThink(text); }
          },
          onSearch: ev => {
            const next = normalizeSearchEvent(ev);
            traceRef.current.search = next;
            setSearchLive(next);
          },
        });
        finalText = acc.trim() ? acc : (typeof result === 'string' ? result.trim() : '');
        const read = parseBuddyReads(finalText, library);
        card = parseBuddyCardEdits(read.clean, turn.cards, library);
        if (ctl.signal.aborted || round >= BUDDY_READ_ROUNDS) break;
        const shown = new Set(turn.cards.map(c => c.id));
        const more = [...read.ids, ...card.unseen].filter(id => !shown.has(id));
        const terms = read.searches.filter(q => !searches.includes(q));
        // A reply that is nothing but a request still needs an actual answer.
        const empty = read.asked && !card.clean && !card.cardEdits.length;
        if (!more.length && !terms.length && !empty) break;
        opened.push(...read.ids, ...card.unseen);
        searches.push(...terms);
        show('*Looking through your characters…*');
      }
      const stopped = ctl.signal.aborted;
      const { clean, edits, unreadable } = parseBuddyEdits(card.clean);
      const cardEdits = card.cardEdits;
      // Named on the reply: what was @mentioned or opened for this message.
      const asked = [...new Set([...turn.mentioned, ...opened])];
      const read = turn.cards.filter(c => asked.includes(c.id)).map(c => c.name);
      if (card.unreadable) ctx.addToast('A card change from that reply came through broken or cut off. Ask Buddy to send it again.', 'warning');
      if (card.refused || card.unseen.length) ctx.addToast('Buddy proposed a change to a card he had not opened, so it was ignored', 'warning');
      if (unreadable && !edits) ctx.addToast('That reply had an edit block I could not read — ask Buddy to resend just the changes', 'warning');
      // A reply that already proposes remember/forget edits owns its memory
      // changes — the user reviews and applies them. Running the background
      // extractor too would save the same facts twice.
      const hasMemoryEdits = !!(edits && (edits.remember || edits.forget));
      const body = clean || (stopped ? '⏹ Stopped before anything came back.' : cardEdits.length ? 'Proposed changes below.' : '(no response — try again)');
      const trace = {
        ...(traceRef.current.thinking ? { thinking: traceRef.current.thinking } : {}),
        thinkMs: Date.now() - (traceRef.current.started || Date.now()),
        ...(searchEventHasData(traceRef.current.search) ? { search: traceRef.current.search } : {}),
      };
      updateChat(chatId, c => {
        const finished = (c.messages || []).map(m => m.id === streamId
          ? { ...m, content: body, ...(edits ? { edits } : {}), ...(cardEdits.length ? { cardEdits } : {}), ...(read.length ? { read } : {}), ...(stopped ? { stopped: true } : {}), ...trace }
          : m);
        const title = (c.title && c.title !== 'New chat') ? c.title : buddyChatTitle(finished);
        return { title, messages: finished, openCards: turn.keep, ...(turn.cards.length ? { cardsRead: true } : {}) };
      });
      if (body && !body.startsWith('⏹') && !hasMemoryEdits) {
        const userOnly = !!(chat?.cardsRead || turn.cards.length);
        extractMemories([...baseMsgs, { role: 'assistant', content: clean || body }], userOnly);
      }
    } catch (e) {
      const aborted = e?.name === 'AbortError' || ctl.signal.aborted;
      if (aborted) {
        const partial = stripAssistEditStream(acc).trim();
        updateChat(chatId, c => ({
          messages: (c.messages || []).map(m => m.id === streamId ? { ...m, content: partial || '⏹ Stopped.', stopped: true } : m),
        }));
      } else {
        const note = e?.message || String(e);
        ctx.addToast(`Error: ${note}`, 'error');
        updateChat(chatId, c => ({
          messages: (c.messages || []).map(m => m.id === streamId ? { ...m, content: '', error: note } : m),
        }));
      }
    } finally {
      abortRef.current = null;
      setStreamingId(null);
      setGenerating(false);
    }
  };

  const send = async () => {
    const text = input.trim();
    if (!text || generating) return;
    let chatId = active?.id;
    if (!chatId) {
      const now = new Date().toISOString();
      const chat = { id: genId(), title: 'New chat', messages: [], createdAt: now, updatedAt: now };
      const next = [chat, ...chatsRef.current];
      chatsRef.current = next;
      setChats(next);
      S.saveBuddyChats(next);
      setActiveId(chat.id);
      S.setBuddyActiveChat(chat.id);
      chatId = chat.id;
    }
    setInput('');
    setMention(null);
    const userMsg = { id: genId(), role: 'user', content: text, timestamp: new Date().toISOString() };
    const chatNow = chatsRef.current.find(c => c.id === chatId);
    const baseMsgs = [...(chatNow?.messages || []), userMsg];
    updateChat(chatId, { messages: baseMsgs });
    runReply(chatId, baseMsgs);
  };

  // ── Per-message actions (same as the character assist chat) ─────
  const startEdit = i => setEditing({ index: i, text: (messages[i]?.content || '') });
  const cancelEdit = () => setEditing(null);
  const commitEdit = rerun => {
    if (!editing || !active) return;
    const text = editing.text.trim();
    if (!text) { ctx.addToast('A message cannot be empty', 'warning'); return; }
    const idx = editing.index;
    const msgs = active.messages || [];
    const next = msgs.map((m, i) => i === idx
      ? { ...m, content: text, edited: true, stopped: false, error: false }
      : m);
    setEditing(null);
    if (rerun) {
      const history = next.slice(0, idx + 1);
      updateChat(active.id, { messages: history });
      runReply(active.id, history);
    } else {
      updateChat(active.id, { messages: next });
    }
  };
  const regenMsg = msgId => {
    if (generating || !active) return;
    const msgs = active.messages || [];
    const idx = msgs.findIndex(m => m.id === msgId);
    if (idx <= 0) return;
    const history = msgs.slice(0, idx);
    if (!history.some(m => m.role === 'user')) return;
    runReply(active.id, history);
  };
  const removeMsg = msgId => {
    if (generating || !active) return;
    updateChat(active.id, c => ({ messages: (c.messages || []).filter(m => m.id !== msgId) }));
  };
  const copyMsg = async text => {
    try { await navigator.clipboard.writeText(text || ''); ctx.addToast('Copied', 'success'); }
    catch { ctx.addToast('Could not copy on this device', 'error'); }
  };

  // ── Proposed card changes ──────────────────────────────────────
  const saveCard = next => {
    const stamped = { ...next, updatedAt: new Date().toISOString() };
    charsRef.current = charsRef.current.map(c => c.id === stamped.id ? stamped : c);
    ctx.setChars(prev => {
      const list = prev.map(c => c.id === stamped.id ? stamped : c);
      S.saveChars(list);
      return list;
    });
    if (ctx.currentChar?.id === stamped.id) ctx.setCurrentChar(stamped);
  };
  // Rewrites one card entry on one message; entries with nothing left are dropped.
  const updateCardEntry = (chatId, msgId, charId, change) => {
    updateChat(chatId, c => ({
      messages: (c.messages || []).map(m => {
        if (m.id !== msgId || !m.cardEdits) return m;
        const cardEdits = m.cardEdits
          .map(e => e.charId === charId ? change(e) : e)
          .filter(e => Object.keys(e.fields).length || e.done?.length);
        if (cardEdits.length) return { ...m, cardEdits };
        const { cardEdits: _dropped, ...rest } = m;
        return rest;
      }),
    }));
  };
  const applyCard = (chatId, msgId, charId, fields) => {
    let card = charsRef.current.find(c => c.id === charId);
    if (!card) { ctx.addToast('That character no longer exists', 'warning'); return; }
    const done = [];
    Object.entries(fields).forEach(([field, value]) => {
      const res = buddyApplyCardEdit(card, field, value);
      if (res) { card = res.char; done.push(res.undo); }
    });
    if (done.length) {
      saveCard(card);
      ctx.addToast(`${card.name} updated · ${done.length} change${done.length === 1 ? '' : 's'}`, 'success');
    } else {
      ctx.addToast('Nothing changed', 'warning');
    }
    updateCardEntry(chatId, msgId, charId, e => {
      const left = { ...e.fields };
      Object.keys(fields).forEach(k => delete left[k]);
      return { ...e, fields: left, done: [...(e.done || []), ...done] };
    });
    setEditProp(null);
  };
  const undoCard = (chatId, msgId, charId, index) => {
    const entry = messages.find(m => m.id === msgId)?.cardEdits?.find(e => e.charId === charId);
    const restored = buddyUndoCardEdit(charsRef.current.find(c => c.id === charId), entry?.done?.[index]);
    if (!restored) { ctx.addToast('That field has changed since, so it was left alone', 'warning'); return; }
    saveCard(restored);
    ctx.addToast('Change undone', 'success');
    updateCardEntry(chatId, msgId, charId, e => ({ ...e, done: e.done.filter((_, i) => i !== index) }));
  };
  const cardLabel = k => k === 'addGreetings' ? 'New Alt Greetings' : (ASSIST_EDIT_LABELS[k] || k);
  const cardText = v => Array.isArray(v) ? v.join('\n\n') : String(v || '');
  // Before and after as they would be on apply, so the diff is the real change.
  const cardDiff = (card, k, v) => {
    const res = buddyApplyCardEdit(card, k, v);
    const base = cardText(card?.[k === 'addGreetings' ? 'alternateGreetings' : k]);
    return { base, next: res ? cardText(res.undo.after) : base };
  };

  // ── Proposed edits: review as a diff, apply, or dismiss ────────
  const resolveEdits = (chatId, msgId, keys = null) => {
    updateChat(chatId, c => ({
      messages: (c.messages || []).map(m => {
        if (m.id !== msgId || !m.edits) return m;
        const left = { ...m.edits };
        (keys || Object.keys(left)).forEach(k => delete left[k]);
        if (!Object.keys(left).length) {
          const { edits: _dropped, ...rest } = m;
          return rest;
        }
        return { ...m, edits: left };
      }),
    }));
  };
  const applyField = (chatId, msgId, field, value) => {
    const { profile: next, applied } = applyBuddyEdits(profileRef.current, { [field]: value });
    if (!applied.length) { ctx.addToast('Nothing changed', 'warning'); return; }
    persistProfile(next);
    ctx.addToast(`${BUDDY_EDIT_LABELS[field] || field} updated`, 'success');
    resolveEdits(chatId, msgId, [field]);
    setEditProp(null);
  };
  const applyAllEdits = (chatId, msgId, edits) => {
    const { profile: next, applied } = applyBuddyEdits(profileRef.current, edits);
    if (applied.length) {
      persistProfile(next);
      ctx.addToast(`Buddy updated · ${applied.length} change${applied.length === 1 ? '' : 's'}`, 'success');
    }
    resolveEdits(chatId, msgId);
    setEditProp(null);
  };
  // Current profile text for a scalar field, so the diff shows what changes.
  const profileBase = field => {
    if (field === 'name') return profile.name || '';
    if (field === 'personality') return profile.personality || '';
    if (field === 'instructions') return profile.instructions || '';
    return '';
  };

  // ── Memory panel actions ───────────────────────────────────────
  const addMemory = () => {
    const t = memDraft.replace(/\s+/g, ' ').trim();
    if (!t) return;
    persistProfile({ ...profileRef.current, memories: mergeBuddyMemories(profileRef.current.memories || [], [t]) });
    setMemDraft('');
  };
  const removeMemory = text => {
    persistProfile({ ...profileRef.current, memories: (profileRef.current.memories || []).filter(m => m !== text) });
  };

  // ── Personality panel actions ──────────────────────────────────
  const openPersonality = () => {
    setForm({
      name: profile.name || 'Buddy',
      personality: profile.personality || '',
      instructions: profile.instructions || '',
      memoryEnabled: profile.memoryEnabled !== false,
    });
    setPanel('personality');
  };
  const savePersonality = () => {
    if (!form) return;
    persistProfile({
      ...profileRef.current,
      name: (form.name || 'Buddy').trim().slice(0, 40) || 'Buddy',
      personality: form.personality,
      instructions: form.instructions,
      memoryEnabled: !!form.memoryEnabled,
    });
    setForm(null);
    setPanel(null);
    ctx.addToast('Buddy saved', 'success');
  };

  const editingThis = (m, i) => editing && editing.index === i;

  useEffect(() => { onMobilePane?.(isMobile && pane === 'chat'); }, [isMobile, pane, onMobilePane]);

  return (
    <div className={`buddy-page${isMobile ? ` m-page${pane === 'chat' ? ' m-buddy-chat' : ' m-buddy-list'}` : ''}`}>
      <aside className="buddy-list">
        <div className="buddy-list-head">
          <span className="buddy-brand">◎ {buddyName.toUpperCase()}</span>
          <button className="btn-secondary btn-sm" onClick={newChat} title="Start a new chat">+ NEW</button>
        </div>
        <div className="buddy-list-items">
          {chats.length === 0 && (
            <div className="buddy-list-empty">No chats yet. Say hi to start one.</div>
          )}
          {chats.map(c => (
            <div
              key={c.id}
              className={`buddy-item${c.id === activeId ? ' active' : ''}`}
              onClick={() => selectChat(c.id)}
            >
              <div className="buddy-item-text">
                <div className="buddy-item-title">{c.title || 'New chat'}</div>
                <div className="buddy-item-sub">{c.messages?.length ? `${c.messages.length} message${c.messages.length === 1 ? '' : 's'}` : 'empty'}</div>
              </div>
              <div className="buddy-item-actions">
                <button title="Rename chat" onClick={e => { e.stopPropagation(); renameChat(c.id); }}>✎</button>
                <button title="Delete chat" onClick={e => { e.stopPropagation(); deleteChat(c.id); }}>×</button>
              </div>
            </div>
          ))}
        </div>
      </aside>

      <section className="buddy-main">
        <header className="buddy-header">
          {isMobile && (
            <button type="button" className="m-icon-btn buddy-back" title="Back to Buddy chats" onClick={() => setPane('list')}>‹</button>
          )}
          <div className="buddy-header-title">
            <span className="buddy-header-name">{buddyName}</span>
            <span className="buddy-header-sub">{active?.title || 'Personal assistant — separate from your characters'}</span>
          </div>
          <div className="buddy-header-actions">
            <button
              className={`btn-secondary btn-sm${web ? ' web-on' : ''}`}
              onClick={toggleWeb}
              title="Let Buddy search the web when it needs facts (remembered)"
            >🌐 WEB {web ? 'ON' : 'OFF'}</button>
            <button className="btn-secondary btn-sm" onClick={() => setPanel(panel === 'memory' ? null : 'memory')} title="Things Buddy remembers about you">
              MEMORY{(profile.memories || []).length ? ` · ${profile.memories.length}` : ''}
            </button>
            <button className="btn-secondary btn-sm" onClick={openPersonality} title="Name, personality and instructions">
              PERSONALITY
            </button>
          </div>
        </header>


        {panel === 'memory' && (
          <div className="buddy-panel">
            <div className="buddy-panel-head">
              <span className="buddy-panel-title">MEMORY</span>
              <button className="btn-secondary btn-sm" onClick={() => setPanel(null)}>CLOSE</button>
            </div>
            <div className="form-hint" style={{ marginBottom: 8 }}>
              {profile.memoryEnabled === false
                ? 'Automatic memory is off — Buddy only remembers what you add here.'
                : 'Buddy learns facts about you from your chats and remembers what you add here. Every memory is sent with each reply.'}
            </div>
            <div className="buddy-mem-add">
              <input
                className="form-input"
                placeholder="Add a memory, e.g. My name is Sam and I have a cat"
                value={memDraft}
                onChange={e => setMemDraft(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addMemory(); } }}
              />
              <button className="btn-primary btn-sm" onClick={addMemory} disabled={!memDraft.trim()}>ADD</button>
            </div>
            <div className="buddy-mem-list">
              {(profile.memories || []).length === 0 && <div className="buddy-list-empty">Nothing remembered yet.</div>}
              {(profile.memories || []).map((m, i) => (
                <div className="buddy-mem-row" key={i}>
                  <span>{m}</span>
                  <button title="Forget this" onClick={() => removeMemory(m)}>×</button>
                </div>
              ))}
            </div>
          </div>
        )}

        {panel === 'personality' && form && (
          <div className="buddy-panel">
            <div className="buddy-panel-head">
              <span className="buddy-panel-title">PERSONALITY</span>
              <button className="btn-secondary btn-sm" onClick={() => { setForm(null); setPanel(null); }}>CANCEL</button>
            </div>
            <label className="form-label">NAME</label>
            <input className="form-input" value={form.name} maxLength={40} onChange={e => setForm({ ...form, name: e.target.value })} style={{ marginBottom: 10 }} />
            <label className="form-label">PERSONALITY &amp; STYLE</label>
            <textarea
              className="form-textarea" rows={3}
              placeholder="e.g. Warm, a bit sarcastic, keeps answers short. Calls me by my nickname."
              value={form.personality}
              onChange={e => setForm({ ...form, personality: e.target.value })}
              style={{ marginBottom: 10 }}
            />
            <label className="form-label">STANDING INSTRUCTIONS</label>
            <textarea
              className="form-textarea" rows={3}
              placeholder="e.g. Always give me a straight answer first. Ask before giving long advice."
              value={form.instructions}
              onChange={e => setForm({ ...form, instructions: e.target.value })}
              style={{ marginBottom: 10 }}
            />
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, cursor: 'pointer' }}>
              <input type="checkbox" checked={!!form.memoryEnabled} onChange={e => setForm({ ...form, memoryEnabled: e.target.checked })} />
              <span style={{ fontSize: 11 }}>Remember things about me automatically</span>
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button className="btn-primary btn-sm" onClick={savePersonality}>SAVE</button>
            </div>
          </div>
        )}

        <div className="buddy-messages" ref={endRef}>
          {messages.length === 0 && (
            <div className="buddy-empty">
              <div className="buddy-empty-icon">◎</div>
              <div className="buddy-empty-title">{buddyName}</div>
              <div className="buddy-empty-sub">
                Your personal assistant. It keeps its own chats and remembers what you tell it. It can read your characters, and @ points it at one.
              </div>
            </div>
          )}
          {messages.map((m, i) => {
            const isLive = generating && m.id === streamingId;
            const isEditing = editingThis(m, i);
            const chatId = active?.id;
            return (
              <div key={m.id} className={`buddy-msg ${m.role === 'user' ? 'user' : 'assistant'}${m.stopped ? ' stopped' : ''}`}>
                <div className="buddy-msg-who">
                  {m.role === 'user' ? 'You' : buddyName}
                  {m.edited && <span className="assist-msg-tag">EDITED</span>}
                  {m.stopped && <span className="assist-msg-tag">STOPPED</span>}
                </div>
                {isEditing ? (
                  <div className="assist-msg-editor">
                    <textarea
                      className="form-textarea msg-edit-textarea" rows={3} value={editing.text} autoFocus
                      onChange={e => setEditing(ed => ({ ...ed, text: e.target.value }))}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitEdit(false); }
                        if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
                      }}
                    />
                    <div className="assist-msg-editor-actions">
                      <button className="btn-secondary btn-sm" onClick={() => commitEdit(false)} title="Keep this wording and the later replies">SAVE</button>
                      <button className="btn-primary btn-sm" onClick={() => commitEdit(true)} title="Drop the replies that followed and ask again">SAVE &amp; RETRY</button>
                      <button className="btn-secondary btn-sm" onClick={cancelEdit}>CANCEL</button>
                    </div>
                  </div>
                ) : m.error ? (
                  <div className="buddy-msg-error">⚠ {m.error}</div>
                ) : (
                  <div
                    className="msg-content"
                    dangerouslySetInnerHTML={{ __html: renderMarkdown(m.content || '') + (isLive ? '<span class="cursor"></span>' : '') }}
                  />
                )}
                {m.role === 'assistant' && (isLive
                  ? <BuddyTrace thinking={think} live ms={elapsed} search={searchLive} unsupported={thinkUnsupported} />
                  : <BuddyTrace thinking={m.thinking || ''} ms={m.thinkMs || 0} search={m.search} />)}
                {m.role === 'assistant' && m.read && !isLive && (
                  <div className="buddy-read">✦ read {m.read.join(', ')}</div>
                )}
                {m.role === 'assistant' && m.cardEdits && !isLive && chatId && m.cardEdits.map(entry => {
                  const card = chars.find(c => c.id === entry.charId);
                  const keys = Object.keys(entry.fields);
                  return (
                    <div key={entry.charId} className="assist-edits buddy-edits">
                      <div className="assist-edits-head">
                        <span className="assist-edits-title">CARD CHANGES · {card?.name || entry.name}</span>
                        {keys.length > 1 && card && (
                          <button className="assist-edit-chip all" onClick={() => applyCard(chatId, m.id, entry.charId, entry.fields)}>✓ APPLY ALL</button>
                        )}
                        {keys.length > 0 && (
                          <button className="assist-edit-chip" onClick={() => updateCardEntry(chatId, m.id, entry.charId, e => ({ ...e, fields: {} }))}
                            title="Discard what has not been applied">DISMISS</button>
                        )}
                      </div>
                      {!card && <div className="assist-edit-draft-hint">This character no longer exists.</div>}
                      {(entry.done || []).map((d, i) => (
                        <div key={i} className="assist-edit-block-head">
                          <span className="assist-edit-field">✓ {cardLabel(d.field)} saved</span>
                          <button className="assist-edit-chip" onClick={() => undoCard(chatId, m.id, entry.charId, i)}>UNDO</button>
                        </div>
                      ))}
                      {card && keys.map(k => {
                        const v = entry.fields[k];
                        const isList = Array.isArray(v);
                        const openEdit = editProp && editProp.msgId === m.id && editProp.field === k && editProp.charId === entry.charId;
                        return (
                          <div key={k} className="assist-edit-block">
                            <div className="assist-edit-block-head">
                              <span className="assist-edit-field">{cardLabel(k)}</span>
                              <button className="assist-edit-chip" onClick={() => setEditProp({ msgId: m.id, charId: entry.charId, field: k, text: cardText(v) })}
                                title="Fix the wording yourself before applying">✎ EDIT</button>
                              <button className="assist-edit-chip apply" onClick={() => applyCard(chatId, m.id, entry.charId, { [k]: v })}>APPLY</button>
                            </div>
                            {openEdit ? (
                              <div className="assist-edit-draft">
                                <textarea className="form-textarea" rows={5} value={editProp.text} autoFocus
                                  onChange={e => setEditProp(p => ({ ...p, text: e.target.value }))} />
                                <div className="assist-edit-draft-actions">
                                  <button className="btn-primary btn-sm" onClick={() => {
                                    const value = isList
                                      ? editProp.text.split(/\n{2,}/).map(x => x.trim()).filter(Boolean)
                                      : editProp.text.trim();
                                    if (!value.length) { ctx.addToast('Nothing to apply', 'warning'); return; }
                                    applyCard(chatId, m.id, entry.charId, { [k]: value });
                                  }}>APPLY EDITED</button>
                                  <button className="btn-secondary btn-sm" onClick={() => setEditProp(null)}>CANCEL</button>
                                </div>
                                {isList && <div className="assist-edit-draft-hint">Separate greetings with a blank line.</div>}
                              </div>
                            ) : (
                              <AssistDiffView {...cardDiff(card, k, v)} />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
                {m.role === 'assistant' && m.edits && !isLive && chatId && (
                  <div className="assist-edits buddy-edits">
                    <div className="assist-edits-head">
                      <span className="assist-edits-title">PROPOSED EDITS TO {buddyName.toUpperCase()} · {Object.keys(m.edits).length}</span>
                      {Object.keys(m.edits).length > 1 && (
                        <button className="assist-edit-chip all" onClick={() => applyAllEdits(chatId, m.id, m.edits)}>✓ APPLY ALL</button>
                      )}
                      <button className="assist-edit-chip" onClick={() => resolveEdits(chatId, m.id)} title="Discard every proposal">DISMISS</button>
                    </div>
                    {Object.entries(m.edits).map(([k, v]) => {
                      const isList = k === 'remember' || k === 'forget';
                      const textVal = Array.isArray(v) ? v.join('\n') : String(v);
                      const openEdit = editProp && editProp.msgId === m.id && editProp.field === k;
                      return (
                        <div key={k} className="assist-edit-block">
                          <div className="assist-edit-block-head">
                            <span className="assist-edit-field">
                              {BUDDY_FIELD_VALUES[k] || BUDDY_EDIT_LABELS[k] || k}{isList ? ` · ${v.length}` : ''}
                            </span>
                            <button className="assist-edit-chip" onClick={() => setEditProp({ msgId: m.id, field: k, text: textVal })}
                              title="Fix the wording yourself before applying">✎ EDIT</button>
                            <button className="assist-edit-chip apply" onClick={() => applyField(chatId, m.id, k, v)}>APPLY</button>
                          </div>
                          {openEdit ? (
                            <div className="assist-edit-draft">
                              <textarea
                                className="form-textarea" rows={isList ? 4 : 3} value={editProp.text} autoFocus
                                onChange={e => setEditProp(p => ({ ...p, text: e.target.value }))}
                              />
                              <div className="assist-edit-draft-actions">
                                <button className="btn-primary btn-sm" onClick={() => {
                                  const values = isList
                                    ? editProp.text.split(/\r?\n/).map(x => x.trim()).filter(Boolean)
                                    : editProp.text.trim();
                                  if (!values || (Array.isArray(values) && !values.length)) { ctx.addToast('Nothing to apply', 'warning'); return; }
                                  applyField(chatId, m.id, k, values);
                                }}>APPLY EDITED</button>
                                <button className="btn-secondary btn-sm" onClick={() => setEditProp(null)}>CANCEL</button>
                              </div>
                              {isList && <div className="assist-edit-draft-hint">One memory per line.</div>}
                            </div>
                          ) : isList ? (
                            <div className={`assist-diff buddy-edit-list ${k}`}>
                              {v.map((item, n) => (
                                <div key={n} className={k === 'remember' ? 'ast-add' : 'ast-del'}>{k === 'remember' ? '+ ' : '− '}{item}</div>
                              ))}
                            </div>
                          ) : (
                            <AssistDiffView base={profileBase(k)} next={v} />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                {!isEditing && !isLive && (
                  <div className="assist-msg-actions">
                    {m.role === 'user' && (
                      <button className="assist-msg-action" onClick={() => startEdit(i)} title="Edit this message">✎ EDIT</button>
                    )}
                    {m.role === 'assistant' && (
                      <button className="assist-msg-action" onClick={() => regenMsg(m.id)} disabled={generating} title="Ask again from here">↻ RETRY</button>
                    )}
                    <button className="assist-msg-action" onClick={() => copyMsg(m.content)} title="Copy the text">⧉ COPY</button>
                    <button className="assist-msg-action danger" onClick={() => removeMsg(m.id)} disabled={generating} title="Delete this message">✕</button>
                  </div>
                )}
              </div>
            );
          })}
          {generating && !streamingId && <div className="buddy-thinking">…</div>}
        </div>

        <div className="buddy-composer">
          {suggestions.length > 0 && (
            <div className="buddy-mentions" role="listbox">
              {suggestions.map((c, i) => (
                <button key={c.id} role="option" aria-selected={i === mention.pick} className={i === mention.pick ? 'active' : ''}
                  onMouseDown={e => e.preventDefault()} onClick={() => insertMention(c)}>@{c.name}</button>
              ))}
            </div>
          )}
          <textarea
            ref={inputRef}
            className="msg-input"
            rows={2}
            placeholder={`Message ${buddyName}…`}
            value={input}
            onChange={e => { setInput(e.target.value); trackMention(e.target); }}
            onClick={e => trackMention(e.target)}
            onBlur={() => setMention(null)}
            onKeyDown={e => {
              if (suggestions.length) {
                const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
                if (step) {
                  e.preventDefault();
                  setMention(m => ({ ...m, pick: (m.pick + step + suggestions.length) % suggestions.length }));
                  return;
                }
                if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
                  e.preventDefault();
                  insertMention(suggestions[mention.pick] || suggestions[0]);
                  return;
                }
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMention(null); return; }
              }
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
              if (e.key === 'Escape' && generating) { e.preventDefault(); stop(); }
            }}
          />
          {generating ? (
            <button className="btn-secondary btn-send buddy-stop" onClick={stop} title="Stop generating (Esc)">STOP</button>
          ) : (
            <button className="btn-primary btn-send" onClick={send} disabled={!input.trim()} title="Send (Enter)">SEND</button>
          )}
        </div>
        <div className="buddy-hint">
          Enter sends · Shift+Enter newline · @ names a character · Esc stops a reply · edit your own lines to steer the answer{web ? ' · 🌐 web search on' : ''}
        </div>
      </section>
    </div>
  );
}

Object.assign(window, { BuddyView });
