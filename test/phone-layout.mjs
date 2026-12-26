// Phone layout check in a real browser: run after `npm run build`.
//   node test/phone-layout.mjs [screenshot folder]
// Opens a chat at phone sizes, held both ways, and fails if the messages are
// squeezed, anything runs off the screen or the composer is out of reach.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const OUT = process.argv[2] || 'phone-shots';
fs.mkdirSync(OUT, { recursive: true });
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.woff2': 'font/woff2', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let file = path.join(DIST, decodeURIComponent(req.url.split('?')[0]));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(8902, '127.0.0.1', r));
const BASE = 'http://127.0.0.1:8902';

let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${extra}`); if (!ok) failed++; };

// name, width, height, least share of the height the messages must get
const PHONES = [
  ['upright-360x716', 360, 716, 0.62],
  ['upright-412x860', 412, 860, 0.65],
  ['side-716x336', 716, 336, 0.42],
  ['side-890x392', 890, 392, 0.45],
];

async function openChat(page) {
  await page.goto(BASE);
  await page.waitForSelector('.topbar');
  await page.evaluate(() => {
    const now = new Date().toISOString();
    window.S.saveSettings({ ...window.S.settings(), avatarScale: 1.6, uiStyle: 'modern' });
    window.S.saveChars([{ id: 'p', name: 'Franklin Richards (Kid)', description: 'x', firstMessage: 'Hi', tags: [], avatar: '', createdAt: now, updatedAt: now }]);
    window.S.saveChat('p', Array.from({ length: 6 }, (_, i) => ({
      id: 'm' + i, role: i % 2 ? 'user' : 'assistant', timestamp: now,
      content: '*The door clicks shut. The living room is a planet now, cushions piled into mountains, the rug an ocean of lava.*\n\n"You coming or not?"',
    })));
  });
  await page.waitForTimeout(500);
  await page.reload();
  await page.waitForSelector('.topbar');
  // On a phone the character list is a drawer that starts closed.
  if (!(await page.locator('.sidebar').count())) await page.click('button[title="Show sidebar"]');
  await page.locator('.char-card').first().click();
  await page.waitForSelector('.chat-view .msg');
  await page.waitForTimeout(600);
}

const measure = page => page.evaluate(() => {
  const box = s => document.querySelector(s)?.getBoundingClientRect();
  const shown = n => n.getBoundingClientRect().width > 0;
  const msgs = document.querySelector('.messages-container');
  return {
    w: innerWidth, h: innerHeight,
    messages: Math.round(box('.messages-container').height),
    header: Math.round(box('.chat-header')?.height || 0),
    input: Math.round(box('.msg-input').height),
    inputWidth: Math.round(box('.msg-input').width),
    composerBottom: Math.round(box('.input-area').bottom),
    inputBottom: Math.round(box('.msg-input').bottom),
    sendRight: Math.round(box('.btn-send').right),
    pageOverflow: document.documentElement.scrollWidth - innerWidth,
    chatOverflow: msgs.scrollWidth - msgs.clientWidth,
    offscreen: [...document.querySelectorAll('.chat-header-right button, .topbar button')]
      .filter(n => shown(n) && (n.getBoundingClientRect().right > innerWidth + 1 || n.getBoundingClientRect().left < -1)).map(n => n.title),
    statusbar: getComputedStyle(document.querySelector('.statusbar')).display,
    toolsButton: getComputedStyle(document.querySelector('.composer-tools-btn')).display,
  };
});

const browser = await chromium.launch();
for (const [name, width, height, share] of PHONES) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await openChat(page);
    const m = await measure(page);
    console.log(name, JSON.stringify(m));
    await page.screenshot({ path: `${OUT}/${name}.png` });
    check(`${name}: messages get the space`, m.messages >= height * share, `${m.messages}px of ${height}`);
    check(`${name}: nothing runs off sideways`, m.pageOverflow <= 0 && m.chatOverflow <= 1 && !m.offscreen.length, m.offscreen.join(', '));
    check(`${name}: one-line header and composer`, m.header <= 52 && m.input <= 60, `header ${m.header}, input ${m.input}`);
    check(`${name}: composer on screen`, m.composerBottom <= height + 1 && m.composerBottom >= height - 4 && m.sendRight <= width && m.inputWidth >= 180);

    await page.click('.composer-tools-btn');
    await page.waitForTimeout(200);
    const open = await measure(page);
    console.log(name, 'tools open', JSON.stringify(open));
    await page.screenshot({ path: `${OUT}/${name}-tools.png` });
    check(`${name}: tools open, composer still on screen`, open.inputBottom <= height + 1 && open.composerBottom <= height + 1 && open.messages >= 40 && open.pageOverflow <= 0, `messages ${open.messages}px`);
    await page.click('.composer-tools-btn');

    // The keyboard: the Android app shrinks the page by its height.
    const keyboard = width > height ? 190 : 300;
    await page.setViewportSize({ width, height: height - keyboard });
    await page.click('.msg-input');
    await page.waitForTimeout(400);
    const typing = await measure(page);
    console.log(name, 'keyboard up', JSON.stringify(typing));
    await page.screenshot({ path: `${OUT}/${name}-keyboard.png` });
    check(`${name}: keyboard up, can read and type`, typing.messages >= 50 && typing.inputBottom <= typing.h + 1, `messages ${typing.messages}px`);
    check(`${name}: no page errors`, !errors.length, errors.join(' | '));
  } catch (e) {
    check(`${name}: ran`, false, e.message);
    await page.screenshot({ path: `${OUT}/${name}-error.png` });
  }
  await context.close();
}

// A desktop window keeps its own layout.
{
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await openChat(page).catch(async () => {});
  const m = await measure(page);
  console.log('desktop', JSON.stringify(m));
  await page.screenshot({ path: `${OUT}/desktop.png` });
  check('desktop: status bar stays, no tools button', m.statusbar !== 'none' && m.toolsButton === 'none');
  await context.close();
}

await browser.close();
server.close();
console.log(failed ? `${failed} failed` : 'phone layout ok');
process.exit(failed ? 1 : 0);
