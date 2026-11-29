// G5: the newest reply can be retold — rewritten, punched up, shortened,
// lengthened or narrated — and the result is kept as another branch, so the
// reply it came from is one swipe away. The prompts and the branch write are
// pure, so they are pinned here; the panel wiring is checked against the source.
import fs from 'node:fs';
import { loadSlice, makeRunner } from './harness.js';

const { eq, ok, done } = makeRunner();

const load = (start, end) => {
  try { return loadSlice(start, end); }
  catch (e) { ok(`slice ${start} is loadable`, false, e.message); return {}; }
};

const VARY = load('/* MSG-VARY-START */', '/* MSG-VARY-END */');
const REVIEW = load('/* ASSIST-REVIEW-START */', '/* ASSIST-REVIEW-END */');
const { msgVaryActions, msgVaryAction, msgVaryPrompt, msgVaryBranch } = VARY;
const MSG_VARY_ACTIONS = msgVaryActions();

// ── the five actions ───────────────────────────────────────────
eq('the five variations are offered in order',
  (MSG_VARY_ACTIONS || []).map(a => a.id), ['rewrite', 'punchup', 'shorter', 'longer', 'narrate']);
ok('every action carries a label and a one-line hint',
  (MSG_VARY_ACTIONS || []).every(a => a.label && a.hint && a.rule && a.ask));
eq('an unknown action resolves to nothing', msgVaryAction('shout'), null);
eq('a known action resolves by id', msgVaryAction('shorter')?.label, 'SHORTER');

// ── prompts ────────────────────────────────────────────────────
const msg = 'She slides the coin back across the table.';
const p = msgVaryPrompt('longer', { text: msg, speaker: 'Aria', persona: 'Mira', context: 'Mira: Keep it.\nAria: No.' });
ok('the prompt carries the message to retell', p.user.includes(msg));
ok('the prompt names the speaker', p.system.includes('Aria'));
ok('the prompt names the player persona when there is one', p.system.includes('Mira'));
ok('the prompt carries a context excerpt', p.user.includes('Mira: Keep it.'));
ok('every action forbids new story', (MSG_VARY_ACTIONS || []).every(a =>
  /never add events|no new events|not already there/i.test(msgVaryPrompt(a.id, { text: msg }).system)));
ok('the shorter action asks to condense', /condense/i.test(msgVaryPrompt('shorter', { text: msg }).user));
ok('the narrate action asks for third-person prose', /third-person/i.test(msgVaryAction('narrate').ask));
eq('an unknown action produces no prompt', msgVaryPrompt('shout', { text: msg }), null);
eq('an empty message produces no prompt', msgVaryPrompt('rewrite', { text: '   ' }), null);

// ── branch write ───────────────────────────────────────────────
const base = { id: 'm1', role: 'assistant', content: msg, branches: ['An older take.', msg], currentBranch: 1 };
const branched = msgVaryBranch(base, '  She pushes the coin back.  ');
eq('a variation becomes the text on screen', branched.content, 'She pushes the coin back.');
eq('the existing branches are kept', branched.branches, ['An older take.', msg, 'She pushes the coin back.']);
eq('the new branch is the one shown', branched.currentBranch, 2);
eq('the original message is not mutated', base.branches.length, 2);
eq('the branch write is what the toast counts', branched.branches.length, 3);

const virgin = msgVaryBranch({ id: 'm2', role: 'assistant', content: 'Only text.' }, 'New text.');
eq('a message with no branches starts one from its own text', virgin.branches, ['Only text.', 'New text.']);
eq('and shows the variation', virgin.currentBranch, 1);

eq('identical text leaves the message alone', msgVaryBranch(base, msg), base);
eq('empty text leaves the message alone', msgVaryBranch(base, '   '), base);
eq('a missing message is left alone', msgVaryBranch(null, 'x'), null);

// ── the review carries the branch flag ─────────────────────────
{
  const { assistReviewNext } = REVIEW;
  const rev = assistReviewNext(null, { mode: 'vary', original: msg, text: 'Retold.', action: 'punchup', branch: true, target: { kind: 'message', msgId: 'm1', author: 'Aria', base: msg } });
  eq('a variation review is marked as a branch', rev.branch, true);
  eq('it remembers which action produced it', rev.action, 'punchup');
  eq('it keeps the message it belongs to', rev.target.msgId, 'm1');
  eq('it diffs against the original reply', rev.original, msg);
  const next = assistReviewNext(rev, { mode: 'vary', original: msg, text: 'Retold again.', action: 'punchup', branch: true, retry: true, target: rev.target });
  eq('trying again stacks another variant', next.variants.length, 2);
  ok('and stays a branch', next.branch === true && next.action === 'punchup');
  const plain = assistReviewNext(null, { mode: 'enhance', original: 'draft', text: 'Better.' });
  ok('an ordinary rewrite is not a branch', !plain.branch && !plain.action);
}

// ── wiring ─────────────────────────────────────────────────────
{
  const chat = fs.readFileSync(new URL('../src/hmm-chat.jsx', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  ok('the newest reply offers the variation menu', /isLatest && onVary && !msg\.isSummary/.test(chat));
  ok('a failure bubble is not something to retell', /isLatest && onVary && !msg\.isSummary && !msg\.error/.test(chat));
  ok('the menu is built from the action list', /msgVaryActions\(\)\.map\(a =>/.test(chat));
  ok('the footer passes the message to the runner', /onVary\(msg\.id, a\.id\)/.test(chat));
  ok('the transcript hands the runner in', /onVary=\{varyMessage\}/.test(chat));
  ok('the runner asks for the failure instead of error text', /const prompt = msgVaryPrompt\(actionId[\s\S]{0,1600}throwOnError: true/.test(chat));
  ok('accept writes a branch instead of editing the reply', /if \(assistReview\.branch\)[\s\S]{0,900}msgVaryBranch\(m, v\)/.test(chat));
  ok('accept never runs the in-place edit for a branch', !/if \(assistReview\.branch\)[\s\S]{0,900}editInPlace/.test(chat));
  ok('accept reports how many variations exist', /variations, use ‹ › to compare/.test(chat));
  ok('trying a variation again goes back through the runner', /assistReview\.mode === 'vary'[\s\S]{0,200}varyMessage\(assistReview\.target\?\.msgId/.test(chat));
  ok('a failed variation can be retried', /next\.mode === 'vary'[\s\S]{0,160}varyMessage\(next\.opts\.msgId, next\.opts\.actionId/.test(chat));
  ok('the menu and its backdrop are styled', /\.msg-vary-menu \{/.test(css) && /\.msg-vary-backdrop \{/.test(css) && /\.msg-vary-item \{/.test(css));
  ok('the assist sidebar labels a variation by its action',
    /assistReview\.mode === 'vary'/.test(chat) && /msgVaryAction\(assistReview\.action\)\?\.label/.test(chat));
  ok('the accept button says it adds a variation', /ADD VARIATION · CTRL\+↵/.test(chat));
}

done();
