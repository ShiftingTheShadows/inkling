// G7: the context inspector answers "what is the model actually being sent,
// and how much room is left" before the send happens — including saying plainly
// when the provider has not reported usage and the number is only an estimate.
import fs from 'node:fs';
import { loadSlice, makeRunner } from './harness.js';

const { eq, ok, done } = makeRunner();

// The inspector lives inside the USAGE region and counts with that region's
// estimators, so the whole region is loaded together.
const C = (() => {
  try { return loadSlice('/* USAGE-START */', '/* USAGE-END */'); }
  catch (e) { ok('the context inspector helpers are present', false, e.message); return {}; }
})();

const { contextInspector, contextReportedTokens } = C;

const msgs = [
  { role: 'user', content: 'abcd' },            // 1 est. token
  { role: 'assistant', content: 'abcdefgh' },   // 2 est. tokens
];
const system = 'x'.repeat(400);                 // 100 est. tokens

const info = contextInspector({ system, messages: msgs, contextLength: 1000 });
eq('the transcript estimate is counted', info.messageTokens, 3);
eq('the system prompt is counted separately', info.systemTokens, 100);
eq('the next input adds both', info.totalTokens, 103);
eq('the message count is what the model will get', info.messageCount, 2);
eq('the window is the one it was given', info.window, 1000);
ok('the percentage is of the window', Math.abs(info.pct - 10.3) < 0.001);
eq('the provider has reported nothing yet', info.reported, false);
ok('and the card says the counts are estimated', /estimated/i.test(info.note));
ok('no reported figure is invented', info.reportedTokens === 0);
ok('eight messages is the summarizer threshold', contextInspector({ messages: new Array(7).fill({ role: 'user', content: 'a' }) }).canSummarize === false
  && contextInspector({ messages: new Array(8).fill({ role: 'user', content: 'a' }) }).canSummarize === true);

const reported = contextInspector({
  system: '',
  messages: [...msgs, { role: 'assistant', content: 'hi', usage: { input: 800, output: 40 } }],
  contextLength: 2000,
});
eq('a reported turn is flagged as reported', reported.reported, true);
eq('the reported total is input plus output', reported.reportedTokens, 840);
ok('the note names the provider figure', /reported 840 tokens/i.test(reported.note));
eq('an empty system prompt costs nothing', reported.systemTokens, 0);
eq('the message count includes the reported turn', reported.messageCount, 3);

eq('several older reported turns are not summed', contextReportedTokens([
  { role: 'assistant', content: 'a', usage: { input: 10, output: 5 } },
  { role: 'assistant', content: 'b' },
]), 15);
eq('no reported usage is null, not zero', contextReportedTokens([{ role: 'user', content: 'hi' }]), null);

const fallback = contextInspector({ messages: [], contextLength: 0 });
ok('a missing window falls back to the default', fallback.window > 0);
eq('an empty chat costs nothing yet', fallback.totalTokens, 0);
ok('the percentage never exceeds a hundred', contextInspector({ system: 'x'.repeat(40000), messages: [], contextLength: 100 }).pct === 100);
eq('missing input is tolerated', contextInspector().messageCount, 0);

// ── wiring ─────────────────────────────────────────────────────
{
  const chat = fs.readFileSync(new URL('../src/hmm-chat.jsx', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../src/hmm-app.jsx', import.meta.url), 'utf8');
  const modals = fs.readFileSync(new URL('../src/hmm-modals.jsx', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  ok('the inspector is built from the real system prompt', /groupSystem\(members\?\.\[0\] \|\| char, messages\)[\s\S]{0,80}buildSystemPrompt\(char, settings, messages\)/.test(chat));
  ok('it is opened with the measured info', /ctx\.openModal\('context', \{[\s\S]{0,220}contextInspector\(\{ system, messages, contextLength: modelContextLength\(settings\) \}\)/.test(chat));
  ok('the modal exists and is registered', /function ContextInspectorModal/.test(modals) && /Object\.assign\(window, \{[^}]*ContextInspectorModal/.test(modals));
  ok('the app renders it', /modal\?\.type === 'context'[\s\S]{0,80}<ContextInspectorModal/.test(app) && /^const \{.*ContextInspectorModal.*\} = window;/m.test(app));
  ok('the built prompt is shown, not summarised', /<pre className="ctx-inspect-system">\{info\.system/.test(modals));
  ok('the card states whether the number is measured or estimated', /ctx-inspect-note/.test(modals) && /info\.reported \? '✓ ' : '≈ '/.test(modals));
  ok('the summarizer is one button away', /data\.onSummarize && data\.onSummarize\(\)/.test(modals) && /SUMMARIZE CONTEXT/.test(modals));
  ok('and it is disabled with a reason when there is too little to fold', /disabled=\{!info\.canSummarize \|\| !data\.onSummarize\}/.test(modals) && /at least 8 messages/.test(modals));
  ok('the prompt can be copied', /navigator\.clipboard\.writeText\(info\.system/.test(modals));
  ok('there is a header menu entry', /headerMenuItem\('Context Inspector'/.test(chat));
  ok('the context bar opens it too', /className="context-bar" role="button"[\s\S]{0,200}openContextInspector/.test(chat));
  ok('it is styled', /\.ctx-inspect-stats \{/.test(css) && /\.ctx-inspect-system \{/.test(css) && /\.context-bar \{ height: 2px; background: var\(--border\); flex-shrink: 0; cursor: pointer; \}/.test(css));
}

done();
