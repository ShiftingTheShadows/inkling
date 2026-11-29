// G10: one sparkle per editor field writes only that field, with the rest of
// the card as context, and leaves a way back.
import fs from 'node:fs';
import { loadSlice, makeRunner } from './harness.js';

const { eq, ok, done } = makeRunner();

const U = (() => {
  try { return loadSlice('/* FIELD-GEN-START */', '/* FIELD-GEN-END */'); }
  catch (e) { ok('the field helpers are present', false, e.message); return {}; }
})();

const { fieldGenFields, fieldGenSpec, fieldGenIsImprove, fieldGenContext, fieldGenPrompt, fieldGenClean, fieldGenApply } = U;

const card = {
  name: 'Aria', tags: 'space, pirates',
  description: 'A sky pirate with a stolen map.',
  personality: 'Dry, watchful, loyal to two people.',
  scenario: 'A tavern at closing time.',
  firstMessage: '*She looks up.* "You are late."',
  exampleDialogues: '{{user}}: hi\n{{char}}: mm.',
  systemPrompt: 'Never explain the map.',
  assistStyle: 'Clipped sentences.',
};

// ── which fields, and their labels ─────────────────────────────
{
  const fields = fieldGenFields();
  eq('six fields can be written', fields.map(f => f.key).sort(), ['description', 'exampleDialogues', 'firstMessage', 'personality', 'scenario', 'systemPrompt']);
  ok('each one carries a label and a guide', fields.every(f => f.label && f.guide));
  eq('a known field resolves', fieldGenSpec('scenario').label, 'Scenario');
  eq('an unknown field does not', fieldGenSpec('name'), null);
  const copied = fieldGenSpec('scenario');
  copied.label = 'changed';
  eq('callers get a copy, not the table', fieldGenSpec('scenario').label, 'Scenario');
}

// ── empty means write, words mean rewrite ──────────────────────
ok('empty is a write', !fieldGenIsImprove(''));
ok('whitespace is still empty', !fieldGenIsImprove('   \n '));
ok('text is a rewrite', fieldGenIsImprove('hello'));
ok('a null field is empty', !fieldGenIsImprove(null));
ok('an empty list is empty', !fieldGenIsImprove(['', '  ']));
ok('a list with a line is not', fieldGenIsImprove(['', 'hi']));

// ── context ────────────────────────────────────────────────────
{
  const ctx = fieldGenContext(card, 'scenario');
  ok('context names the character', ctx.includes('Name: Aria'));
  ok('context carries the tags', ctx.includes('Tags: space, pirates'));
  ok('context carries the other fields', ctx.includes('Personality:') && ctx.includes('Dry, watchful'));
  ok('context carries the voice notes', ctx.includes('Voice notes:') && ctx.includes('Clipped sentences'));
  ok('the field being written is left out', !ctx.includes('A tavern at closing time'));
  ok('an empty field is skipped', !fieldGenContext({ name: 'Aria', description: '' }, 'personality').includes('Description:'));
  const long = fieldGenContext({ name: 'A', description: 'x'.repeat(900) }, 'scenario', 100);
  ok('a very long field is clipped', long.length < 400 && long.includes('\u2026'));
}

// ── prompts ────────────────────────────────────────────────────
{
  const write = fieldGenPrompt('scenario', { name: 'Aria', description: card.description }, { style: 'Be terse.' });
  eq('an empty field is written', write.improve, false);
  ok('the prompt says to write it', /Write the scenario/.test(write.user));
  ok('the prompt carries the style guidelines', write.system.includes('Be terse.'));
  ok('the prompt names the field and its JSON key', write.system.includes('Scenario') && write.user.includes('{"scenario": "..."}'));
  ok('the prompt forbids fences and commentary', /No markdown, no code fences, no commentary/.test(write.system));
  ok('the prompt asks for consistency with the context', /Stay consistent with every fact/.test(write.system));
  ok('the other fields are context, the field itself is not', write.user.includes('A sky pirate') && !write.user.includes('Existing Scenario'));

  const rewrite = fieldGenPrompt('scenario', card, {});
  eq('a filled field is rewritten', rewrite.improve, true);
  ok('the old text is handed over', rewrite.user.includes('A tavern at closing time'));
  ok('facts must survive the rewrite', /Keep every established fact/.test(rewrite.user));
  ok('the format template is passed through when set', fieldGenPrompt('description', card, { formatHints: 'W++ syntax only.' }).system.includes('W++ syntax only.'));

  const dialogues = fieldGenPrompt('exampleDialogues', card, {});
  ok('example dialogue asks for the placeholders', /\{\{user\}\} and \{\{char\}\}/.test(dialogues.system + dialogues.user));

  let threw = false;
  try { fieldGenPrompt('name', card, {}); } catch { threw = true; }
  ok('an unsupported field throws rather than guessing', threw);
}

// ── cleanup ────────────────────────────────────────────────────
eq('a fenced answer loses its fence', fieldGenClean('description', '```json\nA tall woman.\n```'), 'A tall woman.');
eq('a repeated label is dropped', fieldGenClean('scenario', 'Scenario: On the deck.'), 'On the deck.');
eq('a bold markdown label is dropped', fieldGenClean('scenario', '**Scenario:** On the deck.'), 'On the deck.');
eq('the raw key is dropped', fieldGenClean('firstMessage', 'firstMessage: "Hi there."'), 'Hi there.');
eq('wrapping quotes are dropped', fieldGenClean('description', '"She waits by the door."'), 'She waits by the door.');
eq('dialogue quotes are kept', fieldGenClean('personality', 'He said "go."'), 'He said "go."');
eq('a list of greetings becomes paragraphs', fieldGenClean('firstMessage', ['One.', 'Two.']), 'One.\n\nTwo.');
eq('nothing becomes nothing', fieldGenClean('scenario', null), '');
eq('blank runs collapse', fieldGenClean('scenario', 'One.\n\n\n\nTwo.'), 'One.\n\nTwo.');
eq('a smart-quoted answer is unwrapped', fieldGenClean('description', '\u201cA quiet room.\u201d'), 'A quiet room.');

// ── apply ──────────────────────────────────────────────────────
{
  const next = fieldGenApply(card, 'scenario', 'Scenario: A market at dawn.');
  eq('the field is written back cleaned', next.scenario, 'A market at dawn.');
  eq('the original card is untouched', card.scenario, 'A tavern at closing time.');
  ok('the other fields survive', next.name === 'Aria' && next.personality === card.personality);
  eq('an unknown key changes nothing', fieldGenApply(card, 'name', 'Someone').name, 'Aria');
}

// ── the editor wiring ──────────────────────────────────────────
{
  const modals = fs.readFileSync(new URL('../src/hmm-modals.jsx', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const fields = ['firstMessage', 'description', 'personality', 'scenario', 'exampleDialogues', 'systemPrompt'];

  for (const f of fields) ok(`the ${f} label carries a sparkle`, new RegExp(`<FieldLabel field="${f}">`).test(modals));
  ok('the old plain labels are gone from the editor', !/<label className="form-label">SCENARIO<\/label>/.test(modals));
  ok('fields keep their textareas', fields.every(f => modals.includes(`value={form.${f}}`)));
  ok('one generation runs at a time', /if \(!spec \|\| genField\) return;/.test(modals) && /disabled=\{!!genField\}/.test(modals));
  ok('a request is aborted when another starts', /genAbort\.current\?\.abort\(\);/.test(modals));
  ok('closing the editor stops the request', /useEffect\(\(\) => \(\) => genAbort\.current\?\.abort\(\), \[\]\)/.test(modals));
  ok('the call is structured and validated to that field', /settings: \{ \.\.\.settings, _genTemp: improve \? 0\.4 : 0\.85 \}/.test(modals) && /validate: p => typeof p\?\.\[key\] === 'string'/.test(modals));
  ok('a rewrite runs cooler than a fresh write', /_genTemp: improve \? 0\.4 : 0\.85/.test(modals));
  ok('a failed field says so beside its label', /genError\?\.field === field/.test(modals));
  ok('the previous value is remembered', /genUndo\.current\[key\] = form\[key\] \?\? ''/.test(modals));
  ok('undo puts it back and drops the offer', /undoFieldGen = key =>/.test(modals) && /delete genUndo\.current\[key\]/.test(modals));
  ok('the button names what it will do', /aria-label=\{`\$\{hasText \? 'Regenerate' : 'Write'\} \$\{spec\.label\} with AI`\}/.test(modals));
  ok('the row and button are styled', /\.field-gen-btn \{/.test(html) && /\.field-label-row \{/.test(html));
  ok('the spinner respects reduced motion', /prefers-reduced-motion: reduce\) \{ \.field-gen-btn\.busy \{ animation: none; \}/.test(html));
}

done();
