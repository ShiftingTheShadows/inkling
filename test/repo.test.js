// F43: the deploy comments must name the host this project actually deploys to.
// Vercel (vercel.json + .github/workflows/web.yml) builds `npm run build` into
// dist/, so build.mjs and the call-site comments should say so — an old Netlify
// reference sends anyone debugging a deploy to the wrong dashboard.
import fs from 'node:fs';
import { makeRunner } from './harness.js';

const { eq, ok, done } = makeRunner();
const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const build = read('build.mjs');
const utils = read('src/hmm-utils.jsx');
const vercel = JSON.parse(read('vercel.json'));

ok('the deploy target is Vercel', vercel.buildCommand === 'npm run build' && vercel.outputDirectory === 'dist');

ok('build.mjs does not claim Netlify publishes dist/', !/netlify/i.test(build));
ok('build.mjs names the host it actually deploys to', /vercel/i.test(build));
eq('build.mjs documents the production output', /production version to dist\/|writes[\s\S]{0,40}dist\//.test(build), true);

ok('no source comment claims a Netlify function hosts the API', !/netlify/i.test(utils));
ok('the API comment names the same host as the deploy', /api\/anthropic|vercel/i.test(utils));

// G9: a utility call (assist, panel, generator — anything that passes its own
// system prompt or asks for JSON) must ask callAI to throw, so a provider
// failure is never handed to the review slot as if the model had written it.
const callSites = src => {
  const out = [];
  let i = 0, at;
  while ((at = src.indexOf('callAI(', i)) >= 0) {
    let depth = 0, j = at + 'callAI'.length;
    for (; j < src.length; j++) {
      if (src[j] === '(') depth++;
      else if (src[j] === ')') { depth--; if (!depth) break; }
    }
    out.push(src.slice(at, j + 1));
    i = j + 1;
  }
  return out;
};
// Only the options argument matters, and a chat turn is not a utility call even
// when it carries a system prompt: `startAbortable` is what the transcript
// streaming path spreads in, and its error bubble is deliberate (B11).
const argsOf = call => {
  const body = call.slice(call.indexOf('(') + 1, -1);
  const args = [];
  let depth = 0, cur = '';
  for (const ch of body) {
    if ('([{'.includes(ch)) depth++;
    if (')]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) { args.push(cur); cur = ''; continue; }
    cur += ch;
  }
  args.push(cur);
  return args.map(a => a.trim());
};
const calls = [...callSites(read('src/hmm-chat.jsx')), ...callSites(read('src/hmm-modals.jsx')), ...callSites(utils)];
const utilityCalls = calls
  .map(c => argsOf(c).pop())
  .filter(a => (/\bsystem\s*[:,}]/.test(a) || /structured:\s*true/.test(a)) && !/startAbortable/.test(a));
ok('the utility calls are found', utilityCalls.length >= 8);
ok('each utility call asks for the failure instead of error text', utilityCalls.every(c => /throwOnError:\s*true/.test(c)));
ok('callAI honours that request', /const throwOnError = !!opts\.throwOnError/.test(utils));
ok('a chat turn still keeps its error bubble', !/callAI\(apiMsgs, char, aiSettings\(\), \(partial[^)]*\)\s*=>\s*\{[\s\S]{0,80}throwOnError/.test(read('src/hmm-chat.jsx')));

done();
