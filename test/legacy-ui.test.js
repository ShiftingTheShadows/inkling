// Legacy is a setting, not a graveyard. The original interface has to stay
// exactly what it was, and the modern layer is only allowed to reach it through
// `body.ui-modern`. These assertions pin the three places that decide which
// interface is on, so a later CSS addition cannot quietly leak into legacy.
import fs from 'node:fs';
import { makeRunner } from './harness.js';

const { ok, eq, done } = makeRunner();
const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const html = read('index.html');
const chat = read('src/hmm-chat.jsx');
const app = read('src/hmm-app.jsx');
const utils = read('src/hmm-utils.jsx');

// 1. The class is only added when the setting and the theme both allow it.
ok('the modern class is gated on uiStyle', /uiStyle \|\| 'modern'\) !== 'legacy'/.test(app));
ok('win98 always falls back to legacy', /theme !== 'win98'/.test(app));

// 2. Chat beats and their styling only exist under the modern class.
ok('the chat renderer is chosen per message', /settings\?\.uiStyle !== 'legacy'/.test(chat));
ok('the beat renderer is never the fallback', /renderMarkdown\(text\)/.test(chat));
const beatRules = html.split('\n').filter(l => /^\s*[^@/].*\.(md-beat|md-say|composer-beats)\b/.test(l) && l.includes('{'));
eq('every beat rule is scoped to body.ui-modern', beatRules.filter(l => !l.trim().startsWith('body.ui-modern')), []);

// 3. The setting itself survives, and both interfaces stay reachable.
ok('uiStyle defaults to modern', /uiStyle: 'modern'/.test(utils));
ok('the legacy escape hatch is exposed in Settings', /LEGACY/.test(read('src/hmm-modals.jsx')));
ok('beats can be turned off independently', /chatSegments !== false/.test(chat));

// 4. Reduced motion is honoured, not just the animation classes.
ok('prefers-reduced-motion disables the entrance', /prefers-reduced-motion: reduce/.test(html));
ok('long histories do not animate every card', /nth-last-child\(n\+6\)/.test(html));
ok('modern chat cards shrink to their text', /body\.ui-modern \.msg-body \{[\s\S]*?width: fit-content/.test(html));
ok('chat box scale is a saved appearance setting', /chatBoxScale: 1/.test(utils) && /CHAT BOX SCALE/.test(read('src/hmm-modals.jsx')));

// 5. Group members carry their own rail colour, so legacy keeps the accent.
ok('the voice colour is derived from the speaker', /'--voice': charFg\(char\.name\)/.test(chat));
ok('the rail falls back to the accent', /var\(--voice, var\(--accent\)\)/.test(html));

done();
