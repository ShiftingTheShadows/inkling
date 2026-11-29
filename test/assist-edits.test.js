// The character assist's edit block has to survive whatever shape the model
// sends: ```json, a bare ```, no fence at all, a fence cut off by the token
// limit, snake_case keys, a list where a string was asked for. If any of those
// failed the whole proposal silently vanished. These tests pin the reader that
// replaced the old ` ```edit ` regex, and the greeting merge that stops the
// same alternate greeting being added twice.
import { loadSlice, makeRunner } from './harness.js';
import fs from 'node:fs';

const { eq, ok, done } = makeRunner();

const load = (start, end) => {
  try { return loadSlice(start, end); }
  catch (e) { ok(`slice ${start} is loadable`, false, e.message); return {}; }
};

const U = load('/* ASSIST-EDITS-START */', '/* ASSIST-EDITS-END */');
const { parseAssistEdits, stripAssistEditStream, assistFieldKey, mergeGreetings, dedupeGreetings } = U;

const prose = 'Here is a first message that leads with the storm rather than the lighthouse.';

// ── keys ──────────────────────────────────────────────────────
{
  eq('camelCase keys are themselves', assistFieldKey('firstMessage'), 'firstMessage');
  eq('snake_case keys are understood', assistFieldKey('first_message'), 'firstMessage');
  eq('spaced titles are understood', assistFieldKey('First Message'), 'firstMessage');
  eq('alt greeting spellings collapse', assistFieldKey('alternate_greetings'), 'alternateGreetings');
  eq('"greetings" is the alt list', assistFieldKey('greetings'), 'alternateGreetings');
  eq('system prompt aliases work', assistFieldKey('system_prompt'), 'systemPrompt');
  eq('examples alias the dialogues', assistFieldKey('mes_example'), 'exampleDialogues');
  eq('unknown keys are refused', assistFieldKey('mood'), '');
  eq('empty keys are refused', assistFieldKey(''), '');
}

// ── the block shapes models actually send ─────────────────────
{
  const cases = [
    ['```edit fence', '```edit\n{"firstMessage": "A"}\n```'],
    ['```json fence', '```json\n{"firstMessage": "A"}\n```'],
    ['```JSON uppercase', '```JSON\n{"firstMessage": "A"}\n```'],
    ['bare ``` fence', '```\n{"firstMessage": "A"}\n```'],
    ['```json edit label', '```json edit\n{"firstMessage": "A"}\n```'],
    ['no fence at all', '{"firstMessage": "A"}'],
    ['unterminated fence', '```edit\n{"firstMessage": "A"}'],
  ];
  cases.forEach(([name, body]) => {
    const out = parseAssistEdits(`${prose}\n\n${body}`);
    eq(`${name}: applies the field`, out.edits?.firstMessage, 'A');
    ok(`${name}: prose is kept`, out.clean.startsWith('Here is a first message'));
    ok(`${name}: no JSON left in the prose`, !/[{}`]/.test(out.clean));
  });
}

// ── repairs ───────────────────────────────────────────────────
{
  const smart = parseAssistEdits('“Line.”\n```edit\n{“firstMessage”: “She waits.”}\n```');
  eq('smart quotes are repaired', smart.edits?.firstMessage, 'She waits.');

  const trailing = parseAssistEdits('```edit\n{"personality": "Dry.",}\n```');
  eq('a trailing comma is repaired', trailing.edits?.personality, 'Dry.');

  const newline = parseAssistEdits('x\n```edit\n{"scenario": "A pier.\nNight."}\n```');
  eq('a literal newline inside a string is escaped', newline.edits?.scenario, 'A pier.\nNight.');

  const listForString = parseAssistEdits('x\n```edit\n{"description": ["Tall.", "Quiet."]}\n```');
  eq('a list where a string was asked for is rejoined', listForString.edits?.description, 'Tall.\n\nQuiet.');
}

// ── greetings ─────────────────────────────────────────────────
{
  const snake = parseAssistEdits('```edit\n{"alternate_greetings": ["One.", "Two."]}\n```');
  eq('snake_case greetings land', snake.edits?.alternateGreetings, ['One.', 'Two.']);

  const objects = parseAssistEdits('```edit\n{"alternateGreetings": [{"text": "One."}, {"content": "Two."}]}\n```');
  eq('object greetings are read', objects.edits?.alternateGreetings, ['One.', 'Two.']);

  const single = parseAssistEdits('```edit\n{"alternateGreetings": "Only one."}\n```');
  eq('a single string greeting is a list of one', single.edits?.alternateGreetings, ['Only one.']);

  const dupes = parseAssistEdits('```edit\n{"alternateGreetings": ["Same.", "Same.", " same. "], "firstMessage": "Hi"}\n```');
  eq('duplicates inside one block collapse', dupes.edits?.alternateGreetings, ['Same.']);
  eq('the other fields still apply', dupes.edits?.firstMessage, 'Hi');

  eq('the same greeting with different spacing is one',
    dedupeGreetings(['She waits.', '  she   waits.  ', 'She waits!']), ['She waits.', 'She waits!']);
}

// ── merge (applying twice must not duplicate) ─────────────────
{
  const first = mergeGreetings([], ['One.', 'Two.']);
  eq('first apply adds both', first.added, 2);
  eq('and reports no duplicates', first.duplicates, 0);

  const again = mergeGreetings(['One.', 'Two.'], ['One.', 'Two.']);
  eq('applying the same proposal again adds nothing', again.added, 0);
  eq('and says how many were already there', again.duplicates, 2);
  eq('the list is unchanged', again.list, ['One.', 'Two.']);

  const mixed = mergeGreetings(['One.'], ['one.', 'Three.']);
  eq('only the new one is added', mixed.list, ['One.', 'Three.']);
  eq('the duplicate is counted', mixed.duplicates, 1);

  eq('existing blanks are ignored', mergeGreetings(['', '  '], ['One.']).list, ['One.']);
  eq('nothing incoming keeps the list', mergeGreetings(['One.'], []).list, ['One.']);
}

// ── combinations and refusing garbage ────────────────────────
{
  const two = parseAssistEdits('```edit\n{"firstMessage": "A"}\n```\nProse.\n```edit\n{"personality": "B"}\n```');
  eq('two blocks both apply', [two.edits?.firstMessage, two.edits?.personality], ['A', 'B']);
  ok('and both leave the prose', two.clean === 'Prose.');

  const broken = parseAssistEdits('Here you go.\n```edit\n{"firstMessage": "A", }\n```');
  // A trailing comma is repaired, so this one still lands.
  eq('a broken-but-repairable block lands', broken.edits?.firstMessage, 'A');

  const garbage = parseAssistEdits('Here you go.\n```edit\nfirstMessage: A\n```');
  eq('an unreadable block applies nothing', garbage.edits, null);
  eq('an unreadable block is flagged', garbage.unreadable, true);
  eq('and is still hidden from the prose', garbage.clean, 'Here you go.');

  const unknown = parseAssistEdits('```edit\n{"mood": "bleak"}\n```');
  eq('a block with no editable fields applies nothing', unknown.edits, null);

  const none = parseAssistEdits('Just a normal reply, no JSON here.');
  eq('a plain reply has no edits', none.edits, null);
  eq('and is returned untouched', none.clean, 'Just a normal reply, no JSON here.');
  eq('without a false alarm', none.unreadable, false);

  const example = parseAssistEdits('Here is the shape:\n```json\n{"firstMessage": "A"}\n```\nTry a softer opening.');
  eq('a JSON example mid-reply is not applied blindly', example.edits?.firstMessage, 'A');
}

// ── what the user sees while it streams ──────────────────────
{
  eq('a complete edit block is hidden', stripAssistEditStream('Prose.\n```edit\n{"a": "b"}\n```'), 'Prose.');
  eq('a json block is hidden', stripAssistEditStream('Prose.\n```json\n{"a": "b"}\n```'), 'Prose.');
  eq('a half-written fence is cut', stripAssistEditStream('Prose.\n```edit\n{"firstMessage": "Sh'), 'Prose.');
  eq('a lone fence is cut', stripAssistEditStream('Prose.\n```'), 'Prose.');
  eq('prose is left alone', stripAssistEditStream('*She waits.* Nothing more.'), '*She waits.* Nothing more.');
  eq('an ordinary code fence survives', stripAssistEditStream('Try this:\n```js\nrun()\n```'), 'Try this:\n```js\nrun()\n```');
}

// ── wiring ───────────────────────────────────────────────────
{
  const modals = fs.readFileSync(new URL('../src/hmm-modals.jsx', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  ok('the old strict ```edit regex is gone', !/match\(\/```edit\\s\*\(/.test(modals));
  ok('the panel uses the shared reader', /parseAssistEdits\(finalText\)/.test(modals));
  ok('applying greetings goes through the merge', /mergeGreetings\(form\.alternateGreetings, incoming\)/.test(modals));
  ok('greetings can be replaced instead of added', /const replaceGreetings = value =>/.test(modals));
  ok('a proposal can be edited before applying', /APPLY EDITED/.test(modals) && /setEditProp\(\{ index: i, field: k/.test(modals));
  ok('an unreadable block says so', /edit block I could not read/.test(modals));
  ok('the draft editor is styled', /\.assist-edit-draft \{/.test(css));
  // Quick Generate's two entry points dedupe through the same helper, so a
  // repeated greeting cannot land in the preview or the draft.
  ok('generated greetings are deduped', (modals.match(/dedupeGreetings\(parsed\[f\]\)/g) || []).length >= 2);
  ok('the preview replaces the field rather than appending', /setForm\(f => \(\{ \.\.\.f, \.\.\.preview \}\)\)/.test(modals));
}

done();
