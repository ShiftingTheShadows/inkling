// G18: the live assist sidebar. The diff is computed in the app from plain
// replacement text — never parsed from the model — so its shape and its
// invariants are pinned here, together with the wiring that makes the panel
// stream and stop.
import { loadSlice, makeRunner } from './harness.js';
import fs from 'node:fs';

const { eq, ok, done } = makeRunner();

const load = (start, end) => {
  try { return loadSlice(start, end); }
  catch (e) { ok(`slice ${start} is loadable`, false, e.message); return {}; }
};

const D = load('/* ASSIST-DIFF-START */', '/* ASSIST-DIFF-END */');
const { assistDiff, assistDiffStats, assistCleanText, assistStreamText, assistTokenize } = D;

const kinds = segs => segs.map(s => s.kind);
const kept = segs => segs.filter(s => s.kind !== 'add').map(s => s.text).join('');
const applied = segs => segs.filter(s => s.kind !== 'del').map(s => s.text).join('');

// ── tokenizing ─────────────────────────────────────────────────
{
  eq('words and the spaces between them are tokens', assistTokenize('one two'), ['one', ' ', 'two']);
  eq('newlines are their own token', assistTokenize('a\nb'), ['a', '\n', 'b']);
  eq('no text is no tokens', assistTokenize(null), []);
  eq('tokens reassemble the original', assistTokenize('  a  b\nc  ').join(''), '  a  b\nc  ');
  eq('punctuation is its own token', assistTokenize('down.'), ['down', '.']);
  eq('a quote is its own token', assistTokenize('“no”'), ['“', 'no', '”']);

  const extend = assistDiff('She sets the lantern down.', 'She sets the lantern down and says hi');
  eq('splitting punctuation keeps an extension readable', kinds(extend), ['same', 'del', 'add']);
  eq('only the full stop is removed', extend[1].text, '.');
  eq('the clause that follows is the addition', extend[2].text, ' and says hi');
}

// ── the diff itself ────────────────────────────────────────────
{
  eq('identical text is one unchanged run', assistDiff('same line', 'same line'), [{ kind: 'same', text: 'same line' }]);
  eq('two blanks are nothing', assistDiff('', ''), []);
  eq('from nothing, everything is an addition', assistDiff('', 'a new line'), [{ kind: 'add', text: 'a new line' }]);
  eq('clearing the draft is one removal', assistDiff('a draft', ''), [{ kind: 'del', text: 'a draft' }]);
  eq('null base is treated as empty', kinds(assistDiff(null, 'x')), ['add']);

  const swap = assistDiff('the cat sat', 'the dog sat');
  eq('a swapped word is a removal then an addition', kinds(swap), ['same', 'del', 'add', 'same']);
  eq('the unchanged head survives', swap[0].text, 'the ');
  eq('the removed word is the old one', swap[1].text, 'cat');
  eq('the added word is the new one', swap[2].text, 'dog');
  eq('the unchanged tail survives', swap[3].text, ' sat');

  const append = assistDiff('she waits', 'she waits, listening');
  eq('an appended clause leaves the head untouched', append[0], { kind: 'same', text: 'she waits' });
  eq('the appended clause is one addition', append[1], { kind: 'add', text: ', listening' });
  eq('accepting an append reproduces the suggestion', applied(append), 'she waits, listening');
  eq('keeping the base reproduces the draft', kept(append), 'she waits');

  const cut = assistDiff('One long sentence, and then another one.', 'One long sentence.');
  eq('a cut keeps the kept text byte-identical', kept(cut), 'One long sentence, and then another one.');
  eq('a cut applies to the suggestion', applied(cut).trim(), 'One long sentence.');

  // The two properties the sidebar relies on: what Accept would produce, and
  // what the draft already says.
  const pairs = [
    ['', 'first words'],
    ['draft', 'draft'],
    ['draft', ''],
    ['a b c d e', 'a x c d e'],
    ['A line.\n\nAnother line.', 'A line.\n\nA longer another line.'],
    ['she said “no”', 'she said “never”'],
    ['  spaced   out  ', 'spaced out'],
  ];
  pairs.forEach(([a, b]) => {
    const segs = assistDiff(a, b);
    eq(`the applied diff equals the suggestion: ${JSON.stringify(b)}`, applied(segs), b);
    eq(`the kept diff equals the draft: ${JSON.stringify(a)}`, kept(segs), a);
  });

  const sameOnly = assistDiff('one two three', 'one two three');
  eq('no change reports no additions', assistDiffStats(sameOnly), { added: 0, removed: 0 });
  const mixed = assistDiff('the cat sat on the mat', 'the dog sat on the rug');
  eq('stats count the words added', assistDiffStats(mixed).added, 2);
  eq('stats count the words removed', assistDiffStats(mixed).removed, 2);
  eq('stats survive junk', assistDiffStats(null), { added: 0, removed: 0 });

  // A pasted novel falls back to a coarse diff instead of stalling a frame.
  const huge = Array.from({ length: 700 }, (_, i) => `w${i}`).join(' ');
  const coarse = assistDiff(huge, huge + ' more');
  eq('very long text falls back to a coarse diff', kinds(coarse), ['del', 'add']);
  eq('a coarse diff still applies cleanly', applied(coarse), huge + ' more');
}

// ── cleaning what the model sends ──────────────────────────────
{
  eq('a fence is stripped', assistCleanText('```text\nhello there\n```'), 'hello there');
  eq('quotes around the whole line are stripped', assistCleanText('"hello there"'), 'hello there');
  eq('smart quotes are stripped too', assistCleanText('“hello there”'), 'hello there');
  eq('inner quotes survive', assistCleanText('"she said "no""'), 'she said "no"');
  eq('whitespace is trimmed', assistCleanText('\n  hello  \n'), 'hello');
  eq('nothing stays nothing', assistCleanText(null), '');

  eq('a streamed opening fence is dropped', assistStreamText('```text\nhello'), 'hello');
  eq('a streamed leading quote is dropped', assistStreamText('“hello'), 'hello');
  eq('a streamed tail is left alone', assistStreamText('hello "there"'), 'hello "there"');
  ok('the stream keeps a trailing space', assistStreamText('hello ').endsWith(' '));
}

// ── wiring ─────────────────────────────────────────────────────
{
  const chat = fs.readFileSync(new URL('../src/hmm-chat.jsx', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  ok('the assist renders as a docked sidebar', /className="assist-side"/.test(chat));
  ok('the diff is rendered from the pure helper', /assistDiff\(base, next\)/.test(chat) && /AssistDiffView/.test(chat));
  ok('additions and removals get their own elements', /className="ast-add"/.test(chat) && /className="ast-del"/.test(chat));
  ok('the review is shown against the draft, not just the raw suggestion',
    /assistScopeSplice\(assistReview\.original, assistReview\.scope, assistReviewText\(assistReview\)\)\.value/.test(chat));
  ok('assists stream through callAI', /callAI\(fakeMsgs, fakeChar, settingsNow, onAssistChunk/.test(chat));
  ok('a stop aborts the stream', /assistAbort\.current\.abort\(\)/.test(chat) && /signal: ctl\.signal/.test(chat));
  ok('the panel can be opened from the header', /AI Assist \(Ctrl\+\.\)/.test(chat));
  ok('the panel can be opened with a shortcut', /e\.key === '\.' && ctx\.currentChar/.test(chat));
  ok('the composer buttons open the panel with their mode', /setAssistOpen\(true\); setAssistMode\(mode\)/.test(chat));
  ok('green additions are styled', /\.ast-add \{/.test(css) && /\.ast-del \{/.test(css));
  ok('the sidebar is styled', /\.assist-side \{/.test(css) && /\.assist-side-controls \{/.test(css));
}

done();
