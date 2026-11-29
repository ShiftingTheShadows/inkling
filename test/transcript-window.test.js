// G11: a long chat mounts only the tail of its transcript, and reaching the
// top of that window mounts the page above it without moving the reader.
import fs from 'node:fs';
import { loadSlice, makeRunner } from './harness.js';

const { eq, ok, done } = makeRunner();

const U = (() => {
  try { return loadSlice('/* WINDOW-START */', '/* WINDOW-END */'); }
  catch (e) { ok('the window helpers are present', false, e.message); return {}; }
})();

const { chatWindowStart, chatWindowGrow, chatWindowReveal } = U;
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

// ── the chat view wiring ───────────────────────────────────────
{
  const chat = fs.readFileSync(new URL('../src/hmm-chat.jsx', import.meta.url), 'utf8');
  ok('the window helpers are read from the utils', /CHAT_WINDOW_SIZE, chatWindowStart, chatWindowGrow, chatWindowReveal \} = window;/.test(chat));
  ok('a preferred start is remembered', /const \[winFrom, setWinFrom\] = useState\(null\);/.test(chat));
  ok('the tail is sliced, not the whole list', /const shown = winStart > 0 \? filtered\.slice\(winStart\) : filtered;/.test(chat));
  ok('search renders every hit', /const winStart = searchQ \? 0 : chatWindowStart\(filtered\.length, winFrom\);/.test(chat));
  ok('the list maps over the slice', /\{shown\.map\(\(msg, j\) => \{/.test(chat) && /const i = winStart \+ j;/.test(chat));
  ok('grouping still looks at the real neighbour', /const prev = filtered\[i - 1\];/.test(chat));
  ok('reaching the top loads the page above', /el\.scrollTop > 240/.test(chat) && /setWinFrom\(chatWindowGrow\(winStart\)\);/.test(chat));
  ok('the growth is paid for with scrollTop', /const grew = el\.scrollHeight - a\.height;/.test(chat) && /el\.scrollTop = a\.top \+ grew;/.test(chat));
  ok('the container reports its scroll', /ref=\{msgsEndRef\} onScroll=\{onTranscriptScroll\}/.test(chat));
  ok('a chat switch starts back at the tail', /setWinFrom\(null\);[\s\S]{0,80}winAnchor\.current = null;/.test(chat));
  ok('the palette jump reveals its message', /setTimeout\(\(\) => \{ revealMsg\(id\); ctx\.setJumpTo\(null\); \}, 150\)/.test(chat));
  ok('search jumping goes through reveal', /setSearchIdx\(next\);\s*revealMsg\(filtered\[next\]\.id\);/.test(chat));
  ok('chapter and scene jumps go through reveal', /const jumpToMessage = id => \{\s*revealMsg\(id\);/.test(chat));
  ok('a reveal grows until the message exists', /setWinFrom\(from\);[\s\S]{0,60}setTimeout\(attempt, 60\)/.test(chat));
  ok('only one growth is in flight at a time', /if \(searchQ \|\| winStart === 0 \|\| winAnchor\.current\) return;/.test(chat));
}

done();
