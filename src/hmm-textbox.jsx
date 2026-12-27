// hmm-textbox.jsx — Undertale / Deltarune dialogue box.
// Deliberately self-contained: it takes text and a character, and renders a
// box. It knows nothing about chat, sending or storage, so the later
// fullscreen "present mode" can reuse it unchanged.
const { useState, useEffect, useRef, useMemo, useCallback } = React;
const { parseTextbox, expressionAt, resolveExpressionKey,
  shouldAutoAdvancePage, textboxAutoAdvanceMs, blipForCharacter } = window;

const DEFAULT_COLS = 46;
const DEFAULT_ROWS = 3;
// Clamps for the drag handle. Below ~20 cols words stop fitting on a line at
// all; above ~120 the box outgrows the chat column on a laptop.
const MIN_COLS = 20, MAX_COLS = 120;
const MIN_ROWS = 1, MAX_ROWS = 12;

// Square-wave blip per character. Synthesized rather than sampled: no bundled
// audio, nothing copyrighted, works offline, and per-character pitch is closer
// to what the games do than one shared sample.
let __audioCtx = null;
// Create and (re)start the context. Must be called from inside a real user
// gesture — browser autoplay policy keeps a context born outside one
// 'suspended' forever, and nothing else ever resumes it, so without this the
// blip is silent for the whole session.
function ensureAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    __audioCtx = __audioCtx || new Ctx();
    if (__audioCtx.state === 'suspended') __audioCtx.resume();
  } catch { /* audio is decorative, never break over it */ }
}
function blip(pitch, volume = 1) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    __audioCtx = __audioCtx || new Ctx();
    if (__audioCtx.state === 'suspended') return; // waiting on a user gesture
    // The old fixed 0.04 peak is full volume; a character's own volume scales
    // it, and zero is a deliberate mute rather than a near-silent blip.
    const peak = 0.04 * Math.min(1, Math.max(0, Number(volume) || 0));
    if (!(peak > 0)) return;
    const osc = __audioCtx.createOscillator();
    const gain = __audioCtx.createGain();
    osc.type = 'square';
    osc.frequency.value = pitch;
    gain.gain.setValueAtTime(peak, __audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, __audioCtx.currentTime + 0.05);
    osc.connect(gain).connect(__audioCtx.destination);
    osc.start();
    osc.stop(__audioCtx.currentTime + 0.05);
  } catch { /* audio is decorative, never break rendering over it */ }
}

function Textbox({ char, text, settings, streaming, isLatest = true, onChoice, onResize, present = false }) {
  const reduce = !!settings?.reduceMotion
    || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // Historical boxes (not the newest reply) render fully-revealed and never
  // re-type — otherwise the whole backlog typewriters itself on page load and
  // again on every resize. Reduced-motion forces the same instant reveal.
  const instant = reduce || !isLatest;

  // While dragging, the live size lives here so the box tracks the finger
  // without a storage write per pointermove. Committed on release.
  const [drag, setDrag] = useState(null);
  const cols = drag ? drag.cols : (settings?.textboxCols || DEFAULT_COLS);
  const rows = drag ? drag.rows : (settings?.textboxRows || DEFAULT_ROWS);

  const parsed = useMemo(
    () => parseTextbox(text || '', { cols, rows, streaming }),
    [text, streaming, cols, rows]
  );
  const { pages, choices, tags } = parsed;

  const [page, setPage] = useState(0);
  const [shown, setShown] = useState(instant ? Infinity : 0);
  // C23: set the moment the reader pages by hand, so auto-advance hands the
  // box back to them instead of fighting for the next page.
  const [autoPaused, setAutoPaused] = useState(false);
  const timer = useRef(null);

  // C22: the character's own volume/on-off override, resolved against the
  // global Settings switch once per character/settings change, not per letter.
  const blipSpec = useMemo(
    () => blipForCharacter(char, settings),
    [char, settings?.textboxSound]
  );

  const current = pages[Math.min(page, pages.length - 1)] || { text: '', start: 0, map: [] };
  const full = current.text;
  const done = shown >= full.length;

  // Restart typing only when the page actually changed, or when the new
  // `full` is NOT a forward extension of what we had (a genuinely different
  // page's text). `text` grows in place while an AI response streams in, so
  // on every chunk `full` is just a longer prefix of itself — in that case
  // leave `shown` alone so typing continues forward into the newly arrived
  // characters instead of wiping back to empty and re-typing from scratch.
  const prevFullRef = useRef(full);
  const prevPageRef = useRef(page);
  useEffect(() => {
    const pageChanged = page !== prevPageRef.current;
    const isExtension = !pageChanged && full.startsWith(prevFullRef.current);
    if (instant) setShown(Infinity);
    else if (pageChanged || !isExtension) setShown(0);
    prevFullRef.current = full;
    prevPageRef.current = page;
  }, [page, full, instant]);

  useEffect(() => {
    if (instant || done) return;
    const cps = Math.max(1, settings?.textboxSpeed || 30);
    timer.current = setInterval(() => {
      setShown(n => {
        const next = n + 1;
        const ch = full[n];
        if (blipSpec.on && ch && !/\s|[.,!?;:]/.test(ch)) blip(blipSpec.pitch, blipSpec.volume);
        return next;
      });
    }, 1000 / cps);
    return () => clearInterval(timer.current);
  }, [full, done, instant, settings?.textboxSpeed, settings?.textboxSound, char, blipSpec]);

  // C23: a different message (a chat switch, or a regenerated reply) gets its
  // own auto-advance; a longer prefix of the same reply does not, so pausing
  // mid-stream stays paused.
  const prevTextRef = useRef(text);
  useEffect(() => {
    if (!String(text || '').startsWith(String(prevTextRef.current || ''))) setAutoPaused(false);
    prevTextRef.current = text;
  }, [text]);

  // C23: turn the finished page by itself after the reading pause. Only the
  // newest reply does this, and only while nothing is still streaming in.
  useEffect(() => {
    const on = shouldAutoAdvancePage({
      enabled: !!settings?.textboxAutoAdvance,
      instant, isLatest, streaming, done, page,
      pageCount: pages.length, paused: autoPaused,
    });
    if (!on) return undefined;
    const id = setTimeout(() => setPage(p => Math.min(pages.length - 1, p + 1)), textboxAutoAdvanceMs());
    return () => clearTimeout(id);
  }, [settings?.textboxAutoAdvance, instant, isLatest, streaming, done, page, pages.length, autoPaused]);

  // First click doubles as the audio unlock: resume the context here, inside
  // the gesture, so blips can sound on the next message even though this one's
  // typing is being skipped.
  const skip = useCallback(() => { ensureAudio(); setShown(Infinity); }, []);

  // C20: one click does the obvious next thing — finish the typewriter, then
  // turn the page — instead of making the little ▼ the only way forward.
  const advance = useCallback(() => {
    setAutoPaused(true);
    if (!done) { skip(); return; }
    setPage(p => Math.min(pages.length - 1, p + 1));
  }, [done, pages.length, skip]);
  const back = useCallback(() => { setAutoPaused(true); setPage(p => Math.max(0, p - 1)); }, []);

  // ── Resize grip ────────────────────────────────────────────────
  // Pointer events rather than mouse+touch pairs: one code path covers mouse,
  // touch and pen, and setPointerCapture keeps the drag alive when the finger
  // slides outside the handle. `touch-action: none` on .tbx-grip is what stops
  // iOS Safari scrolling the page instead of reporting the move to us.
  const boxRef = useRef(null);
  const textRef = useRef(null);
  const dragRef = useRef(null);

  const onGripDown = useCallback(e => {
    if (!textRef.current) return;
    ensureAudio(); // another gesture that can unlock audio
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);

    const cs = getComputedStyle(textRef.current);
    const lineH = parseFloat(cs.lineHeight) || 24;
    // Measure the real advance width of one character in the box's own font
    // instead of assuming, since the font may still be swapping in.
    const probe = document.createElement('span');
    probe.textContent = '0'.repeat(20);
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font-family:${cs.fontFamily};font-size:${cs.fontSize};letter-spacing:${cs.letterSpacing}`;
    document.body.appendChild(probe);
    const charW = probe.getBoundingClientRect().width / 20 || 9;
    probe.remove();

    dragRef.current = { x: e.clientX, y: e.clientY, cols, rows, charW, lineH };
    setDrag({ cols, rows });
  }, [cols, rows]);

  const onGripMove = useCallback(e => {
    const d = dragRef.current;
    if (!d) return;
    e.preventDefault();
    const nextCols = Math.min(MAX_COLS, Math.max(MIN_COLS, d.cols + Math.round((e.clientX - d.x) / d.charW)));
    const nextRows = Math.min(MAX_ROWS, Math.max(MIN_ROWS, d.rows + Math.round((e.clientY - d.y) / d.lineH)));
    setDrag(prev => (prev && prev.cols === nextCols && prev.rows === nextRows)
      ? prev : { cols: nextCols, rows: nextRows });
  }, []);

  const onGripUp = useCallback(e => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    setDrag(cur => {
      // Commit once, on release, rather than writing storage every pointermove
      if (cur && (cur.cols !== d.cols || cur.rows !== d.rows)) onResize?.(cur.cols, cur.rows);
      return null;
    });
  }, [onResize]);

  const visible = done ? full : full.slice(0, shown);
  // Size the box to this page, not the reserved column/row grid. The sizer
  // uses the full page so the box does not grow letter by letter while typing.
  const pageRows = Math.min(rows, Math.max(1, full.split('\n').length));
  // `current.map[i]` is the source-text offset of `current.text[i]` — pages
  // aren't verbatim slices of the source (collapsed whitespace, hard breaks),
  // so the portrait offset must come from the map rather than arithmetic on
  // `current.start`.
  const portraitOffset = current.map?.[Math.min(shown, full.length) - 1] ?? current.start;
  const portraitKey = char?.textboxStyle === 'deltarune'
    ? resolveExpressionKey(char?.expressions, expressionAt(tags, portraitOffset))
      || resolveExpressionKey(char?.expressions, char?.defaultExpression)
      || Object.keys(char?.expressions || {})[0]
    : null;
  const portrait = portraitKey ? char.expressions[portraitKey] : null;

  const last = page >= pages.length - 1;
  // Only the newest reply's choices are live — stale choice buttons from
  // earlier in the thread would otherwise stay clickable and fire a new turn.
  const showChoices = isLatest && choices.length > 0 && last && done && !streaming;

  // C20: 1–8 picks a live choice, the same as clicking it.
  useEffect(() => {
    if (!showChoices) return;
    const onKey = e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return;
      const n = Number(e.key);
      if (!Number.isInteger(n) || n < 1 || n > Math.min(8, choices.length)) return;
      e.preventDefault();
      onChoice?.(choices[n - 1]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showChoices, choices, onChoice]);

  // C19: present mode hides the chrome, so ChatView forwards Space/click here.
  useEffect(() => {
    if (!present || !isLatest) return;
    window.__hmmPresentAdvance = advance;
    window.__hmmPresentBack = back;
    return () => {
      if (window.__hmmPresentAdvance === advance) delete window.__hmmPresentAdvance;
      if (window.__hmmPresentBack === back) delete window.__hmmPresentBack;
    };
  }, [present, isLatest, advance, back]);

  return (
    <div>
      <div
        ref={boxRef}
        className={`tbx${char?.textboxStyle === 'deltarune' ? ' deltarune' : ''}${drag ? ' resizing' : ''}`}
        style={{ '--tbx-cols': cols, '--tbx-rows': drag ? drag.rows : pageRows }}
        onClick={advance}
      >
        <div className="tbx-inner">
          {portrait && <img className="tbx-portrait" src={portrait} alt={portraitKey}
            onError={e => { e.target.style.display = 'none'; }} />}
          <div className="tbx-text" ref={textRef}>
            <span className="tbx-sizer" aria-hidden="true">{full || ' '}</span>
            <span className="tbx-visible">{visible}</span>
          </div>
        </div>
        <div className="tbx-foot" onClick={e => e.stopPropagation()}>
          {pages.length > 1 && (
            <>
              <button className="tbx-nav" disabled={page === 0}
                onClick={back}>◀ BACK</button>
              <span className="tbx-counter">{Math.min(page + 1, pages.length)}/{pages.length}</span>
            </>
          )}
          {!last && done && (
            <button className="tbx-nav tbx-next"
              onClick={advance}>▼</button>
          )}
        </div>
        {onResize && (
          <div
            className={`tbx-grip${drag ? ' dragging' : ''}`}
            role="separator"
            aria-label={`Resize textbox, ${cols} by ${rows}`}
            title={`${cols} x ${rows} - drag to resize`}
            onPointerDown={onGripDown}
            onPointerMove={onGripMove}
            onPointerUp={onGripUp}
            onPointerCancel={onGripUp}
            onClick={e => e.stopPropagation()}
          />
        )}
      </div>

      {showChoices && (
        <div className="tbx-choices">
          {choices.map((c, i) => (
            <button key={i} className="tbx-choice" onClick={() => onChoice?.(c)}>
              {i < 8 && <span className="tbx-num">{i + 1}</span>}
              <span className="tbx-heart">♥</span>{c}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

Object.assign(window, { Textbox });
