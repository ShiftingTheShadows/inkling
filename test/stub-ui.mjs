// test/stub-ui.mjs — Stubbed-endpoint browser coverage for the assist paths.
//
// The node suites prove the pure helpers; this proves the parts that only exist
// in a browser: the request layer, SSE parsing, the partial-JSON preview, the
// error classifier's message in the UI, the RETRY wiring, field application and
// abort. A fake `fetch` is installed before the app boots and answers every
// `http://stub.local` request, so no API key or network is involved.
//
// Run with `npm run test:stub`. It builds the app, serves dist/ on 8901,
// launches headless Chromium via Playwright, drives the real UI and exits
// non-zero on the first failed expectation. Needs `npx playwright install
// chromium` once (Playwright is a devDependency).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const DIST = path.join(repoRoot, 'dist');
const PORT = 8901;
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log(`ok   ${name}`); }
  else { fail++; console.log(`FAIL ${name}${extra !== undefined ? '\n     ' + JSON.stringify(extra) : ''}`); }
};
const eq = (name, actual, expected) => check(name, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected });
const ok = (name, actual) => check(name, !!actual, actual);

// ── The stub, installed before any app code runs ──────────────────
function stubInit() {
  const realFetch = window.fetch.bind(window);
  const cfg = {
    mode: 'json', content: '', status: 200, statusText: 'Stub Error', body: '',
    headers: {}, chunks: [], chunkDelay: 20, delay: 0, calls: [], aborts: 0, complete: 0,
  };
  cfg.reset = next => {
    Object.assign(cfg, {
      mode: 'json', content: '', status: 200, statusText: 'Stub Error', body: '',
      headers: {}, chunks: [], chunkDelay: 20, delay: 0, complete: 0,
    }, next || {});
    cfg.calls = [];
    cfg.aborts = 0;
  };
  cfg.set = patch => Object.assign(cfg, patch);
  window.__stub = cfg;

  window.fetch = async (url, init = {}) => {
    const u = String(url && url.url ? url.url : url);
    if (!u.startsWith('http://stub.local')) return realFetch(url, init);
    cfg.calls.push({ url: u, body: typeof init.body === 'string' ? init.body : '' });
    if (cfg.delay) await new Promise(r => setTimeout(r, cfg.delay));
    if (init.signal && init.signal.aborted) throw new DOMException('Aborted', 'AbortError');

    if (cfg.mode === 'network') throw new TypeError('Failed to fetch');
    if (cfg.mode === 'status') {
      return new Response(cfg.body || 'stub error', {
        status: cfg.status, statusText: cfg.statusText, headers: cfg.headers,
      });
    }
    if (cfg.mode === 'sse') {
      const enc = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          let stopped = false;
          init.signal?.addEventListener('abort', () => {
            stopped = true;
            cfg.aborts++;
            try { controller.error(new DOMException('Aborted', 'AbortError')); } catch (e) {}
          });
          (async () => {
            try {
              for (const piece of cfg.chunks) {
                if (stopped) return;
                controller.enqueue(enc.encode(piece));
                await new Promise(r => setTimeout(r, cfg.chunkDelay));
              }
              if (stopped) return;
              controller.enqueue(enc.encode('data: [DONE]\n'));
              controller.close();
              cfg.complete++;
            } catch (e) {
              if (!stopped) { try { controller.error(e); } catch (x) {} }
            }
          })();
        },
      });
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }
    const payload = {
      choices: [{ message: { role: 'assistant', content: cfg.content } }],
      usage: { prompt_tokens: 10, completion_tokens: 10 },
    };
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}

// ── Static server ─────────────────────────────────────────────────
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.ico': 'image/x-icon',
};
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent((req.url || '/').split('?')[0]);
  let file = path.join(DIST, rel === '/' ? 'index.html' : rel);
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(DIST, 'index.html');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

// ── UI helpers ────────────────────────────────────────────────────
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function clickText(page, text, selector = 'button') {
  const hit = await page.evaluate(({ text, selector }) => {
    // offsetParent is null for anything inside a fixed-position overlay, which
    // is every modal, so measure the box instead.
    const shown = n => {
      const r = n.getBoundingClientRect();
      const s = getComputedStyle(n);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    const nodes = [...document.querySelectorAll(selector)].filter(shown);
    // Prefer the deepest match so clicking a sidebar row hits its own handler
    // rather than a wrapper that only contains the label.
    const matches = nodes.filter(n => (n.textContent || '').replace(/\s+/g, ' ').includes(text));
    const el = matches.find(n => ![...n.querySelectorAll(selector)].some(c => (c.textContent || '').replace(/\s+/g, ' ').includes(text))) || matches[0];
    if (!el) return false;
    el.click();
    return true;
  }, { text, selector });
  if (!hit) throw new Error(`no visible ${selector} matching "${text}"`);
}

async function waitApp(page) {
  await page.waitForFunction(() => document.querySelector('.topbar') && /Inkling/.test(document.body.innerText || ''), null, { timeout: 20000 });
}

async function setValue(page, selector, value) {
  await page.evaluate(({ selector, value }) => {
    const el = document.querySelector(selector);
    if (!el) throw new Error(`missing ${selector}`);
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, { selector, value });
}

async function setStub(page, cfg) { await page.evaluate(c => window.__stub.reset(c), cfg); }
async function stubState(page) { return page.evaluate(() => ({ calls: window.__stub.calls.length, aborts: window.__stub.aborts, complete: window.__stub.complete, lastBody: window.__stub.calls[window.__stub.calls.length - 1]?.body || '' })); }

async function openChatMenu(page) {
  await page.evaluate(() => document.querySelector('.chat-header-right button[title="More actions"]')?.click());
  await page.waitForSelector('.hdr-menu-item');
}

async function closeChatMenu(page) {
  await page.evaluate(() => {
    const overlay = [...document.querySelectorAll('.chat-header-right div, body > div')]
      .find(d => /inset: 0/.test(d.getAttribute('style') || ''));
    overlay?.click();
  });
  await sleep(120);
}
async function menuAction(page, label) {
  await openChatMenu(page);
  await clickText(page, label, '.hdr-menu-item');
  await page.waitForSelector('.modal-title');
}
async function closeModal(page) {
  for (let i = 0; i < 4; i++) {
    const overlay = page.locator('.modal-overlay:visible').last();
    if (!(await overlay.count())) return;
    const close = overlay.locator('.modal-close').first();
    if (await close.count()) await close.click({ force: true });
    else await overlay.click({ position: { x: 4, y: 4 }, force: true });
    await sleep(250);
  }
}
async function fieldValue(page, label) {
  return page.evaluate(l => {
    const groups = [...document.querySelectorAll('.form-group')];
    const g = groups.find(x => ((x.querySelector(':scope > .form-label') || {}).textContent || '').trim() === l);
    const f = g?.querySelector('textarea, input');
    return f ? f.value : null;
  }, label);
}

// ── SSE builders ──────────────────────────────────────────────────
// A real model streams JSON as text. These helpers build SSE frames whose
// content is a slice of a JSON document, then chop the whole byte stream at
// arbitrary offsets so individual TCP reads end mid-line, mid-token and even
// mid-escape — exactly what the reader/parser has to survive.
function sseFrames(pieces) {
  return pieces.map(p => `data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n`).join('');
}
function chop(raw, size) {
  const out = [];
  for (let i = 0; i < raw.length; i += size) out.push(raw.slice(i, i + size));
  return out;
}

// ── The run ───────────────────────────────────────────────────────
const GENS = []; // every pageerror / console error, checked at the end
let PAGE = null;

async function main() {
  console.log('• building dist');
  execFileSync(process.execPath, ['build.mjs'], { cwd: repoRoot, stdio: 'inherit' });
  await new Promise(res => server.listen(PORT, '127.0.0.1', res));

  // Use whatever Chromium actually exists. Playwright's default path is tried
  // first; a system/unpacked build can be named with STUB_CHROME. The optional
  // node_modules/.pwlibs tree holds the shared libraries a slim container is
  // missing (libnss3 and friends), so the test runs without root.
  const home = process.env.HOME || '';
  const chromePath = [
    process.env.STUB_CHROME,
    path.join(home, '.cache/ms-playwright/chromium_headless_shell-1148/chrome-linux/headless_shell'),
    path.join(home, '.cache/ms-playwright/chromium-1148/chrome-linux/chrome'),
  ].filter(Boolean).find(p => fs.existsSync(p));
  const extraLibs = path.join(repoRoot, 'node_modules/.pwlibs/usr/lib/x86_64-linux-gnu');
  const launch = { headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--disable-setuid-sandbox', '--no-proxy-server'] };
  if (chromePath) launch.executablePath = chromePath;
  if (fs.existsSync(extraLibs)) {
    // A slim container has no fontconfig configuration, and Chromium's font
    // service crashes without one. Generate a minimal config next to the
    // unpacked fonts and point the browser at it.
    const fcDir = path.join(repoRoot, 'node_modules/.pwlibs/fc');
    fs.mkdirSync(fcDir, { recursive: true });
    const fcFile = path.join(fcDir, 'fonts.conf');
    fs.writeFileSync(fcFile, `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">\n<fontconfig>\n  <dir>${path.join(repoRoot, 'node_modules/.pwlibs/usr/share/fonts')}</dir>\n  <cachedir>${path.join(repoRoot, 'node_modules/.pwlibs/fc-cache')}</cachedir>\n</fontconfig>\n`);
    launch.env = {
      ...process.env,
      LD_LIBRARY_PATH: extraLibs + (process.env.LD_LIBRARY_PATH ? ':' + process.env.LD_LIBRARY_PATH : ''),
      FONTCONFIG_FILE: fcFile,
      FONTCONFIG_PATH: fcDir,
    };
    launch.args.push('--disable-remote-fonts');
  }
  const browser = await chromium.launch(launch);
  const context = await browser.newContext();
  await context.addInitScript({ content: `(${stubInit.toString()})();` });
  const page = await context.newPage();
  PAGE = page;
  page.setDefaultTimeout(25000);
  page.on('pageerror', e => GENS.push(`pageerror: ${e.message}`));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/manifest|apple-mobile-web-app|403/.test(t)) return; // preview/proxy noise
    GENS.push(`console: ${t}`);
  });

  // ── Fixture ─────────────────────────────────────────────────────
  await page.goto(BASE);
  await waitApp(page);
  await page.evaluate(() => {
    const s = window.S.settings();
    const now = new Date().toISOString();
    window.S.saveSettings({
      ...s, provider: 'custom', utilityProvider: '', webSearch: false,
      uiStyle: 'modern', chatSegments: true,
      providers: { ...s.providers, custom: { endpoint: 'http://stub.local', key: 'k', model: 'stub-model' } },
    });
    window.S.saveChars([{
      id: 'ui_fixture', name: 'Vesper', isGroup: false,
      description: 'A quiet bartender who keeps the taps clean.',
      personality: 'Soft-spoken and wry.',
      scenario: 'A rain-soaked bar at closing time.',
      firstMessage: '*She wipes a glass.*\n\n"Rough night?"',
      exampleDialogues: '{{char}}: "Sit down."',
      systemPrompt: '', tags: [], avatar: '', favorite: false,
      createdAt: now, updatedAt: now,
    }]);
    window.S.saveChat('ui_fixture', [
      { id: 'a1', role: 'assistant', content: '*She leans on the bar.*\n\n"Rough night?"\n\nThe rain keeps falling.', timestamp: now },
      { id: 'u1', role: 'user', content: 'You have no idea.', timestamp: now },
      { id: 'a3', role: 'assistant', content: '"Sit down, then. I will pour."', timestamp: now },
      { id: 'u2', role: 'user', content: 'You always this kind?', timestamp: now },
      { id: 'a4', role: 'assistant', content: '*She shrugs and slides the glass over.*\n\n"Only to strangers."', timestamp: now },
      { id: 'u3', role: 'user', content: 'Lucky me.', timestamp: now },
    ]);
  });
  await sleep(400);
  await page.reload();
  await waitApp(page);
  await clickText(page, 'Vesper', 'div');
  await page.waitForSelector('.chat-view');

  // ── 1. Continuity audit: findings, single FIX, APPLY ALL, undo ──
  check('audit: chat menu opens', await (async () => {
    await openChatMenu(page);
    const items = await page.locator('.hdr-menu-item').allInnerTexts();
    await closeChatMenu(page);
    return items.some(t => /Check Character Voice/.test(t)) && items.some(t => /Distill Chat Into Card/.test(t));
  })());

  const ORIGINAL_PERSONALITY = 'Soft-spoken and wry.';
  const ORIGINAL_SCENARIO = 'A rain-soaked bar at closing time.';
  await setStub(page, {
    mode: 'json',
    content: JSON.stringify({ findings: [
      { field: 'personality', severity: 'high', problem: 'Soft-spoken in the card but shouting in the greeting.', fix: 'Soft-spoken and watchful; short, low sentences.' },
      { field: 'scenario', severity: 'medium', problem: 'The scenario contradicts where the first message happens.', fix: 'A rain-soaked bar, after last call.' },
      { field: 'firstMessage', severity: 'low', problem: 'The greeting does not name the room.', fix: '' },
    ] }),
  });
  await page.evaluate(() => document.querySelector('.chat-header-right button[title="More actions"]').click());
  await page.evaluate(() => [...document.querySelectorAll('.hdr-menu-item')].find(n => /Edit Character/.test(n.textContent || ''))?.click());
  await page.waitForFunction(() => /EDIT CHARACTER/.test(document.body.innerText || ''), null, { timeout: 10000 });
  await clickText(page, 'AI ASSIST');
  await page.waitForSelector('.assist-tab');
  await clickText(page, 'Audit card', '.assist-tab');
  await clickText(page, 'AUDIT CARD');
  await page.waitForSelector('.assist-audit-row');
  eq('audit: all three findings render', await page.locator('.assist-audit-row').count(), 3);
  ok('audit: severity and problem are shown', /HIGH/.test(await page.locator('.assist-audit-row').first().innerText()));
  eq('audit: the request carried the card', (await stubState(page)).lastBody.includes('A quiet bartender'), true);

  await clickText(page, 'FIX');
  await sleep(200);
  eq('audit: single FIX writes the field', await fieldValue(page, 'PERSONALITY'), 'Soft-spoken and watchful; short, low sentences.');
  eq('audit: the fix is undoable', await page.locator('.assist-undo-row button', { hasText: 'Personality' }).count(), 1);
  await clickText(page, '↺ Personality');
  await sleep(150);
  eq('audit: undo restores the original value', await fieldValue(page, 'PERSONALITY'), ORIGINAL_PERSONALITY);

  await clickText(page, 'APPLY ALL FIXES');
  await sleep(250);
  eq('audit: APPLY ALL writes personality', await fieldValue(page, 'PERSONALITY'), 'Soft-spoken and watchful; short, low sentences.');
  eq('audit: APPLY ALL writes scenario', await fieldValue(page, 'SCENARIO'), 'A rain-soaked bar, after last call.');
  eq('audit: both edits are undoable', await page.locator('.assist-undo-row button[title^="Restore the value"]').count(), 2);
  await closeModal(page);
  await sleep(200);

  // ── 2. Voice drift check ────────────────────────────────────────
  await setStub(page, {
    mode: 'json',
    content: JSON.stringify({ findings: [
      { severity: 'high', problem: 'Vesper starts shouting mid-scene, against a soft-spoken card.', quote: '“SIT DOWN AND LISTEN!”' },
    ] }),
  });
  await menuAction(page, 'Check Character Voice');
  await page.waitForSelector('.chat-tool-found');
  eq('voice: one finding renders', await page.locator('.chat-tool-found').count(), 1);
  ok('voice: the drift is named in plain language', /shouting mid-scene/.test(await page.locator('.chat-tool-found').innerText()));
  ok('voice: the offending quote is shown', /SIT DOWN/.test(await page.locator('.chat-tool-quote').innerText()));
  await closeModal(page);

  // ── 3. Distill: per-field apply ────────────────────────────────
  const DISTILLED = {
    exampleDialogues: '{{char}}: "First one is on the house."\n{{user}}: "You say that every night."',
    personality: 'Dry, watchful, warms up after the second round.',
    scenario: 'A rain-soaked bar, minutes before closing.',
  };
  await setStub(page, { mode: 'json', content: JSON.stringify(DISTILLED) });
  await menuAction(page, 'Distill Chat Into Card');
  await page.waitForSelector('.chat-tool-block');
  eq('distill: three fields are proposed', await page.locator('.chat-tool-block').count(), 3);
  const labels = await page.locator('.chat-tool-label').allInnerTexts();
  ok('distill: the labels name the card fields', ['EXAMPLE DIALOGUES', 'PERSONALITY', 'SCENARIO'].every(l => labels.some(x => x.includes(l))));

  for (let i = 0; i < 3; i++) {
    await clickText(page, 'APPLY TO CARD');
    await sleep(250);
  }
  const saved = await page.evaluate(() => window.S.chars().find(c => c.id === 'ui_fixture'));
  eq('distill: example dialogues are written to the card', saved.exampleDialogues, DISTILLED.exampleDialogues);
  eq('distill: personality is written to the card', saved.personality, DISTILLED.personality);
  eq('distill: scenario is written to the card', saved.scenario, DISTILLED.scenario);
  eq('distill: applied fields leave the modal', await page.locator('.chat-tool-block').count(), 0);
  await closeModal(page);

  // ── 4. Streamed generation: fields fill in as the stream arrives ─
  const genJson = JSON.stringify({
    description: 'A weathered barkeep who keeps the taps spotless and the regulars at arm’s length.',
    personality: 'Dry, watchful, warms slowly but completely.',
    firstMessage: '*She pours without asking.*\n\n"Sit. First one is on the house."',
  });
  const pieces = [];
  for (let i = 0; i < genJson.length; i += 70) pieces.push(genJson.slice(i, i + 70));
  await setStub(page, { mode: 'sse', chunks: chop(sseFrames(pieces), 280), chunkDelay: 90 });

  // Fresh page: earlier phases leave closed modals mounted, and a reload is
  // the honest way to start this phase from the same state a user would.
  await page.reload();
  await waitApp(page);
  await clickText(page, 'Vesper', 'div');
  await page.waitForSelector('.chat-view');
  await page.evaluate(() => document.querySelector('.chat-header-right button[title="More actions"]').click());
  await page.evaluate(() => [...document.querySelectorAll('.hdr-menu-item')].find(n => /Edit Character/.test(n.textContent || ''))?.click());
  await page.waitForFunction(() => /EDIT CHARACTER/.test(document.body.innerText || ''), null, { timeout: 10000 });
  await clickText(page, 'AI ASSIST');
  await page.waitForSelector('.assist-tab', { timeout: 8000 }).catch(async err => {
    console.log('DEBUG', JSON.stringify(await page.evaluate(() => ({
      overlays: document.querySelectorAll('.modal-overlay:visible').length,
      titles: [...document.querySelectorAll('.modal-title')].map(t => t.textContent),
      assistBtns: [...document.querySelectorAll('button')].filter(b => /AI ASSIST/.test(b.textContent)).map(b => b.getBoundingClientRect().width),
      tabs: document.querySelectorAll('.assist-tab').length,
    }))));
    throw err;
  });
  await page.locator('textarea[placeholder^="e.g. "]').first().fill('A weathered bartender who has seen everything twice.');
  // A card with existing text labels the same action IMPROVE; either way it
  // runs generateFields against the stub stream.
  try { await clickText(page, 'GENERATE'); } catch { await clickText(page, 'IMPROVE'); }

  // The progressive assertion: a finished field is visible while the rest of
  // the JSON is still on the wire.
  let progressive = false;
  try {
    await page.waitForFunction(() => {
      const s = document.querySelector('.assist-stream-preview');
      if (!s) return false;
      const text = s.textContent || '';
      return /description/i.test(text) && !/PREVIEW — generated fields/.test(document.body.textContent || '');
    }, null, { timeout: 8000 });
    progressive = true;
  } catch (e) { progressive = false; }
  ok('generation: fields fill in progressively while streaming', progressive);

  await page.waitForSelector('text=PREVIEW — generated fields', { timeout: 15000 });
  const previewText = await page.evaluate(() => document.body.textContent);
  ok('generation: the finished preview carries the streamed field text', /weathered barkeep/.test(previewText));
  await clickText(page, 'APPLY TO CHARACTER');
  await sleep(300);
  eq('generation: the applied description matches the stream', await fieldValue(page, 'DESCRIPTION'), JSON.parse(genJson).description);
  eq('generation: applying is undoable', await page.locator('.assist-undo-row button', { hasText: 'Description' }).count(), 1);
  await closeModal(page);
  await sleep(200);

  // ── 5. Selection-scoped rewrite ────────────────────────────────
  const REWRITE_TEXT = 'She leans on the bar. The rain keeps falling.';
  await setStub(page, { mode: 'json', content: 'taps her knuckles on the wood' });
  await page.evaluate(() => document.querySelector('.msg[data-msg-id="a1"] button[title^="Edit in place"]').click());
  await page.waitForSelector('.msg-edit-textarea');
  const span = await page.evaluate(text => {
    const ta = document.querySelector('.msg-edit-textarea');
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(ta, text);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    const s = text.indexOf('leans on the bar');
    const e = s + 'leans on the bar'.length;
    ta.focus();
    ta.setSelectionRange(s, e);
    return { s, e };
  }, REWRITE_TEXT);
  await clickText(page, 'SHORTER', '.msg-rewrite-row button');
  await page.waitForFunction(() => /taps her knuckles/.test(document.querySelector('.msg-edit-textarea')?.value || ''), null, { timeout: 10000 });
  const rewritten = await page.evaluate(() => document.querySelector('.msg-edit-textarea').value);
  eq('rewrite: only the selected span is replaced', rewritten, REWRITE_TEXT.slice(0, span.s) + 'taps her knuckles on the wood' + REWRITE_TEXT.slice(span.e));
  ok('rewrite: the untouched head and tail survive', rewritten.startsWith('She ') && rewritten.endsWith('. The rain keeps falling.'));
  const rewriteBody = (await stubState(page)).lastBody;
  ok('rewrite: the request carried the whole message for context', rewriteBody.includes('The rain keeps falling'));
  await clickText(page, 'CANCEL', '.msg-edit-actions button');
  await sleep(150);

  // ── 6. Mid-stream beats: an unclosed quote is already speech ────
  const beatChunks = chop(sseFrames(['She looks up and says "hello', ' there." Then she waits.']), 999);
  await setStub(page, { mode: 'sse', chunks: beatChunks, chunkDelay: 900 });
  await page.locator('.msg-input').fill('Say something.');
  await page.locator('.msg-input').press('Enter');
  await page.waitForFunction(() => {
    const m = [...document.querySelectorAll('.msg')].pop();
    return m && m.querySelector('.md-beat-speech') && /hello/.test(m.textContent || '');
  }, null, { timeout: 8000 });
  const midSay = await page.evaluate(() => {
    const m = [...document.querySelectorAll('.msg')].pop();
    return { speech: !!m.querySelector('.md-beat-speech'), say: m.querySelector('.md-say')?.textContent || '', cursor: !!m.querySelector('.cursor') };
  });
  ok('stream: an unclosed quote already renders as a speech beat', midSay.speech);
  ok('stream: the open quote is marked as spoken text', /hello/.test(midSay.say));
  ok('stream: the reply is visibly mid-stream', midSay.cursor);
  await page.waitForFunction(() => !document.querySelector('.cursor'), null, { timeout: 15000 });
  const doneSay = await page.evaluate(() => {
    const m = [...document.querySelectorAll('.msg')].filter(x => x.classList.contains('assistant')).pop();
    return { speech: !!m.querySelector('.md-beat-speech'), text: m.textContent || '' };
  });
  ok('stream: it stays a speech beat once the quote closes', doneSay.speech && /there/.test(doneSay.text));

  // ── 7. Abort cancels the real request and leaves the UI usable ──
  const longChunks = [];
  for (let i = 0; i < 60; i++) longChunks.push(`data: ${JSON.stringify({ choices: [{ delta: { content: `word ${i} ` } }] })}\n`);
  await setStub(page, { mode: 'sse', chunks: longChunks, chunkDelay: 120 });
  await page.locator('.msg-input').fill('Talk forever.');
  await page.locator('.msg-input').press('Enter');
  await page.waitForFunction(() => /word 2/.test(document.body.textContent || ''), null, { timeout: 10000 });
  const generatingBefore = await page.evaluate(() => document.querySelector('.btn-send')?.getAttribute('title'));
  await page.locator('.btn-send').click();
  await page.waitForFunction(() => !document.querySelector('.cursor'), null, { timeout: 8000 });
  await sleep(300);
  const afterAbort = await stubState(page);
  ok('abort: the in-flight stream saw its signal abort', afterAbort.aborts >= 1, afterAbort);
  ok('abort: no further chunks were consumed', afterAbort.complete === 0, afterAbort);
  ok('abort: the partial reply is kept', /word 2/.test(await page.evaluate(() => document.body.textContent || '')));

  await setStub(page, { mode: 'json', content: 'Back on my feet.' });
  await page.locator('.msg-input').fill('Still there?');
  await page.locator('.msg-input').press('Enter');
  await page.waitForFunction(() => /Back on my feet/.test(document.body.textContent || ''), null, { timeout: 10000 });
  ok('abort: the next turn still completes', true);

  // ── 8. Error classes: plain language + replayable RETRY ────────
  const errorCases = [
    { id: 'auth', cfg: { mode: 'status', status: 401, statusText: 'Unauthorized', body: 'no key' }, expect: /API key was refused/, retry: false },
    { id: 'not-found', cfg: { mode: 'status', status: 404, statusText: 'Not Found', body: 'model not found' }, expect: /model is not available/, retry: false },
    { id: 'rate-limit', cfg: { mode: 'status', status: 429, statusText: 'Too Many Requests', body: 'slow down', headers: { 'Retry-After': '1' } }, expect: /Rate limited/, retry: true, slow: true },
    { id: 'offline', cfg: { mode: 'network' }, expect: /did not answer/, retry: true, slow: true },
    { id: 'bad-json', cfg: { mode: 'json', content: 'this is not json at all' }, expect: /could not be used/, retry: true },
  ];

  for (const c of errorCases) {
    await setStub(page, c.cfg);
    await menuAction(page, 'Distill Chat Into Card');
    await page.waitForSelector('.chat-tool-error', { timeout: c.slow ? 25000 : 15000 });
    const text = await page.locator('.chat-tool-error').innerText();
    ok(`errors/${c.id}: plain-language message`, c.expect.test(text), text);
    const retryVisible = await page.locator('.chat-tool-error button', { hasText: 'RETRY' }).count();
    eq(`errors/${c.id}: RETRY ${c.retry ? 'offered' : 'withheld'}`, retryVisible, c.retry ? 1 : 0);

    if (c.retry) {
      await setStub(page, { mode: 'json', content: JSON.stringify(DISTILLED) });
      await clickText(page, 'RETRY', '.chat-tool-error button');
      await page.waitForSelector('.chat-tool-block', { timeout: 15000 });
      eq(`errors/${c.id}: the replay succeeds after a good response`, await page.locator('.chat-tool-block').count(), 3);
    }
    await closeModal(page);
  }

  // ── 9. No new console/page errors ─────────────────────────────
  eq('no page or console errors during the run', GENS, []);

  await browser.close();
  await new Promise(res => server.close(res));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch(async e => {
  console.error(`\nFATAL ${e && e.stack || e}`);
  try {
    if (PAGE) {
      const state = await PAGE.evaluate(() => ({
        text: (document.body.innerText || '').replace(/\s+/g, ' ').slice(-900),
        overlays: document.querySelectorAll('.modal-overlay:visible').length,
        titles: [...document.querySelectorAll('.modal-title')].map(t => t.textContent),
      }));
      console.error('PAGE STATE ' + JSON.stringify(state, null, 2));
    }
  } catch (inner) {}
  if (GENS.length) console.error('page errors:\n' + GENS.join('\n'));
  try { await new Promise(res => server.close(res)); } catch {}
  process.exit(1);
});
