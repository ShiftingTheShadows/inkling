// G16: chapters and the story-so-far recap. Both are pure, so the slicing,
// naming and prompt shape are pinned here without a provider or a browser.
import { loadSlice, makeRunner } from './harness.js';

const { eq, ok, done } = makeRunner();

const load = (start, end) => {
  try { return loadSlice(start, end); }
  catch (e) { ok(`slice ${start} is loadable`, false, e.message); return {}; }
};

const C = load('/* CHAPTERS-START */', '/* CHAPTERS-END */');
const {
  buildChapters, chapterOfMessage, storySoFarPrompt, normalizeStoryRecap, isChapterBreak,
} = C;

const at = n => `2026-01-0${(n % 9) + 1}T0${n % 10}:00:00.000Z`;
const msg = (id, role, content, extra = {}) => ({ id, role, content, timestamp: at(Number(id.replace(/\D/g, '')) || 0), ...extra });

// A short exchange: two turns, no breaks.
const short = [
  msg('m0', 'assistant', 'The bar is empty and the rain is loud.'),
  msg('m1', 'user', 'I take the corner seat.'),
  msg('m2', 'assistant', '“You look like you need the good stuff.”'),
  msg('m3', 'user', 'Maybe I do.'),
];

// ── the shape of a chapter ─────────────────────────────────────
{
  eq('an empty chat has no chapters', buildChapters([]), []);
  eq('a missing list is safe', buildChapters(undefined), []);

  const chs = buildChapters(short);
  eq('a short chat is one chapter', chs.length, 1);
  eq('it starts at the first message', chs[0].startIndex, 0);
  eq('it covers the whole chat', chs[0].endIndex, 3);
  eq('it counts its messages', chs[0].count, 4);
  eq('it points at a real message', chs[0].msgId, 'm0');
  eq('it carries the message ids it owns', chs[0].msgIds, ['m0', 'm1', 'm2', 'm3']);
  eq('it keeps the first message timestamp', chs[0].at, at(0));
  eq('a chapter is not marked as a break', chs[0].isBreak, false);
}

// ── boundaries ─────────────────────────────────────────────────
{
  eq('a scene break is recognised', isChapterBreak('---'), true);
  eq('asterisks are a break too', isChapterBreak('***'), true);
  eq('a short dash run is not', isChapterBreak('--'), false);
  eq('prose is not a break', isChapterBreak('She turns away.'), false);

  const withBreak = [
    ...short,
    msg('m4', 'user', '---'),
    msg('m5', 'assistant', 'Morning. The bar is being mopped.'),
    msg('m6', 'user', 'I come down the stairs.'),
    msg('m7', 'assistant', '“You slept in the storeroom again.”'),
  ];
  const chs = buildChapters(withBreak);
  eq('a scene break starts a second chapter', chs.length, 2);
  eq('the second chapter begins at the break', chs[1].startIndex, 4);
  eq('the break message owns the chapter', chs[1].msgId, 'm4');
  eq('the new chapter is flagged as a break', chs[1].isBreak, true);

  // A break one message in would make a one-message chapter, which reads as a
  // glitch, so it is folded into the chapter above instead.
  const earlyBreak = [msg('m0', 'assistant', 'A room.'), msg('m1', 'user', '---'), msg('m2', 'assistant', 'Same room.')];
  eq('a break too early to be a chapter is skipped', buildChapters(earlyBreak).length, 1);
}

// ── the turn fallback ──────────────────────────────────────────
{
  // Alternating turns, so every even index is a user message.
  const many = [];
  for (let i = 0; i < 16; i++) many.push(msg(`m${i}`, i % 2 ? 'assistant' : 'user', `line ${i}`));

  const chs = buildChapters(many, { every: 4 });
  eq('turn count splits a chat that has no breaks', chs.length, 2);
  eq('the split lands on the fourth turn', chs.map(c => c.startIndex), [0, 8]);

  const long = [];
  for (let i = 0; i < 30; i++) long.push(msg(`m${i}`, i % 2 ? 'assistant' : 'user', `line ${i}`));
  eq('the default cadence is twelve turns', buildChapters(long).map(c => c.startIndex), [0, 24]);

  eq('a cadence below two is clamped, not obeyed', buildChapters(many, { every: 1 }).length, buildChapters(many, { every: 2 }).length);
}

// ── what does not count ────────────────────────────────────────
{
  const withSummary = [
    msg('m0', 'assistant', 'A room.'),
    msg('m9', 'assistant', '[CONTEXT SUMMARY] folded', { isSummary: true }),
    msg('m1', 'assistant', 'Same room.'),
    msg('m2', 'user', 'I sit.'),
  ];
  const chs = buildChapters(withSummary);
  eq('a context summary is not a message in a chapter', chs[0].msgIds, ['m0', 'm1', 'm2']);
  eq('a context summary does not start a chapter', chs.length, 1);
}

// ── naming ─────────────────────────────────────────────────────
{
  const spoken = [msg('m0', 'assistant', 'He shrugs. “Where were you last night?”'), msg('m1', 'user', 'Out.')];
  eq('a chapter is named after its first spoken line', buildChapters(spoken)[0].title, 'Where were you last night?');

  const prose = [msg('m0', 'assistant', 'Rain hammers the **tin roof** and nobody comes in.'), msg('m1', 'user', 'I wait.')];
  eq('markdown is stripped from a prose title', buildChapters(prose)[0].title, 'Rain hammers the tin roof and nobody comes in.');

  const long = [msg('m0', 'assistant', 'x'.repeat(90)), msg('m1', 'user', 'ok')];
  const longTitle = buildChapters(long)[0].title;
  eq('a long title is shortened with an ellipsis', [longTitle.length, longTitle.endsWith('…')], [53, true]);

  const brk = [msg('m0', 'assistant', '---'), msg('m1', 'assistant', 'Snow.'), msg('m2', 'user', 'Cold.'), msg('m3', 'assistant', '“It is.”')];
  eq('a chapter opening on a break is named after what follows', buildChapters(brk)[0].title, 'It is.');

  const noText = [msg('m0', 'assistant', ''), msg('m1', 'assistant', ''), msg('m2', 'user', '')];
  eq('a chapter with no words falls back to its number', buildChapters(noText)[0].title, 'Chapter 1');
}

// ── lookups ────────────────────────────────────────────────────
{
  const withBreak = [
    ...short,
    msg('m4', 'user', '---'),
    msg('m5', 'assistant', 'Morning.'),
    msg('m6', 'user', 'Downstairs.'),
    msg('m7', 'assistant', '“Sleep well?”'),
  ];
  const chs = buildChapters(withBreak);
  eq('a message resolves to its chapter', chapterOfMessage(chs, 'm5'), 1);
  eq('the first chapter is index zero', chapterOfMessage(chs, 'm0'), 0);
  eq('an unknown message resolves to nothing', chapterOfMessage(chs, 'nope'), -1);
  eq('an empty chapter list resolves to nothing', chapterOfMessage([], 'm0'), -1);
}

// ── the recap prompt ───────────────────────────────────────────
{
  const { system, user } = storySoFarPrompt({ char: { name: 'Mira' }, persona: { name: 'Ash' }, messages: short, scope: 'Where were you last night?' });
  ok('the recap asks for prose plus open threads', /OPEN THREADS:/.test(system) && /plain prose/i.test(system));
  ok('the recap names the character', user.includes('CHARACTER: Mira'));
  ok('the recap names the persona', user.includes('PLAYED BY: Ash'));
  ok('the recap says what it covers', user.includes('THIS RECAP COVERS: Where were you last night?'));
  ok('the recap keeps the transcript in order', user.indexOf('I take the corner seat.') < user.indexOf('Maybe I do.'));
  ok('a narrator line is labelled', /NARRATOR:/.test(storySoFarPrompt({ char: { name: 'Mira' }, messages: [msg('m0', 'user', 'It rains.', { narrator: true })] }).user));
  ok('a group member speaks under their own name', /Kesh:/.test(storySoFarPrompt({ char: { name: 'Mira' }, messages: [msg('m0', 'assistant', 'Hello.', { charName: 'Kesh' })] }).user));

  const huge = [msg('m0', 'assistant', 'y'.repeat(5000)), msg('m1', 'user', 'and?')];
  ok('one huge message is trimmed to keep the prompt small', storySoFarPrompt({ char: { name: 'Mira' }, messages: huge }).user.length < 3000);

  const empty = storySoFarPrompt({ char: { name: 'Mira' }, messages: [] }).user;
  ok('an empty chat says so plainly', /nothing has been played/i.test(empty));
}

{
  eq('fences are stripped from a recap', normalizeStoryRecap('```\nThey met at the bar.\n```'), 'They met at the bar.');
  eq('a chatty preamble is dropped', normalizeStoryRecap("Here's the story so far: they met."), 'they met.');
  eq('an empty answer stays empty', normalizeStoryRecap('   '), '');
  eq('a missing answer is empty, not undefined', normalizeStoryRecap(undefined), '');
  const long = normalizeStoryRecap('z'.repeat(5000));
  eq('a runaway recap is capped', [long.length, long.endsWith('…')], [4001, true]);
}

done();
