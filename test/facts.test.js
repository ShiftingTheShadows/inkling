// G17: the per-chat facts ledger. The list operations and the prompt block are
// pure, so they are pinned here; the wiring into a real request is checked in
// the browser against the outgoing payload.
import { loadSlice, makeRunner } from './harness.js';

const { eq, ok, done } = makeRunner();

const load = (start, end) => {
  try { return loadSlice(start, end); }
  catch (e) { ok(`slice ${start} is loadable`, false, e.message); return {}; }
};

const F = load('/* FACTS-START */', '/* FACTS-END */');
const { addFact, updateFact, deleteFact, factsPromptBlock, factText } = F;
// The caps are constants inside the region (loadSlice only re-exports
// functions), so they are pinned here as literals: 60 facts, 240 characters.
const FACTS_MAX = 60;
const FACT_TEXT_MAX = 240;

// ── adding ─────────────────────────────────────────────────────
{
  eq('an empty list takes a fact', addFact([], '  Mira has a burn  ', 'f1').map(f => f.text), ['Mira has a burn']);
  eq('the id given is kept', addFact([], 'A fact', 'f1')[0].id, 'f1');
  ok('a generated id is used when none is given', /^f[0-9a-z]+$/.test(addFact([], 'A fact')[0].id));
  eq('blank text is not a fact', addFact([], '   ').length, 0);
  eq('a missing list is safe', addFact(undefined, 'A fact', 'f1').length, 1);
  eq('junk entries are dropped', addFact([null, 'x'], 'A fact', 'f1').length, 1);

  const twice = addFact(addFact([], 'Mira has a burn', 'f1'), '  mira has a BURN ', 'f2');
  eq('the same fact is not recorded twice', twice.length, 1);
  eq('the duplicate keeps the original wording', twice[0].text, 'Mira has a burn');

  let many = [];
  for (let i = 0; i < FACTS_MAX + 5; i++) many = addFact(many, `fact ${i}`, `f${i}`);
  eq('the ledger is capped', many.length, FACTS_MAX);
  eq('the cap drops the oldest', many[0].text, 'fact 5');

  const long = addFact([], 'z'.repeat(600), 'f1')[0].text;
  eq('a very long fact is trimmed', long.length, FACT_TEXT_MAX);
  eq('newlines collapse into one line', factText('a\n\nb   c'), 'a b c');
}

// ── editing ────────────────────────────────────────────────────
{
  const base = addFact(addFact([], 'Mira has a burn', 'f1'), 'She owes Kesh a favour', 'f2');
  const edited = updateFact(base, 'f1', 'Mira has a burn on her left hand');
  eq('an edit changes only its own fact', edited.map(f => f.text), ['Mira has a burn on her left hand', 'She owes Kesh a favour']);
  eq('the other fact keeps its id', edited[1].id, 'f2');
  eq('the edited fact keeps its id', edited[0].id, 'f1');
  ok('an edit stamps a fresh time', typeof edited[0].at === 'string');

  eq('editing an unknown id changes nothing', updateFact(base, 'nope', 'x').length, 2);
  eq('editing to blank deletes the fact', updateFact(base, 'f1', '   ').map(f => f.id), ['f2']);
  eq('a missing list is safe to edit', updateFact(undefined, 'f1', 'x'), []);
}

// ── deleting ───────────────────────────────────────────────────
{
  const base = addFact(addFact([], 'one', 'f1'), 'two', 'f2');
  eq('deleting removes exactly one fact', deleteFact(base, 'f1').map(f => f.text), ['two']);
  eq('deleting an unknown id changes nothing', deleteFact(base, 'nope').length, 2);
  eq('deleting from an empty list is safe', deleteFact(undefined, 'f1'), []);
}

// ── the prompt block ───────────────────────────────────────────
{
  eq('no facts means no block', factsPromptBlock([]), '');
  eq('a missing list means no block', factsPromptBlock(undefined), '');
  eq('blank facts do not make a block', factsPromptBlock([{ text: '   ' }, null]), '');

  const block = factsPromptBlock([{ text: 'Mira has a burn' }, { text: 'She owes Kesh a favour' }]);
  ok('the block is labelled for the model', block.startsWith('[CHAT FACTS — established, keep consistent]'));
  ok('each fact is one bullet', block.includes('\n- Mira has a burn') && block.includes('\n- She owes Kesh a favour'));

  const dupe = factsPromptBlock([{ text: 'Same thing' }, { text: ' same THING ' }]);
  eq('the block does not repeat itself', dupe.split('\n').length, 2);

  const many = [];
  for (let i = 0; i < 60; i++) many.push({ text: `fact ${i}` });
  eq('the block is capped', factsPromptBlock(many).split('\n').length, 41);
}

// ── the recap prompt carries the facts ─────────────────────────
{
  const C = load('/* CHAPTERS-START */', '/* CHAPTERS-END */');
  const { storySoFarPrompt } = C;
  const user = storySoFarPrompt({
    char: { name: 'Mira' },
    messages: [{ id: 'm0', role: 'assistant', content: 'The bar is empty.' }],
    facts: [{ text: 'Mira has a burn on her left hand' }],
  }).user;
  ok('the story-so-far prompt carries the recorded facts', /\[CHAT FACTS[^\]]*\]/.test(user) && user.includes('Mira has a burn on her left hand'));
  ok('the facts sit before the transcript', user.indexOf('Mira has a burn') < user.indexOf('STORY SO FAR'));

  const none = storySoFarPrompt({ char: { name: 'Mira' }, messages: [{ id: 'm0', role: 'assistant', content: 'x' }] }).user;
  ok('a chat with no facts sends no facts block', !/CHAT FACTS/.test(none));
}

done();
