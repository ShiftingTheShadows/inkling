// G19: the assist works on messages too — a whole reply, or the span the user
// selected — and the character assist reviews its proposals as the same
// green/red diff. The span resolution is pure and pinned here; the wiring is
// checked structurally.
import { loadSlice, makeRunner } from './harness.js';
import fs from 'node:fs';

const { eq, ok, done } = makeRunner();

const load = (start, end) => {
  try { return loadSlice(start, end); }
  catch (e) { ok(`slice ${start} is loadable`, false, e.message); return {}; }
};

// The target helpers sit on top of the scope helpers, so both regions are
// loaded together for the slice to have its dependencies.
const T = load('/* ASSIST-SCOPE-START */', '/* ASSIST-TARGET-END */');
const { assistSelectionIn, assistMessageTarget, assistTargetSplice } = T;

const msg = 'She sets the lantern down and says “You kept the fire going.” Her hand finds the burn at her wrist.';

// ── finding the selection inside the source ────────────────────
{
  eq('a plain selection is located', assistSelectionIn(msg, 'her wrist'), { start: msg.indexOf('her wrist'), end: msg.indexOf('her wrist') + 9, matched: true });
  eq('surrounding whitespace is trimmed before the search', assistSelectionIn(msg, '   her wrist  ').start, msg.indexOf('her wrist'));
  eq('dialogue matched without the rendered quotes', assistSelectionIn(msg, 'You kept the fire going.').matched, true);
  eq('a selection that is not in the source is refused',
    assistSelectionIn(msg, 'something the model invented'), { start: 0, end: msg.length, matched: false });
  eq('an empty selection means the whole message',
    assistSelectionIn(msg, '   '), { start: 0, end: msg.length, matched: false });
  eq('no base is no selection', assistSelectionIn(null, 'x').matched, false);
}

// ── the target object ─────────────────────────────────────────
{
  const whole = assistMessageTarget(msg, '', { msgId: 'm1', author: 'Mira' });
  eq('a target remembers the message', whole.msgId, 'm1');
  eq('a target remembers who wrote it', whole.author, 'Mira');
  eq('a target keeps the full message as its base', whole.base, msg);
  eq('no selection scopes to the whole message', whole.scope, { scoped: false, text: msg, start: 0, end: msg.length });
  eq('a whole-message target is not marked selected', whole.selected, false);

  const part = assistMessageTarget(msg, 'her wrist', { msgId: 'm1', author: 'Mira' });
  eq('a located selection scopes to that span', part.scope, { scoped: true, text: 'her wrist', start: msg.indexOf('her wrist'), end: msg.indexOf('her wrist') + 9 });
  eq('a located selection is marked selected', part.selected, true);

  const lost = assistMessageTarget(msg, 'text the renderer added', { msgId: 'm2' });
  eq('an unlocatable selection falls back to the whole message', lost.scope.scoped, false);
  eq('an unnamed author gets a readable default', lost.author, 'the character');
}

// ── writing the result back ────────────────────────────────────
{
  const target = assistMessageTarget(msg, 'her wrist', { msgId: 'm1' });
  const spliced = assistTargetSplice(target, 'the burn at her wrist');
  eq('a fragment rewrite keeps the rest of the message',
    spliced.value, msg.replace('her wrist', 'the burn at her wrist'));
  eq('the caret lands after the replacement', spliced.start, msg.indexOf('her wrist') + 'the burn at her wrist'.length);

  const whole = assistMessageTarget('short line', '', { msgId: 'm9' });
  eq('a whole-message rewrite replaces the message', assistTargetSplice(whole, 'a new line').value, 'a new line');
  eq('a missing target still yields its text', assistTargetSplice(null, 'plain').value, 'plain');
  eq('a non-message target is treated as plain text', assistTargetSplice({ kind: 'draft' }, 'plain').value, 'plain');
  eq('no replacement clears the message', assistTargetSplice(whole, null).value, '');
}

// ── the review keeps its span and its target ───────────────────
{
  const R = load('/* ASSIST-REVIEW-START */', '/* ASSIST-REVIEW-END */');
  const target = assistMessageTarget(msg, 'her wrist', { msgId: 'm1', author: 'Mira' });
  const rev = R.assistReviewNext(null, { mode: 'enhance', original: msg, text: 'x', scope: target.scope, target });
  eq('a scoped review keeps its span', rev.scope, target.scope);
  eq('a message review keeps its target', rev.target.msgId, 'm1');
  const plain = R.assistReviewNext(null, { mode: 'write', original: 'draft', text: 'x' });
  eq('a plain review carries no target', plain.target, undefined);
  const retried = R.assistReviewNext(rev, { mode: 'enhance', original: msg, text: 'y', retry: true });
  eq('a retry keeps the target', retried.target.msgId, 'm1');
  eq('a retry keeps the span', retried.scope, target.scope);
}

// ── wiring ─────────────────────────────────────────────────────
{
  const chat = fs.readFileSync(new URL('../src/hmm-chat.jsx', import.meta.url), 'utf8');
  const modals = fs.readFileSync(new URL('../src/hmm-modals.jsx', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  ok('every message offers an assist action', /onAssist\?\.\(msg\.id\)/.test(chat) && /onAssist=\{pickMessageTarget\}/.test(chat));
  ok('a selection in a message offers the assist', /className="assist-sel-btn"/.test(chat) && /pickMessageTarget\(selBar\.msgId, selBar\.text\)/.test(chat));
  ok('the selection is resolved against the message source', /assistMessageTarget\(textOf\(msg\), selection/.test(chat));
  ok('the sidebar says what it is working on', /className="assist-target"/.test(chat));
  ok('the review carries its message target', /\.\.\.\(target \? \{ target \} : \{\}\)/.test(chat));
  ok('a message rewrite is written back into the transcript',
    /assistTargetSplice\(assistReview\.target, v\)/.test(chat) && /editInPlace\(targetId, out\.value\)/.test(chat));
  ok('a message review is not dismissed by typing in the composer', /assistReview && !assistReview\.target && v !== assistReview\.original/.test(chat));
  ok('the character assist renders proposals as diffs', /<AssistDiffView/.test(modals) && /assist-edit-block/.test(modals));
  ok('proposals sit outside the chat scroller', /assist-review-strip/.test(modals) && /\.assist-review-strip \{/.test(css));
  ok('applying one field removes just that proposal', /resolveEdits\(index, \[field\]\)/.test(modals));
  ok('dismissing a proposal is possible', /resolveEdits\(i\)/.test(modals));
  ok('the diff component is shared', /\{ ?[^}]*AssistDiffView[^}]*\} = window/.test(modals) && /AssistDiffView \}\);/.test(chat));
  ok('the new affordances are styled', /\.assist-sel-btn \{/.test(css) && /\.assist-edit-block \{/.test(css) && /\.assist-target \{/.test(css));
}

done();
