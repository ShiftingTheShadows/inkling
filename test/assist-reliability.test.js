// The AI assists ignored picked options and broke JSON. Each case here is a way
// that happened: the parser ones are replies real models send, the callAI ones
// run it against a fake fetch, and the rest pin the prompts.
import fs from 'node:fs';
import { loadSlice, makeRunner } from './harness.js';

const { eq, ok, done } = makeRunner();
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const load = (name) => {
  try { return loadSlice(`/* ${name}-START */`, `/* ${name}-END */`); }
  catch (e) { ok(`slice ${name} is loadable`, false, e.message); return {}; }
};
const attempt = (name, fn) => {
  try { fn(); } catch (e) { ok(name, false, e.message); }
};

const E = load('ASSIST-EDITS');
const best = text => E.looseJsonObjects(text)[0];

// ── JSON that models actually send ─────────────────────────────
attempt('straight quotes inside dialogue', () => {
  const r = best('{"firstMessage": "*waves* "Hello," she said. "You came."", "name": "Vex"}');
  eq('straight quotes inside dialogue', r?.value, { firstMessage: '*waves* "Hello," she said. "You came."', name: 'Vex' });
});
attempt('curly quotes survive a repair', () => {
  eq('curly quotes survive a trailing comma', best('{"a": "She said “hi”",}')?.value, { a: 'She said “hi”' });
  eq('curly quotes survive raw newlines', best('{"a": "“Run.”\n“Now.”"}')?.value, { a: '“Run.”\n“Now.”' });
  eq('curly quotes as delimiters still work', best('{“a”: “b”}')?.value, { a: 'b' });
});
attempt('other model habits', () => {
  eq('macros before the object are skipped', best('Here is {{char}} for {{user}}:\n{"a":"b"}')?.value, { a: 'b' });
  eq('invalid escapes are tolerated', best('{"a":"it\\\'s \\*fine\\*"}')?.value, { a: "it's *fine*" });
  eq('a missing comma between lines is tolerated', best('{"a":"one"\n"b":"two"}')?.value, { a: 'one', b: 'two' });
  eq('arrays, numbers and booleans read', best('{"a":["x "y" z","w",],"n":2,"t":true}')?.value, { a: ['x "y" z', 'w'], n: 2, t: true });
  eq('prose after the object is left alone', best('{"a":"b"}\nHope that helps!')?.value, { a: 'b' });
  eq('plain braces are not JSON', E.looseJsonObjects('a {thing} and {{user}}'), []);
});
attempt('a cut-off object', () => {
  const r = best('{"description":"Tall.","alternateGreetings":["One.","Two."],"personality":"Gru');
  eq('keeps only the complete fields', r?.value, { description: 'Tall.', alternateGreetings: ['One.', 'Two.'] });
  ok('and says it was cut off', r?.truncated === true);
});
attempt('edit blocks', () => {
  const quoted = E.parseAssistEdits('Done.\n```edit\n{"firstMessage": ""Stop," he said."}\n```');
  eq('an edit block with bare dialogue quotes applies', quoted.edits, { firstMessage: '"Stop," he said.' });
  const cut = E.parseAssistEdits('Here.\n```edit\n{"personality":"Dry.","description":"A very lo');
  eq('a cut-off edit block keeps the finished field', cut.edits, { personality: 'Dry.' });
  ok('and is flagged as cut off', cut.truncated === true);
});

// ── the design chat remembers its own proposals ────────────────
const I = load('ASSIST-IMAGES');
attempt('proposals in history', () => {
  const turns = I.assistTurnsForAI([
    { role: 'user', content: 'write a greeting' },
    { role: 'assistant', content: 'Here.', edits: { firstMessage: 'Hi.' } },
    { role: 'user', content: 'make it colder' },
  ]);
  ok('the model is sent the text it proposed', turns[1].content.includes('"firstMessage":"Hi."'), turns[1]);
});

// ── options reach the prompt ───────────────────────────────────
const O = load('ASSIST-SCOPE');
attempt('option block', () => {
  const b = O.assistOptionsBlock({ length: 'short', tone: 'plainer', direction: ' darker ' });
  ok('length is stated', /1-2 sentences/.test(b), b);
  ok('tone is stated', /Plainer:/.test(b), b);
  ok('direction is stated', /darker/.test(b), b);
  ok('the picks outrank style guidelines', /win/.test(b), b);
  ok('Shorten is not fought by a length', !/Length:/.test(O.assistOptionsBlock({ length: 'long', tone: 'shorten' })));
});

const G = load('CHAR-GEN');
attempt('field selection', () => {
  const rules = G.charGenRules(['personality']);
  ok('only ticked fields get a rule', rules.includes('personality') && !rules.includes('alternateGreetings') && !rules.includes('systemPrompt'), rules);
  const req = G.charGenRequest({
    name: 'Vex', request: 'make her meaner', selected: ['personality', 'firstMessage'],
    texts: { personality: 'Kind.', description: 'Tall, one eye.' },
  });
  ok('filled ticked fields are edited', /EDIT these[\s\S]*Kind\./.test(req.text), req.text);
  ok('empty ticked fields are still written', /WRITE these from scratch[^\n]*firstMessage/.test(req.text), req.text);
  ok('unticked fields are reference', /Reference only[\s\S]*Tall, one eye\./.test(req.text), req.text);
  ok('it counts as an edit', req.improve === true);
  const fresh = G.charGenRequest({ name: '', request: 'a pirate', selected: ['description'], texts: {} });
  ok('a blank card is a plain generation', fresh.improve === false && /a pirate/.test(fresh.text));
});

// ── what goes over the wire ────────────────────────────────────
const utils = read('src/hmm-utils.jsx');
const from = utils.indexOf('// ── AI ──');
const to = utils.indexOf('\n}\n', utils.indexOf('async function callAI(')) + 3;
const callAISource = utils.slice(from, to);
const T = load('AI-TRACE');
const P = loadSlice('/* PROVIDER-EXPORTS-START */', '/* PROVIDER-EXPORTS-END */');
const R = load('REASONING-STRIP');
const makeCallAI = fetch => {
  const deps = {
    S: { settings: () => ({}) }, buildSystemPrompt: () => 'roleplay',
    WebSearch: { enabled: () => false }, fetch, window: { location: {} },
    providerProfile: P.providerProfile, normalizeBaseUrl: P.normalizeBaseUrl, generationExtras: P.generationExtras,
    parseOpenAIUsage: () => null, parseAnthropicUsage: () => null, mergeUsage: a => a,
    reasoningFromOpenAIChunk: () => '', reasoningFromAnthropicEvent: () => '',
    thinkingBudget: T.thinkingBudget, stripInlineReasoning: R.stripInlineReasoning,
  };
  return new Function(...Object.keys(deps), `${callAISource}\nreturn callAI;`)(...Object.values(deps));
};
const sse = events => new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join(''), { status: 200 });
const bodies = [];
const capture = reply => async (url, init) => { bodies.push(JSON.parse(init.body)); return reply(); };
const openai = { provider: 'custom', providers: { custom: { endpoint: 'https://x.test', model: 'm' } }, maxTokens: 1024, stopSequences: 'User:', presencePenalty: 1, frequencyPenalty: 1 };
const ask = [{ role: 'user', content: 'go' }];

try {
  const reply = (content, finish = 'stop') => () => new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: finish }] }), { status: 200 });

  let call = makeCallAI(capture(reply('{}')));
  await call(ask, {}, openai, null, { system: 's', structured: true });
  ok('JSON calls send no roleplay stop sequences', bodies.at(-1).stop === undefined, bodies.at(-1));
  ok('JSON calls send no repetition penalties', bodies.at(-1).presence_penalty === undefined && bodies.at(-1).frequency_penalty === undefined);
  await call(ask, {}, openai, null, { system: 's', plain: true });
  ok('assists send no roleplay stop sequences', bodies.at(-1).stop === undefined);
  await call(ask, {}, openai, null, {});
  eq('chat turns keep them', bodies.at(-1).stop, ['User:']);

  let cut = null;
  call = makeCallAI(capture(reply('half a', 'length')));
  await call(ask, {}, openai, null, { system: 's', onFinish: f => { cut = f.truncated; } });
  eq('hitting the token limit is reported', cut, true);

  call = makeCallAI(capture(reply('<think>{"a":"draft"}</think>\n{"a":"final"}')));
  eq('inline reasoning is not part of an assist answer', await call(ask, {}, openai, null, { system: 's', plain: true }), '{"a":"final"}');

  call = makeCallAI(capture(() => sse([{ error: { message: 'context too long' } }])));
  let err = '';
  await call(ask, {}, openai, () => {}, { system: 's', throwOnError: true }).catch(e => { err = e.message; });
  ok('an error inside the stream is surfaced', /context too long/.test(err), err);

  const claude = { provider: 'claude', apiKey: 'k', model: 'claude-haiku-4-5', maxTokens: 4096 };
  call = makeCallAI(capture(() => new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }] }), { status: 200 })));
  await call(ask, {}, claude, null, { system: 's', thinking: true, plain: true });
  eq('thinking is added to the answer budget, not taken from it', bodies.at(-1).maxTokens - bodies.at(-1).thinking.budget_tokens, 4096);

  // Cited web answers arrive as several text blocks in the middle of a sentence.
  const blocks = () => new Response(JSON.stringify({ content: [
    { type: 'text', text: '{"a":"one ' }, { type: 'text', text: 'two"}' },
  ] }), { status: 200 });
  call = makeCallAI(capture(blocks));
  eq('split text blocks are rejoined without a gap', await call(ask, {}, claude, null, { system: 's' }), '{"a":"one two"}');
  call = makeCallAI(capture(() => sse([
    { type: 'content_block_start', index: 0, content_block: { type: 'text' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'one ' } },
    { type: 'content_block_start', index: 1, content_block: { type: 'text' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'two' } },
  ])));
  eq('the same while streaming', await call(ask, {}, claude, () => {}, { system: 's' }), 'one two');
} catch (e) { ok('callAI cases run', false, e.stack); }

// ── a chat with nothing saved ──────────────────────────────────
// The panel loads these straight into state; an {} here made RUN throw
// "reading 'trim'" on every chat that had never saved a choice.
attempt('unsaved panel prefs', () => {
  const line = utils.match(/^  assistPrefs: (id => .*),$/m)[1];
  const { assistPrefsNormalize } = load('ASSIST-STYLE');
  const assistPrefs = new Function('__get', 'assistPrefsNormalize', `return ${line};`)((k, fb) => fb, assistPrefsNormalize);
  const blank = { length: 'medium', direction: '', tone: '' };
  eq('a chat with nothing saved gets defaults', assistPrefs('c1'), blank);
  eq('so does no chat at all', assistPrefs(null), blank);
});

// ── wiring ─────────────────────────────────────────────────────
const chat = read('src/hmm-chat.jsx');
const modals = read('src/hmm-modals.jsx');
ok('TRY AGAIN uses what is selected now', /assist\(assistReview\.mode, \{ direction: assistDir, length: assistLen, tone: assistTone/.test(chat));
ok('slash commands use the panel settings', /opts\.length \?\? assistLen/.test(chat));
ok('opening the panel does not wipe the direction', !/setAssistDir\(''\)/.test(chat));
ok('continue sends the line being continued', /\[lastAsst\]|\.\.\.before, lastAsst/.test(chat));
ok('continue does not build the system prompt twice', !/systemPrompt: sysMsg \}/.test(chat));
ok('pull into fields keeps the session guidelines and the draft', /pullSystem[\s\S]{0,600}guidelines\.trim\(\)/.test(modals) && /pullText[\s\S]{0,300}draftContext\(\)/.test(modals));
ok('the design chat hears which fields are ticked', /ticked in the panel/.test(modals));

done();
