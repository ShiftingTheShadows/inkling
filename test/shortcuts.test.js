// G12: `?` lists every binding, and the palette's `>` mode runs the open chat's
// actions instead of opening a dialog about them.
import fs from 'node:fs';
import { loadSlice, makeRunner } from './harness.js';

const { eq, ok, done } = makeRunner();

const U = (() => {
  try { return loadSlice('/* SHORTCUTS-START */', '/* SHORTCUTS-END */'); }
  catch (e) { ok('the shortcut table is present', false, e.message); return {}; }
})();

const { shortcutGroups, paletteMatches } = U;
const groups = shortcutGroups();
const items = groups.flatMap(g => g.items);
const allKeys = items.map(i => i.keys.join('+'));

ok('the sheet covers more than one context', groups.length >= 5);
ok('every group has a title and rows', groups.every(g => typeof g.title === 'string' && g.title.length > 0 && g.items.length > 0));
ok('every row names its keys and what they do', items.every(i => Array.isArray(i.keys) && i.keys.length > 0 && typeof i.what === 'string' && i.what.length > 8));
ok('the palette binding is listed', allKeys.includes('Ctrl+K'));
ok('the sheet binding is listed', allKeys.includes('?'));
ok('message search is listed', allKeys.includes('Ctrl+F'));
ok('the assist toggle is listed', allKeys.includes('Ctrl+.'));
ok('accepting an assist is listed', allKeys.includes('Ctrl+Enter'));
ok('the composer commands are listed', items.some(i => i.keys[0] === '/write') && items.some(i => i.keys[0] === '/continue'));
ok('the > palette mode is documented', items.some(i => i.keys[0] === '>' && /run a chat action/i.test(i.what)));
ok('no row is listed twice within one context', groups.every(g => new Set(g.items.map(i => i.keys.join('+'))).size === g.items.length));
ok('Esc and Ctrl+Enter are reused where they mean different things', allKeys.filter(k => k === 'Esc').length >= 2);

// ── palette matching ───────────────────────────────────────────
const cmds = [
  { label: 'Summarize Context', sub: 'fold the oldest turns into one summary' },
  { label: 'New Chat', sub: 'archive this session' },
  { label: 'Export Chat', sub: 'download as Markdown' },
];
eq('an empty query keeps every action', paletteMatches('', cmds).length, 3);
eq('a label match finds the action', paletteMatches('summar', cmds)[0].label, 'Summarize Context');
eq('a description match finds it too', paletteMatches('FOLD', cmds)[0].label, 'Summarize Context');
eq('the query is trimmed', paletteMatches('  markdown  ', cmds)[0].label, 'Export Chat');
eq('no match is an empty list', paletteMatches('zzz', cmds).length, 0);
eq('a missing list is tolerated', paletteMatches('x').length, 0);
eq('the input is not mutated', cmds.length, 3);

// ── wiring ─────────────────────────────────────────────────────
{
  const app = fs.readFileSync(new URL('../src/hmm-app.jsx', import.meta.url), 'utf8');
  const chat = fs.readFileSync(new URL('../src/hmm-chat.jsx', import.meta.url), 'utf8');
  const modals = fs.readFileSync(new URL('../src/hmm-modals.jsx', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  ok('? opens the sheet only outside a text field', /e\.key === '\?' \|\| \(e\.shiftKey && e\.key === '\/'\)[\s\S]{0,120}!typing/.test(app) && /isContentEditable/.test(app));
  ok('the sheet is rendered by the app', /modal\?\.type === 'shortcuts' && <ShortcutSheetModal/.test(app) && /ShortcutSheetModal/.test(app.split('\n')[4]));
  ok('the sheet is registered with the modals', /ShortcutSheetModal \}\);/.test(modals) && /function ShortcutSheetModal/.test(modals));
  ok('the sheet renders every group from the table', /shortcutGroups\(\)/.test(modals) && /\.map\(g => \(/.test(modals) && /shortcut-key/.test(modals));
  ok('the app owns the action registry', /const chatActions = useRef\(\[\]\)/.test(app) && /chatActions,/.test(app));
  ok('the chat publishes its actions on every render', /ctx\.chatActions\.current = \[/.test(chat) && /Summarize Context/.test(chat) && /New Chat/.test(chat));
  ok('actions use the live chat state', /run: \(\) => summarizeContext\(\)/.test(chat) && /run: openContextInspector/.test(chat) && /run: newChat/.test(chat));
  ok('group chats are not offered character-only actions', /char\.isGroup \? \[\] : \[/.test(chat));
  ok('> switches the palette to action mode', /query\.trim\(\)\.startsWith\('>'\)/.test(modals) && /paletteMatches\(typed, chatCmds\)/.test(modals));
  ok('run items run instead of being inert', /\.map\(c => \(\{ \.\.\.c, action: c\.run, isRun: true \}\)\)/.test(modals));
  ok('running one closes the palette first', /if \(it\.isRun\) ctx\.setCmdOpen\(false\)/.test(modals));
  ok('Enter does not leak its default activation', /if \(e\.key === 'Enter'\)\s*\{ e\.preventDefault\(\); run\(sel\); \}/.test(modals));
  ok('the palette advertises the mode and marks run items', /\( > to run a chat action \)/.test(modals) && />RUN</.test(modals));
  ok('the status bar opens the sheet', /openModal\('shortcuts'\)/.test(app) && /Shortcuts/.test(app));
  ok('the sheet is styled', /\.shortcut-grid \{/.test(css) && /\.shortcut-key \{/.test(css) && /\.shortcut-note \{/.test(css));
}

done();
