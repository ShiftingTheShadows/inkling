// Visible thinking in the character assist: the trace has to be read from every
// provider shape, only requested when the call can afford it, and it must be
// shown for both the chat and Quick Generate routes while never being stored
// with the chat. These tests pin the readers and the wiring.
import { loadSlice, makeRunner } from './harness.js';
import fs from 'node:fs';

const { eq, ok, done } = makeRunner();

const load = (start, end) => {
  try { return loadSlice(start, end); }
  catch (e) { ok(`slice ${start} is loadable`, false, e.message); return {}; }
};

const T = load('/* AI-TRACE-START */', '/* AI-TRACE-END */');
const {
  reasoningFromOpenAIChunk, reasoningFromAnthropicEvent, thinkingBudget,
  thinkingLabel, normalizeSearchEvent, searchEventHasData,
} = T;

// ── reasoning shapes ─────────────────────────────────────────
{
  eq('DeepSeek reasoning_content is read',
    reasoningFromOpenAIChunk({ choices: [{ delta: { reasoning_content: 'Weigh the options.' } }] }), 'Weigh the options.');
  eq('OpenRouter reasoning is read',
    reasoningFromOpenAIChunk({ choices: [{ delta: { reasoning: 'She is guarded.' } }] }), 'She is guarded.');
  eq('a delta with only content is not reasoning',
    reasoningFromOpenAIChunk({ choices: [{ delta: { content: 'Hello' } }] }), '');
  eq('a non-streaming message is read too',
    reasoningFromOpenAIChunk({ choices: [{ message: { reasoning_content: 'Plan.' } }] }), 'Plan.');
  eq('an empty choice yields nothing', reasoningFromOpenAIChunk({}), '');
  eq('a null chunk yields nothing', reasoningFromOpenAIChunk(null), '');

  eq('Anthropic thinking_delta is read',
    reasoningFromAnthropicEvent({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'I need two openings.' } }),
    'I need two openings.');
  eq('Anthropic thinking block start is read',
    reasoningFromAnthropicEvent({ type: 'content_block_start', content_block: { type: 'thinking', thinking: '' } }), '');
  eq('Anthropic text_delta is not reasoning',
    reasoningFromAnthropicEvent({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } }), '');
  eq('Anthropic signature_delta is not reasoning',
    reasoningFromAnthropicEvent({ type: 'content_block_delta', delta: { type: 'signature_delta', signature: 'abc' } }), '');
  eq('an Anthropic text block start is not reasoning',
    reasoningFromAnthropicEvent({ type: 'content_block_start', content_block: { type: 'text', text: '' } }), '');
}

// ── budget ───────────────────────────────────────────────────
{
  eq('a 4096 reply can afford the full budget', thinkingBudget(4096), 2048);
  eq('a big budget is still capped', thinkingBudget(32000), 2048);
  eq('a reply with no room gets no thinking', thinkingBudget(1024), 0);
  eq('1024 + 1024 is exactly too tight', thinkingBudget(2048), 1024);
  eq('an odd size is rounded down to a multiple of 512', thinkingBudget(3000), 1536);
  eq('a missing size cannot think', thinkingBudget(undefined), 0);

  ok('the budget leaves room for the answer', thinkingBudget(4096) + 1024 <= 4096);
}

// ── labels and search state ──────────────────────────────────
{
  eq('sub-second is still a thought', thinkingLabel(400), 'thought for a moment');
  eq('seconds read plainly', thinkingLabel(4200), 'thought for 4s');
  eq('a long think reads as minutes', thinkingLabel(92000), 'thought for 1m 32s');
  eq('an exact minute drops the seconds', thinkingLabel(120000), 'thought for 2m');
  eq('no time is still a label', thinkingLabel(0), 'thought for a moment');

  const s = normalizeSearchEvent({ active: true, doing: 'searching: lighthouse keepers', error: null, queries: ['lighthouse keepers'], sources: [{ title: 'Lighthouses', url: 'https://example.com/a' }] });
  eq('the doing line is kept', s.doing, 'searching: lighthouse keepers');
  eq('queries are kept', s.queries, ['lighthouse keepers']);
  eq('sources are kept', s.sources, [{ title: 'Lighthouses', url: 'https://example.com/a' }]);
  ok('activity is detected', searchEventHasData(s));

  const junk = normalizeSearchEvent({ sources: [{ title: 'no url' }, { url: 'https://x.test' }] });
  eq('a sourceless result is dropped', junk.sources, [{ title: 'https://x.test', url: 'https://x.test' }]);
  eq('an empty event has no data', searchEventHasData(normalizeSearchEvent(null)), false);
  eq('null is normalised, not thrown at', normalizeSearchEvent(null), { active: false, doing: '', error: '', queries: [], sources: [] });
  eq('search errors survive normalisation', normalizeSearchEvent({ error: 'search backend unreachable' }).error, 'search backend unreachable');
  ok('an error alone counts as activity', searchEventHasData(normalizeSearchEvent({ error: 'boom' })));
}

// ── wiring ───────────────────────────────────────────────────
{
  const utils = fs.readFileSync(new URL('../src/hmm-utils.jsx', import.meta.url), 'utf8');
  const modals = fs.readFileSync(new URL('../src/hmm-modals.jsx', import.meta.url), 'utf8');
  const proxy = fs.readFileSync(new URL('../api/anthropic.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  ok('callAI requests extended thinking when asked', /thinking: \{ type: 'enabled', budget_tokens: thinkBudget \}/.test(utils));
  ok('callAI falls back when a model rejects thinking', /does not accept thinking|again without it/.test(utils) && /thinkBudget = 0;/.test(utils));
  ok('the Anthropic stream reads thinking deltas', /reasoningFromAnthropicEvent\(j\)/.test(utils));
  ok('the OpenAI stream reads reasoning deltas', /reasoningFromOpenAIChunk\(chunk\)/.test(utils) && /reasoningFromOpenAIChunk\(j\)/.test(utils));
  ok('the proxy forwards a thinking budget', /body\.thinking = \{ type: 'enabled'/.test(proxy));
  ok('the proxy raises max_tokens above the budget', /budget \+ 1024/.test(proxy));
  ok('the proxy drops sampling params for thinking', /if \(!wantsThinking && \/\^claude-/.test(proxy));

  ok('the chat assistant shows the trace', /<AssistTrace thinking=\{think\} live/.test(modals));
  ok('a finished reply keeps a collapsed trace', /<AssistTrace thinking=\{m\.thinking \|\| ''\}/.test(modals));
  ok('Quick Generate shows the trace too', /<AssistTrace thinking=\{genThink\} live/.test(modals));
  ok('thinking is requested for chat replies', /signal, thinking: true,/.test(modals));
  ok('thinking is requested for Quick Generate', /thinking: true,\n\s+onThinking/.test(modals));
  ok('search activity reaches the panel', /onSearch: ev => \{\n\s+const next = normalizeSearchEvent\(ev\)/.test(modals));
  ok('Quick Generate reports its searches', /onSearch: ev => setGenSearch\(normalizeSearchEvent\(ev\)\)/.test(modals));
  ok('reasoning is not persisted with the chat', /msgs\.map\(\(\{ thinking, thinkMs, \.\.\.m \}\) => m\)/.test(modals));
  ok('the trace is styled', /\.assist-trace \{/.test(css) && /\.assist-trace-sources a \{/.test(css));
}

done();
