// The phone UI is a separate shell, not the desktop layout squeezed down.
import fs from 'node:fs';
import { makeRunner } from './harness.js';

const { ok, done } = makeRunner();
const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const html = read('index.html');
const app = read('src/hmm-app.jsx');
const mobile = read('src/hmm-mobile.jsx');
const chat = read('src/hmm-chat.jsx');
const buddy = read('src/hmm-buddy.jsx');
const build = read('build.mjs');

ok('dev loads the mobile shell before the app', /src\/hmm-mobile\.jsx/.test(html) && html.indexOf('hmm-mobile.jsx') < html.indexOf('hmm-app.jsx'));
ok('production builds the mobile shell', /hmm-mobile\.jsx/.test(build));
ok('phones mount MobileApp instead of the desktop chrome', /if \(isMobile\)/.test(app) && /<MobileApp/.test(app) && /className="app"/.test(app));
ok('desktop still has the topbar, sidebar and status bar', /className="topbar"/.test(app) && /<Sidebar \/>/.test(app) && /className="statusbar"/.test(app));
ok('the shell has a bottom tab bar', /function MobileTabBar/.test(mobile) && /m-tabbar/.test(mobile));
ok('tabs cover chats, folders, buddy and more', /\['chats'/.test(mobile) && /\['folders'/.test(mobile) && /\['buddy'/.test(mobile) && /\['more'/.test(mobile));
ok('more is grouped and still reaches settings, lorebook, sync, import, models, MCP and changelog',
  /'You'/.test(mobile) && /'Library'/.test(mobile) && /'Connections'/.test(mobile) && /'Help'/.test(mobile) &&
  /openModal\('settings'\)/.test(mobile) && /openModal\('lorebook'\)/.test(mobile) && /openModal\('sync'\)/.test(mobile)
  && /openModal\('import'\)/.test(mobile) && /openModal\('local-models'\)/.test(mobile) && /openModal\('mcp-setup'\)/.test(mobile)
  && /openModal\('changelog'\)/.test(mobile));
ok('a conversation is a stack with a back control', /onMobileBack/.test(chat) && /Back to chats/.test(chat));
ok('message actions open from a sheet, not hover', /Message actions/.test(chat) && /window\.MobileSheet/.test(chat));
ok('buddy uses a list-then-chat stack on phones', /m-buddy-list/.test(buddy) && /m-buddy-chat/.test(buddy));
ok('the mobile shell owns safe areas', /\.m-app \{[\s\S]*?padding-top: env\(safe-area-inset-top/.test(html) && /\.m-tabbar \{[\s\S]*?safe-area-inset-bottom/.test(html));
ok('theming still flows through CSS variables', /\.m-app \{[\s\S]*?background: var\(--bg\)/.test(html) && /\.m-tab\.active \{ color: var\(--accent\); \}/.test(html));
ok('modals become full-screen pages on the mobile shell', /\.m-ui \.modal, \.m-ui \.modal-lg \{/.test(html));
ok('phone sheets and stacks animate in', /@keyframes m-sheet-in/.test(html) && /m-enter-fwd .m-chat-page/.test(html) && /m-enter-back .m-page/.test(html));
ok('sheets, modals and the palette animate out', /@keyframes m-sheet-out/.test(html) && /@keyframes modal-out/.test(html) && /@keyframes palette-out/.test(html));
ok('desktop views and the command palette ease in', /@keyframes view-in/.test(html) && /@keyframes palette-in/.test(html));
ok('reduce-motion still collapses the new motion', /prefers-reduced-motion: reduce/.test(html) && /body\.reduce-motion/.test(html));

done();
