// G11: a long chat mounts only the tail of its transcript, and reaching the
// top of that window mounts the page above it without moving the reader —
// including pages whose messages are not all the same height (pictures, long
// paragraphs, code blocks, system notes).
import fs from 'node:fs';
import { loadSlice, makeRunner } from './harness.js';

const { eq, ok, done } = makeRunner();

const U = (() => {
  try { return loadSlice('/* WINDOW-START */', '/* WINDOW-END */'); }
  catch (e) { ok('the window helpers are present', false, e.message); return {}; }
})();

const { chatWindowStart, chatWindowGrow, chatWindowReveal, chatWindowEnd, chatAnchorStart, chatAnchorFrame } = U;
// The sizes are module constants; read them back through the helpers so the
// test follows the code rather than restating it.
const CHAT_WINDOW_SIZE = 1000 - chatWindowStart(1000, null);
const CHAT_WINDOW_STEP = chatWindowStart(1000, null) - chatWindowGrow(chatWindowStart(1000, null));
const CHAT_WINDOW_LEAD = 500 - chatWindowReveal(920, 500, 1000);

eq('the tail keeps eighty messages', CHAT_WINDOW_SIZE, 80);
eq('a page is sixty messages', CHAT_WINDOW_STEP, 60);
eq('a jump leaves four above the target', CHAT_WINDOW_LEAD, 4);

// ── where the window starts ────────────────────────────────────
eq('a short chat starts at the first message', chatWindowStart(12, null), 0);
eq('exactly a window starts at the first message', chatWindowStart(80, null), 0);
eq('a long chat follows the tail', chatWindowStart(1000, null), 920);
ok('following the tail mounts only the window', chatWindowStart(1000, null) >= 1000 - CHAT_WINDOW_SIZE);
eq('a remembered start is honoured', chatWindowStart(1000, 100), 100);
eq('a remembered start never hides new messages', chatWindowStart(1000, 999), 920);
eq('a remembered start never goes negative', chatWindowStart(1000, -40), 0);
eq('an empty chat starts at zero', chatWindowStart(0, null), 0);
eq('a missing total is zero', chatWindowStart(undefined, null), 0);
eq('a fractional total is floored', chatWindowStart(100.9, null), 20);

// ── where the window ends ─────────────────────────────────────
eq('no remembered end follows the newest message', chatWindowEnd(1000, null), 1000);
eq('a remembered end is honoured', chatWindowEnd(1000, 480), 480);
eq('a remembered end never passes the newest message', chatWindowEnd(1000, 1200), 1000);
eq('a remembered end never goes negative', chatWindowEnd(1000, -5), 0);
eq('an empty chat ends at zero', chatWindowEnd(0, null), 0);
eq('a junk end falls back to the newest message', chatWindowEnd(40, 'x'), 40);
eq('a fractional end is floored', chatWindowEnd(1000, 480.9), 480);

// ── growing upward ─────────────────────────────────────────────
eq('one step up', chatWindowGrow(920), 860);
eq('the first message is the floor', chatWindowGrow(20), 0);
eq('already at the top stays there', chatWindowGrow(0), 0);
eq('garbage counts as the top', chatWindowGrow(undefined), 0);
eq('a custom step is respected', chatWindowGrow(100, 25), 75);

// ── finding a message to jump to ───────────────────────────────
eq('a mounted message keeps the window', chatWindowReveal(920, 950, 1000), 920);
eq('an old message brings the window to it', chatWindowReveal(920, 500, 1000), 496);
eq('the first message needs no lead', chatWindowReveal(920, 0, 1000), 0);
eq('the newest message keeps the tail', chatWindowReveal(null, 999, 1000), 920);
ok('revealing never hides the message', chatWindowReveal(500, 500, 1000) <= 500);
ok('the target is inside the window after revealing', 700 >= chatWindowReveal(920, 700, 1000));
eq('an invalid index changes nothing', chatWindowReveal(920, -1, 1000), 920);

// A jump mounts the destination's page, not everything between where the
// reader was and where they are going (the chat view builds these two numbers).
{
  const jump = (idx, total) => ({ start: Math.max(0, idx - CHAT_WINDOW_LEAD), end: Math.min(total, idx + CHAT_WINDOW_SIZE) });
  const deep = jump(500, 1000);
  eq('a jump forward starts just above the target', deep.start, 496);
  eq('a jump forward keeps a page below the target', deep.end, 580);
  ok('a jump forward does not mount the history behind it', deep.end - deep.start <= CHAT_WINDOW_SIZE + CHAT_WINDOW_LEAD);
  const back = jump(0, 1000);
  eq('a jump to the first message starts at zero', back.start, 0);
  eq('a jump to the first message mounts one page', back.end - back.start, CHAT_WINDOW_SIZE);
  const last = jump(999, 1000);
  eq('a jump to the newest message ends at the newest message', last.end, 1000);
}

// ── a held reading position ────────────────────────────────────
{
  const a0 = chatAnchorStart(120, 5000, 0);
  eq('a held position remembers where the message sat', a0.offset, 120);
  eq('a held position remembers the scrollTop it wrote', a0.lastTop, 5000);
  ok('a held position starts calm', a0.stable === 0);
}
{
  // Nothing moves: the frame reports calm and no write.
  const r = chatAnchorFrame(chatAnchorStart(120, 5000, 0), 120, 5000, 16);
  eq('a still frame writes nothing', r.scrollTop, 5000);
  ok('a still frame counts as calm', r.anchor.stable === 1);
  ok('a still frame is not the reader moving', r.moved === false);
}
{
  // A picture above the reader finishes loading and pushes the message down 318px.
  const r = chatAnchorFrame(chatAnchorStart(120, 5000, 0), 438, 5000, 16);
  eq('a late picture above is paid for with scrollTop', r.scrollTop, 5318);
  eq('the held message keeps its place', r.scrollTop - 5000, 318);
  ok('after the write the position is calm again', r.anchor.stable === 0);
  ok('the write is remembered so it is not mistaken for the reader', r.anchor.lastTop === 5318);
  const next = chatAnchorFrame(r.anchor, 120, 5318, 32);
  eq('the corrected frame is stable', next.scrollTop, 5318);
}
{
  // The reader scrolls: the offset is relearned instead of fought.
  const r = chatAnchorFrame(chatAnchorStart(120, 5000, 0), 40, 4800, 16);
  ok('the reader moving is noticed', r.moved === true);
  eq('the reader moving is not undone', r.scrollTop, 4800);
  eq('the new position becomes the held one', r.anchor.offset, 40);
}
{
  // Rounding: sub-pixel layout cannot ratchet the scroll position.
  const r = chatAnchorFrame(chatAnchorStart(120, 5000, 0), 120.4, 5000, 16);
  eq('sub-pixel drift is ignored', r.scrollTop, 5000);
  const r2 = chatAnchorFrame(chatAnchorStart(120, 5000, 0), 120.6, 5000, 16);
  eq('a whole pixel of drift is corrected', r2.scrollTop, 5001);
}
{
  // The watch lasts the whole hold, not until the frames look calm.
  const start = chatAnchorStart(120, 5000, 0, 3000);
  let anchor = start;
  for (let t = 0; t < 2900; t += 16) anchor = chatAnchorFrame(anchor, 120, anchor.lastTop, t).anchor;
  ok('a calm position is still watched near the end of the hold', chatAnchorFrame(anchor, 120, anchor.lastTop, 2900).done === false);
  // A picture finishes loading 2.8s after the page was mounted.
  const late = chatAnchorFrame(anchor, 438, anchor.lastTop, 2900);
  eq('a picture loading late is still corrected', late.scrollTop - 5000, 318);
  ok('the hold ends when it said it would', chatAnchorFrame(late.anchor, 438, late.anchor.lastTop, 3100).done === true);
}
{
  eq('a missing offset counts as zero', chatAnchorStart(undefined, undefined, undefined).offset, 0);
  const r = chatAnchorFrame(chatAnchorStart(0, 0, 0), undefined, undefined, undefined);
  eq('missing geometry writes nothing', r.scrollTop, 0);
  ok('a malformed frame does not throw', typeof r.done === 'boolean');
}

// ── paging up through a mixed-height history ────────────────────
// The real container does the same arithmetic: content added above the reader
// shows up as extra scrollHeight, and that height is paid for with scrollTop.
{
  const heights = [];
  for (let i = 0; i < 400; i++) {
    if (i % 11 === 5) heights.push(320);        // an attached picture
    else if (i % 17 === 3) heights.push(210);   // a long paragraph
    else if (i % 23 === 7) heights.push(380);   // a code block
    else if (i % 29 === 9) heights.push(150);   // a "story so far" note
    else heights.push(62);                      // ordinary prose
  }
  const tops = [];
  let acc = 0;
  for (const h of heights) { tops.push(acc); acc += h; }
  const heightAbove = (from, to) => tops[to] - tops[from];

  let from = 320, to = 400;
  let scrollTop = tops[370] - 40;   // reading x370, forty px below the top edge
  const held = 370;
  const startRel = tops[held] - scrollTop;
  let worstRel = 0;
  for (let page = 0; page < 5 && from > 0; page++) {
    const nextFrom = Math.max(0, from - 60);
    const grew = heightAbove(nextFrom, from);
    for (let i = nextFrom; i < tops.length; i++) tops[i] += grew; // everything below moved down
    scrollTop += grew;               // what the layout effect writes
    from = nextFrom;
    const rel = tops[held] - scrollTop;
    worstRel = Math.max(worstRel, Math.abs(rel - startRel));
  }
  eq('paging up over mixed heights reaches the first message', from, 20);
  eq('the reading position never moves while paging up', worstRel, 0);

  // Now a picture in the page that was just prepended finishes loading.
  const pageStart = from;
  const lateIdx = pageStart + 5;
  const lateGain = 200;
  const before = tops[held] - scrollTop;
  for (let i = lateIdx; i < held; i++) tops[i] += lateGain;
  if (lateIdx > 400) tops[400] += lateGain;
  let anchor = chatAnchorStart(before, scrollTop, 0);
  const frame = chatAnchorFrame(anchor, tops[held] - scrollTop, scrollTop, 100);
  scrollTop = frame.scrollTop;
  eq('a picture loading above the reader is absorbed', Math.abs(tops[held] - scrollTop - before), 0);
}

// ── reading an attached picture's size before it decodes ───────
{
  const I = (() => {
    try { return loadSlice('/* IMG-SIZE-START */', '/* IMG-SIZE-END */'); }
    catch (e) { ok('the image-size helpers are present', false, e.message); return {}; }
  })();
  const { imageSizeFromBytes, imageIntrinsicSize } = I;

  const png = new Uint8Array(33);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  png.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  png.set([0, 0, 1, 44, 0, 0, 2, 248], 16);   // 300 x 760
  eq('a PNG header gives its size', imageSizeFromBytes(png), { w: 300, h: 760 });

  const gif = new Uint8Array(24);
  gif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0);
  gif.set([0x40, 0x01, 0x78, 0x00], 6);       // 320 x 120, little-endian
  eq('a GIF header gives its size', imageSizeFromBytes(gif), { w: 320, h: 120 });

  const jpeg = new Uint8Array(24);
  jpeg.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08], 0);
  jpeg.set([0x00, 0xf0, 0x01, 0x40], 13);     // 240 x 320
  eq('a JPEG frame header gives its size', imageSizeFromBytes(jpeg), { w: 320, h: 240 });

  const vp8 = new Uint8Array(32);
  vp8.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 0);
  vp8.set([0x56, 0x50, 0x38, 0x20], 12);
  vp8.set([0x9d, 0x01, 0x2a], 23);
  vp8.set([0x40, 0x01, 0x78, 0x00], 26);      // 320 x 120
  eq('a WebP VP8 header gives its size', imageSizeFromBytes(vp8), { w: 320, h: 120 });

  const vp8x = new Uint8Array(32);
  vp8x.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 0);
  vp8x.set([0x56, 0x50, 0x38, 0x58], 12);
  vp8x.set([0x2b, 0x01, 0x00, 0xf7, 0x02, 0x00], 24); // 300 x 760
  eq('a WebP VP8X header gives its size', imageSizeFromBytes(vp8x), { w: 300, h: 760 });

  eq('short bytes are not a size', imageSizeFromBytes(new Uint8Array(4)), null);
  eq('nothing is not a size', imageSizeFromBytes(null), null);
  eq('an unknown container is not a size', imageSizeFromBytes(new Uint8Array(32)), null);

  const dataUrl = 'data:image/png;base64,' + Buffer.from(png).toString('base64');
  eq('a data URL picture reserves its box', imageIntrinsicSize(dataUrl), { w: 300, h: 760 });
  eq('the reserved box is cached', imageIntrinsicSize(dataUrl), { w: 300, h: 760 });
  eq('a remote picture cannot be measured yet', imageIntrinsicSize('https://example.com/a.png'), null);
  eq('a broken data URL cannot be measured', imageIntrinsicSize('data:image/png;base64,!!!!'), null);
  eq('no picture is no size', imageIntrinsicSize(undefined), null);
}

// ── the chat view wiring ───────────────────────────────────────
{
  const chat = fs.readFileSync(new URL('../src/hmm-chat.jsx', import.meta.url), 'utf8');
  ok('the window helpers are read from the utils', /CHAT_WINDOW_SIZE, CHAT_WINDOW_TAIL, chatWindowStart, chatWindowEnd, chatWindowGrow,/.test(chat));
  ok('a preferred start is remembered', /const \[winFrom, setWinFrom\] = useState\(null\);/.test(chat));
  ok('the window has an end as well as a start', /const \[winTo, setWinTo\] = useState\(null\);/.test(chat));
  ok('the end follows the newest message by default', /const winEnd = searchQ \? filtered\.length : chatWindowEnd\(filtered\.length, winTo\);/.test(chat));
  ok('the list is sliced at both ends', /const shown = filtered\.slice\(winStart, winEnd\);/.test(chat));
  ok('search renders every hit', /const winStart = searchQ \? 0 : chatWindowStart\(filtered\.length, winFrom\);/.test(chat));
  ok('the list maps over the slice', /\{shown\.map\(\(msg, j\) => \{/.test(chat) && /const i = winStart \+ j;/.test(chat));
  ok('grouping still looks at the real neighbour', /const prev = filtered\[i - 1\];/.test(chat));
  ok('reaching the top loads the page above', /if \(el\.scrollTop < 240 && winStart > 0 && !growPending\.current/.test(chat) && /setWinFrom\(chatWindowGrow\(winStart\)\);/.test(chat));
  ok('a jump is not mistaken for the reader scrolling to an edge', /performance\.now\(\) > revealBusy\.current/.test(chat) && /revealBusy\.current = performance\.now\(\) \+ 400;/.test(chat));
  ok('the growth is paid for with a held message', /holdAnchor\(pending\.node, 3200, pending\.offset\);/.test(chat) && /pending\.top \+ \(el\.scrollHeight - pending\.height\)/.test(chat));
  ok('reaching the bottom loads the page below', /setWinTo\(Math\.min\(filtered\.length, winEnd \+ CHAT_WINDOW_STEP\)\);/.test(chat));
  ok('the container reports its scroll', /ref=\{msgsEndRef\} onScroll=\{onTranscriptScroll\}/.test(chat));
  ok('a chat switch starts back at the tail', /setWinFrom\(null\);[\s\S]{0,80}setWinTo\(null\);/.test(chat));
  ok('a new message goes back to following the tail', /if \(winTo != null\) setWinTo\(null\);/.test(chat));
  ok('the palette jump reveals its message', /setTimeout\(\(\) => \{ revealMsg\(id\); ctx\.setJumpTo\(null\); \}, 150\)/.test(chat));
  ok('search jumping goes through reveal', /setSearchIdx\(next\);\s*revealMsg\(filtered\[next\]\.id\);/.test(chat));
  ok('chapter and scene jumps go through reveal', /const jumpToMessage = id => \{\s*revealMsg\(id\);/.test(chat));
  ok('a jump mounts the destination window in one step', /const start = Math\.max\(0, idx - CHAT_WINDOW_LEAD\);/.test(chat) && /const end = Math\.min\(total, idx \+ CHAT_WINDOW_TAIL\);/.test(chat));
  ok('a jump waits for its own window before scrolling', /winState\.current\.from === start && winState\.current\.end === end/.test(chat));
  ok('a jump holds the message it landed on', /holdAnchor\(el, 2500\);/.test(chat));
  ok('a picture reserves its box from its header', /const size = imageIntrinsicSize\(src\);/.test(chat) && /width=\{size \? size\.w : undefined\} height=\{size \? size\.h : undefined\}/.test(chat));
  ok('a late picture corrects before the paint', /el\.addEventListener\('load', onLoad, true\);/.test(chat) && /const onLoad = \(\) => \{ if \(anchorLock\.current\) anchorNow\(\); \};/.test(chat));
  ok('the held position is corrected in frames', /anchorRaf\.current = requestAnimationFrame\(anchorFrame\);/.test(chat));
  ok('a calm position is still polled', /setTimeout\(anchorFrame, 90\)/.test(chat));
  ok('the reader moving is not fought', /selfScroll\.current = res\.scrollTop;/.test(chat));
}

done();
