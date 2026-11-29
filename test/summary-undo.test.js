// G4: undo summarize. Folding is pure and the restore is pure, so the whole
// round trip — exact transcript back, no duplicate, no second undo, no summary
// left behind — is pinned here. The UI wiring is checked structurally and the
// real flow is exercised in the preview.
import { loadSlice, makeRunner } from './harness.js';
import fs from 'node:fs';

const { eq, ok, done } = makeRunner();

const load = (start, end) => {
  try { return loadSlice(start, end); }
  catch (e) { ok(`slice ${start} is loadable`, false, e.message); return {}; }
};

const S = load('/* SUMMARY-UNDO-START */', '/* SUMMARY-UNDO-END */');
const { summaryFold, summaryUndo, summaryUndoable, summaryUndoCount } = S;

// A transcript with the metadata that has to survive: timestamps, branches,
// pinning, images, narration and an edit.
const before = [
  { id: 'm1', role: 'assistant', content: '“You’re late,” she says.', timestamp: '2026-01-01T10:00:00.000Z', branches: ['“You’re late,” she says.', '“Late again.”'], currentBranch: 0 },
  { id: 'm2', role: 'user', content: 'The storm took the road.', timestamp: '2026-01-01T10:01:00.000Z' },
  { id: 'm3', role: 'assistant', content: [{ type: 'text', text: '*She looks up.*' }, { type: 'image', source: { media_type: 'image/png', data: 'AAAA' } }], timestamp: '2026-01-01T10:02:00.000Z', pinned: true },
  { id: 'm4', role: 'user', content: 'I brought the oil.', timestamp: '2026-01-01T10:03:00.000Z', edited: true },
  { id: 'm5', role: 'assistant', content: 'Then you walked it in the dark.', timestamp: '2026-01-01T10:04:00.000Z', charId: 'c1' },
  { id: 'm6', role: 'user', content: 'I did.', timestamp: '2026-01-01T10:05:00.000Z' },
  { id: 'm7', role: 'assistant', content: '*The lamp hisses.*', timestamp: '2026-01-01T10:06:00.000Z' },
  { id: 'm8', role: 'user', content: 'Sit with me.', timestamp: '2026-01-01T10:07:00.000Z' },
  { id: 'm9', role: 'assistant', content: 'For a while.', timestamp: '2026-01-01T10:08:00.000Z' },
];

// ── folding ────────────────────────────────────────────────────
const folded = summaryFold(before, { summary: 'They met at the lighthouse.', id: 's1', at: '2026-01-01T10:09:00.000Z' });
{
  ok('folding produces a result', !!folded);
  eq('the last four messages stay visible', folded.kept.map(m => m.id), ['m6', 'm7', 'm8', 'm9']);
  eq('the folded messages are carried on the summary', folded.msg.hiddenMessages.map(m => m.id), ['m1', 'm2', 'm3', 'm4', 'm5']);
  eq('the summary counts what it folded', folded.msg.summaryCount, 5);
  eq('the summary keeps the ids too', folded.msg.hiddenIds, ['m1', 'm2', 'm3', 'm4', 'm5']);
  eq('the summary is marked as one', folded.msg.isSummary, true);
  eq('the summary content is labelled', folded.msg.content, '[CONTEXT SUMMARY]\nThey met at the lighthouse.');
  eq('the folded message metadata is untouched', folded.msg.hiddenMessages[2], before[2]);
  ok('the folded messages are not in the visible list', !folded.kept.some(m => m.id === 'm1'));
  eq('a chat shorter than the keep has nothing to fold', summaryFold(before.slice(0, 2), { summary: 'x' }), null);
  eq('nothing to fold yields nothing', summaryFold([], { summary: 'x' }), null);
  eq('a keep of zero folds everything', summaryFold(before, { summary: 'x', keep: 0 }).msg.hiddenMessages.length, 9);
  eq('an absurd keep is clamped to the list', summaryFold(before, { summary: 'x', keep: 99 }), null);
}

// ── the round trip ────────────────────────────────────────────
{
  const summary = folded.msg;
  const afterFold = [summary, ...folded.kept];
  eq('the summary is undoable', summaryUndoable(afterFold).index, 0);
  eq('the undo count is what is folded', summaryUndoCount(afterFold), 5);

  const undone = summaryUndo(afterFold);
  ok('undo returns a transcript', !!undone);
  eq('undo restores every message in the original order', undone.messages, before);
  eq('undo reports how many came back', undone.restored, 5);
  eq('the summary uses the id it was given', undone.summaryId, 's1');
  ok('the summary is gone from the transcript', !undone.messages.some(m => m.isSummary));
  eq('nothing is duplicated', new Set(undone.messages.map(m => m.id)).size, undone.messages.length);
  eq('the summary is gone from the stored record too', JSON.stringify(undone.messages).includes('[CONTEXT SUMMARY]'), false);

  // The second undo has nothing to act on.
  eq('a used undo cannot be used again', summaryUndo(undone.messages), null);
  eq('no summary counts as nothing to undo', summaryUndoCount(undone.messages), 0);
}

// ── edge cases ────────────────────────────────────────────────
{
  eq('a plain transcript has nothing to undo', summaryUndo(before), null);
  eq('an empty chat has nothing to undo', summaryUndo([]), null);
  eq('a missing chat has nothing to undo', summaryUndo(undefined), null);
  eq('a legacy summary without its messages cannot be undone',
    summaryUndo([{ id: 'old', isSummary: true, content: '[CONTEXT SUMMARY]\nfolded', summaryCount: 6 }, ...before.slice(-4)]), null);
  eq('a legacy summary is not counted as undoable', summaryUndoCount([{ id: 'old', isSummary: true }, ...before.slice(-4)]), 0);
  eq('a summary with an empty payload is not undoable',
    summaryUndo([{ id: 'old', isSummary: true, hiddenMessages: [] }]), null);

  // A message that somehow exists both in the transcript and on the summary is
  // not restored twice.
  const summary = summaryFold(before, { summary: 'x', id: 's1' }).msg;
  const kept = before.slice(-4);
  const stray = { ...before[0] };
  const withStray = [summary, stray, ...kept];
  const deduped = summaryUndo(withStray);
  eq('an already-present message is not duplicated', deduped.messages.filter(m => m.id === 'm1').length, 1);
  eq('the rest of the folded messages still come back', deduped.restored, 4);

  // Stacked summaries: the newest undo puts back the older summary as it was,
  // and the one after that unwraps the other layer.
  const first = summaryFold(before, { summary: 'first', id: 's-first' }).msg;
  const layer1 = [first, ...before.slice(-4)];
  const grown = [...layer1, { id: 'm10', role: 'user', content: 'Later.', timestamp: '2026-01-01T11:00:00.000Z' },
    { id: 'm11', role: 'assistant', content: 'Much later.', timestamp: '2026-01-01T11:01:00.000Z' },
    { id: 'm12', role: 'user', content: 'Dawn.', timestamp: '2026-01-01T11:02:00.000Z' },
    { id: 'm13', role: 'assistant', content: 'Dawn it is.', timestamp: '2026-01-01T11:03:00.000Z' }];
  const layer2 = summaryFold(grown, { summary: 'second', id: 's-second' }).msg;
  const stacked = [layer2, ...grown.slice(-4)];
  const back1 = summaryUndo(stacked);
  ok('the newest summary unwraps first', back1.messages.some(m => m.id === 's-first'));
  eq('and the older summary is still undoable', summaryUndoCount(back1.messages), 5);
  const back2 = summaryUndo(back1.messages);
  // Everything played survives, including the turns added after the first
  // summary — undo must not roll the conversation back in time.
  eq('the second undo restores the original transcript', back2.messages.map(m => m.id),
    [...before.map(m => m.id), 'm10', 'm11', 'm12', 'm13']);
  eq('and the restored text is byte-identical', back2.messages.slice(0, 9), before);
}

// ── wiring ─────────────────────────────────────────────────────
{
  const chat = fs.readFileSync(new URL('../src/hmm-chat.jsx', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  ok('summarizing goes through the reversible fold', /summaryFold\(messages, \{ summary, id: genId\(\)/.test(chat));
  ok('the old destructive slice is gone', !/const kept = messages\.slice\(-4\)/.test(chat));
  ok('undo is a chat action', /const undoSummary = \(\) => \{/.test(chat) && /summaryUndo\(messages\)/.test(chat));
  ok('the summary message offers restore', /className="msg-summary-undo"/.test(chat) && /onUndoSummary=\{undoSummary\}/.test(chat));
  ok('the header menu offers restore too', /Undo Summary \(\$\{undoableSummary\}/.test(chat));
  ok('a summary cannot be assisted as a draft', /\{!msg\.isSummary && <button className="msg-action-btn"/.test(chat));
  ok('deleting a summary warns about what is lost', /it folded away will be gone for good/.test(chat));
  ok('the undo control is styled', /\.msg-summary-undo \{/.test(css));
}

done();
