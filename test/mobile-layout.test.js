// G14: the phone layout has to survive notches, the on-screen keyboard and a
// thumb — so the app owns the safe areas and the assist panel is a sheet that
// cannot cover the composer.
import fs from 'node:fs';
import { makeRunner } from './harness.js';

const { ok, done } = makeRunner();

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

const rule = sel => {
  const at = html.indexOf(`${sel} {`);
  return at < 0 ? '' : html.slice(at, html.indexOf('}', at) + 1);
};
const mediaBlock = q => {
  const at = html.indexOf(q);
  return at < 0 ? '' : html.slice(at, html.indexOf('}\n}', at) + 3);
};

// ── viewport ───────────────────────────────────────────────────
ok('the viewport claims the whole screen including cutouts', /content="[^"]*viewport-fit=cover/.test(html));
ok('the keyboard resizes the content where the browser supports it', /interactive-widget=resizes-content/.test(html));

// ── safe areas ─────────────────────────────────────────────────
const appRule = rule('.app');
ok('the app is sized to the visible viewport', /--vvh, 100dvh/.test(appRule) && /height: 100dvh/.test(appRule));
ok('the app pads the notch and the home indicator', /padding-top: env\(safe-area-inset-top/.test(appRule) && /padding-bottom: env\(safe-area-inset-bottom/.test(appRule));

const sidebar = mediaBlock('  .sidebar {');
ok('the drawer clears the notch', /top: calc\(52px \+ env\(safe-area-inset-top/.test(sidebar));
ok('the drawer clears the home indicator', /bottom: calc\(22px \+ env\(safe-area-inset-bottom/.test(sidebar));

// ── the keyboard ───────────────────────────────────────────────
ok('a visualViewport script tracks the keyboard', /window\.visualViewport/.test(html) && /setProperty\('--vvh'/.test(html));
ok('it ignores pinch zoom so the layout is not resized for a zoom', /vv\.scale > 1\.01/.test(html));
ok('it pins the page back when the keyboard scrolls it', /if \(window\.scrollY\) window\.scrollTo\(0, 0\)/.test(html));
ok('it listens to both resize and scroll', /vv\.addEventListener\('resize', update\)/.test(html) && /vv\.addEventListener\('scroll', update\)/.test(html));

// ── the assist sheet ───────────────────────────────────────────
const phone = mediaBlock('/* G14: on a phone the panel is a bottom sheet');
ok('the phone block exists below the drawer breakpoint', phone.length > 200);
ok('the panel stops being a drawer', /\.assist-side \{\s*position: absolute/.test(phone));
ok('it hugs the bottom of the transcript', /bottom: 0;/.test(phone));
ok('it can never be taller than the transcript area', /max-height: 100%/.test(phone));
ok('it spans the full width', /width: 100%/.test(phone));
ok('it reads as a sheet, not a pane', /border-radius: 14px 14px 0 0/.test(phone));
ok('it has a grab handle', /\.assist-side::before/.test(phone) && /border-radius: 2px/.test(phone));
ok('it slides up instead of appearing', /@keyframes assist-sheet-in/.test(phone) && /animation: assist-sheet-in/.test(phone));
const chatBodyRule = (() => {
  const at = html.lastIndexOf('\n.chat-body {');
  return at < 0 ? '' : html.slice(at, html.indexOf('}', at) + 1);
})();
ok('the transcript area is the positioning context', /position: relative/.test(chatBodyRule) && /\.chat-body \{ flex-direction: column; \}/.test(phone));
ok('the composer sits below the transcript, so the sheet cannot cover it', html.indexOf('\n.input-area {') > html.indexOf('\n.chat-body {') && /\.chat-view \{ flex: 1; display: flex; flex-direction: column/.test(html));
ok('a phone gets a shorter assist header and a compact direction box', /\.assist-side-head \{ height: 34px; \}/.test(phone) && /\.assist-dir \{ min-height: 38px; resize: none; \}/.test(phone));
ok('the drawer breakpoint still applies to tablets', /@media \(max-width: 900px\) \{\s*\.assist-side \{ position: fixed/.test(html));

// The dedicated phone shell owns its own safe areas and assist sheet.
ok('the mobile shell is sized to the visible viewport', /\.m-app \{[\s\S]*?--vvh, 100dvh/.test(html));
ok('the mobile shell pads the notch', /\.m-app \{[\s\S]*?padding-top: env\(safe-area-inset-top/.test(html));
ok('the tab bar pads the home indicator', /\.m-tabbar \{[\s\S]*?safe-area-inset-bottom/.test(html));
ok('the phone assist panel is still a sheet', /\.m-ui \.assist-side \{[\s\S]*?border-radius: 14px 14px 0 0/.test(html));

done();
