// F1/F2/F5/F6/F7/F9: the assist's new memory, the two auditors, distillation,
// fragment rewrite, the scene map, error classification and partial JSON. All
// of it is pure, so it is pinned here without a provider or a browser.
import { loadSlice, makeRunner } from './harness.js';

const { eq, ok, done } = makeRunner();

const load = (start, end) => {
  try { return loadSlice(start, end); }
  catch (e) { ok(`slice ${start} is loadable`, false, e.message); return {}; }
};

const FB = load('/* ASSIST-FEEDBACK-START */', '/* ASSIST-FEEDBACK-END */');
const AUDIT = load('/* AUDIT-START */', '/* AUDIT-END */');
const DISTILL = load('/* DISTILL-START */', '/* DISTILL-END */');
const FRAG = load('/* FRAGMENT-START */', '/* FRAGMENT-END */');
const SCENES = load('/* SCENES-START */', '/* SCENES-END */');
const ERRORS = load('/* AI-ERRORS-START */', '/* AI-ERRORS-END */');
const PARTIAL = load('/* PARTIAL-JSON-START */', '/* PARTIAL-JSON-END */');
const SPEECH = load('/* SPEECH-SPLIT-START */', '/* SPEECH-SPLIT-END */');

// ── F1: feedback memory ────────────────────────────────────────
{
  const { assistFeedbackAdd, assistFeedbackBlock } = FB;
  let list = assistFeedbackAdd([], { kind: 'kept', text: '  She smiles.  ' });
  eq('a kept draft is stored trimmed', list[0].text, 'She smiles.');
  eq('its kind is kept', list[0].kind, 'kept');

  list = assistFeedbackAdd(list, { kind: 'kept', text: 'She smiles.' });
  eq('the same kept text does not duplicate', list.length, 1);

  list = assistFeedbackAdd(list, { kind: 'rejected', text: 'A flat reply.', previous: 'She smiles.' });
  eq('a rejection keeps the previous text', list.find(e => e.kind === 'rejected').previous, 'She smiles.');
  eq('kept and rejected are both kept', [list.filter(e => e.kind === 'kept').length, list.filter(e => e.kind === 'rejected').length], [1, 1]);

  let many = [];
  for (let i = 0; i < 8; i++) many = assistFeedbackAdd(many, { kind: 'kept', text: `kept ${i}` });
  eq('kept entries cap at five', many.filter(e => e.kind === 'kept').length, 5);
  eq('the newest kept entry leads', many.filter(e => e.kind === 'kept')[0].text, 'kept 7');

  const before = many;
  eq('empty text is ignored', assistFeedbackAdd(before, { kind: 'kept', text: '   ' }), before);

  const block = assistFeedbackBlock([
    { kind: 'kept', text: 'KEEP ME' },
    { kind: 'rejected', text: 'AVOID ME' },
  ]);
  ok('the prompt block names both sides', block.includes('KEEP ME') && block.includes('AVOID ME'));
  ok('the block tells the model to match kept voice', /KEPT/.test(block) && /REJECTED/.test(block));
  eq('nothing remembered means no prompt text', assistFeedbackBlock([]), '');
  const capped = assistFeedbackBlock(Array.from({ length: 9 }, (_, i) => ({ kind: 'kept', text: `k${i}` })), { max: 2 });
  ok('the block honours its cap', capped.includes('k0') && capped.includes('k1') && !capped.includes('k2'));
}

// ── F2: card audit + drift ─────────────────────────────────────
{
  const { auditCardPrompt, normalizeAuditFindings, auditDriftPrompt, normalizeDriftFindings } = AUDIT;
  const p = auditCardPrompt({ name: 'Vesper', personality: 'Soft-spoken.', firstMessage: 'She slams the door.', alternateGreetings: ['hi'] });
  ok('the audit prompt names the fields it has', p.user.includes('personality') && p.user.includes('firstMessage'));
  ok('the audit prompt asks for JSON findings', /findings/.test(p.system) && /JSON/.test(p.system));

  const findings = normalizeAuditFindings('```json\n{"findings":[{"field":"personality","severity":"HIGH","problem":"Soft-spoken but shouts on entry.","fix":"Quiet, deliberate."},{"field":"nonsense","problem":"drop me"},{"field":"scenario","problem":"","fix":"x"}]}\n```');
  eq('empty problems are dropped, real ones survive', findings.length, 2);
  eq('severity is normalized', findings[0].severity, 'high');
  eq('the fix is kept', findings[0].fix, 'Quiet, deliberate.');
  eq('an unknown field is blanked, not dropped', normalizeAuditFindings([{ field: 'nope', problem: 'x' }])[0].field, '');

  const many = normalizeAuditFindings({ findings: Array.from({ length: 12 }, (_, i) => ({ field: 'scenario', problem: `p${i}` })) });
  eq('findings cap at eight', many.length, 8);
  eq('unparseable input yields nothing', normalizeAuditFindings('not json'), []);

  const drift = auditDriftPrompt({ char: { name: 'Vesper', personality: 'Quiet' }, persona: { name: 'Ash' }, messages: [
    { role: 'assistant', content: 'She nods.' }, { role: 'user', content: 'Hello?' }, { role: 'assistant', content: 'She shrugs.' },
  ] });
  ok('the drift prompt labels speakers', /Vesper: She nods\./.test(drift.user) && /Ash: Hello\?/.test(drift.user));
  ok('the drift prompt sends only the tail', drift.user.includes('She shrugs.'));
  const df = normalizeDriftFindings({ findings: [{ severity: 'low', problem: 'She lost her accent.', quote: 'Oi.' }] });
  eq('drift findings carry a quote', df[0].quote, 'Oi.');
  eq('bad drift severity falls back to medium', normalizeDriftFindings([{ problem: 'x', severity: 'urgent' }])[0].severity, 'medium');
}

// ── F5: card from chat ─────────────────────────────────────────
{
  const { distillChatPrompt, normalizeDistilledFields } = DISTILL;
  const d = distillChatPrompt({ char: { name: 'Vesper' }, persona: { name: 'Ash' }, messages: [
    { role: 'user', content: 'Hi.' }, { role: 'assistant', content: '"You came back."' },
  ] });
  eq('distill asks for the three card fields by default', d.fields, ['exampleDialogues', 'personality', 'scenario']);
  ok('distill includes the played scene', d.user.includes('You came back.'));
  ok('distill uses the {{user}}/{{char}} convention', d.system.includes('{{user}}') && d.system.includes('{{char}}'));
  const out = normalizeDistilledFields({ exampleDialogues: '  {{char}}: Hi  ', personality: '', scenario: 7 }, ['exampleDialogues', 'personality', 'scenario']);
  eq('only non-empty strings survive', out, { exampleDialogues: '{{char}}: Hi' });
  eq('a restricted field list is respected', Object.keys(normalizeDistilledFields({ scenario: 's', personality: 'p' }, ['scenario'])), ['scenario']);
}

// ── F6: fragment rewrite ───────────────────────────────────────
{
  const { fragmentSplice, fragmentPrompt, fragmentToneHint } = FRAG;
  const s = fragmentSplice('She walks in. "Hello." The room is cold.', 14, 22, '"Good evening."');
  eq('the span is replaced', s.value, 'She walks in. "Good evening." The room is cold.');
  eq('the caret lands after the replacement', [s.start, s.end], [14, 14 + '"Good evening."'.length]);
  eq('no selection changes nothing', fragmentSplice('abc', 1, 1, 'x'), { value: 'abc', start: 1, end: 1, changed: false });
  eq('an end past the text is clamped', fragmentSplice('abc', 2, 99, 'Z').value, 'abZ');
  eq('every tone has a hint', ['shorten', 'dialogue', 'plain', 'punch'].map(fragmentToneHint).filter(Boolean).length, 4);
  eq('an unknown tone has no hint', fragmentToneHint('nope'), '');
  const fp = fragmentPrompt({ char: { name: 'Vesper' }, persona: { name: 'Ash' }, text: 'Whole message.', fragment: 'a fragment', tone: 'shorten' });
  ok('the fragment prompt asks for a drop-in replacement', /drop-in replacement/.test(fp.system));
  ok('the fragment prompt includes the whole message for context', fp.user.includes('Whole message.'));
  ok('the tone hint reaches the prompt', /strongest sentence/.test(fp.system));
}

// ── F7: scene map ──────────────────────────────────────────────
{
  const { sceneBeats } = SCENES;
  const beats = sceneBeats([
    { id: 'm1', role: 'assistant', content: '*She leans on the bar.*\n\n"Rough night?"\n\nThe rain keeps falling.' },
    { id: 'm2', role: 'assistant', content: '---\n\n"Later, then."' },
    { id: 'm3', role: 'user', content: '"I am fine."' },
    { id: 'm4', role: 'assistant', isSummary: true, content: '"ignored"' },
  ]);
  eq('a speech paragraph becomes a beat', beats[0], { msgId: 'm1', charId: '', kind: 'say', who: '', text: '"Rough night?"' });
  eq('action-only and narration paragraphs are skipped', beats.filter(b => b.msgId === 'm1').length, 1);
  eq('the speech beat points at its message', beats[0].msgId, 'm1');
  ok('the scene break is kept', beats.some(b => b.kind === 'break' && b.msgId === 'm2'));
  ok('a later speech beat is kept', beats.some(b => b.kind === 'say' && b.msgId === 'm2'));
  ok('user turns are not scene beats', !beats.some(b => b.msgId === 'm3'));
  ok('summaries are not scene beats', !beats.some(b => b.msgId === 'm4'));
}

// ── F9: error classification + partial JSON ────────────────────
{
  const { classifyAIError } = ERRORS;
  eq('an abort is not a failure', classifyAIError({ name: 'AbortError' }).kind, 'abort');
  eq('a 401 is an auth problem', classifyAIError(new Error('Anthropic error: 401 unauthorized')).kind, 'auth');
  eq('a 429 is rate limiting', classifyAIError(new Error('429 Too Many Requests')).kind, 'rate-limit');
  eq('a missing model is a model problem', classifyAIError(new Error('404 model not found')).kind, 'model');
  eq('a fetch failure is a network problem', classifyAIError(new Error('Failed to fetch')).kind, 'network');
  eq('a parse failure is a format problem', classifyAIError(new Error('Could not parse AI response')).kind, 'format');
  eq('auth is not retryable', classifyAIError({ status: 401 }).retryable, false);
  eq('rate limits are retryable', classifyAIError({ status: 429 }).retryable, true);
  eq('unknown errors still produce a retry', classifyAIError(new Error('weird')).kind, 'unknown');

  // G9: a failed assist keeps its classification and the exact request.
  const { assistFailure, assistRetryRequest } = ERRORS;
  const auth = assistFailure(new Error('401 unauthorized'), { mode: 'enhance', opts: { direction: 'darker', length: 'short', tone: 'plain' } });
  eq('an assist auth failure keeps its kind', auth.kind, 'auth');
  eq('it is not offered as a retry', auth.retryable, false);
  ok('it points at the setting to fix', auth.fixes && /Providers/.test(auth.message));
  eq('and does not repeat itself in a hint', auth.hint, '');
  const rl = assistFailure({ status: 429 }, { mode: 'write', opts: { length: 'long' } });
  eq('a rate limit is retryable', rl.retryable, true);
  ok('a rate limit is not a settings problem', !rl.fixes && !/Providers/.test(rl.hint));
  eq('the failure carries the mode that failed', rl.request.mode, 'write');
  eq('and the options as they were sent', rl.request.opts, { length: 'long' });
  eq('retry rebuilds that exact request', assistRetryRequest(rl), { mode: 'write', opts: { length: 'long', retry: true } });
  eq('an abort has nothing to replay', assistRetryRequest(assistFailure({ name: 'AbortError' }, { mode: 'write' })), null);
  eq('a failure without a request cannot be replayed', assistRetryRequest({ kind: 'network', request: {} }), null);
  const net = assistFailure(new Error('Failed to fetch'), { mode: 'write' });
  ok('a network failure still explains itself', net.kind === 'network' && net.retryable && !!net.hint);

  const { partialJsonFields } = PARTIAL;
  eq('a complete field is read', partialJsonFields('{"personality":"Warm."}'), { personality: 'Warm.' });
  const partial = partialJsonFields('{"personality":"Warm and quiet","scenario":"A bar');
  eq('a half-written field is included', partial.scenario, 'A bar');
  eq('the finished field is complete', partial.personality, 'Warm and quiet');
  eq('escaped quotes and newlines decode', partialJsonFields('{"a":"she said \\"hi\\"\\nthen left"}'), { a: 'she said "hi"\nthen left' });
  eq('a buffer with no fields yields nothing', partialJsonFields('{"find'), {});
}

// ── F4: streaming beats stay put ───────────────────────────────
{
  const { __splitSpeech } = SPEECH;
  eq('a closed quote is speech', __splitSpeech('She said "hello" and left.'), [{ kind: 'prose', text: 'She said ' }, { kind: 'say', text: 'hello' }, { kind: 'prose', text: ' and left.' }]);
  eq('a finished message keeps a lone quote as prose', __splitSpeech('She said "hello'), [{ kind: 'prose', text: 'She said "hello' }]);
  eq('a streaming quote is already speech', __splitSpeech('She said "hello', { openEnd: true }), [{ kind: 'prose', text: 'She said ' }, { kind: 'say', text: 'hello' }]);
  eq('a bare trailing quote is not a beat', __splitSpeech('She said "', { openEnd: true }), [{ kind: 'prose', text: 'She said "' }]);
}

done();
