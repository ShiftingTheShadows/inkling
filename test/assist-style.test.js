// G8: a character can carry its own voice, and the assist panel remembers what
// it was last told in each chat.
import fs from 'node:fs';
import { loadSlice, makeRunner } from './harness.js';

const { eq, ok, done } = makeRunner();

const U = (() => {
  try { return loadSlice('/* ASSIST-STYLE-START */', '/* ASSIST-STYLE-END */'); }
  catch (e) { ok('the style helpers are present', false, e.message); return {}; }
})();

const { assistStyleFor, assistPrefsNormalize, assistPrefsPatch } = U;

// ── which style wins ───────────────────────────────────────────
{
  const card = { assistStyle: '  Terse and dry.  ' };
  const settings = { assistStyleGuidelines: 'Global: short paragraphs.' };

  const own = assistStyleFor(card, settings);
  eq('the card outranks the shared guidelines', own.style, 'Terse and dry.');
  eq('the card is named as the source', own.source, 'character');

  const shared = assistStyleFor({}, settings);
  eq('no card style falls back to Settings', shared.style, 'Global: short paragraphs.');
  eq('the fallback is named as global', shared.source, 'global');

  const blank = assistStyleFor({ assistStyle: '   ' }, { assistStyleGuidelines: '\n\t ' });
  eq('whitespace is not a style', blank.style, '');
  eq('nothing set means no source', blank.source, '');

  eq('missing arguments do not throw', assistStyleFor().style, '');
  eq('missing settings do not throw', assistStyleFor({ assistStyle: 'x' }).style, 'x');
  eq('a null card is tolerated', assistStyleFor(null, settings).source, 'global');
  eq('a numeric style is not used as prose', assistStyleFor({ assistStyle: 7 }, {}).style, '7');
}

// ── remembered panel options ───────────────────────────────────
{
  const d = assistPrefsNormalize();
  eq('a missing record restores MED', d.length, 'medium');
  eq('a missing record restores an empty direction', d.direction, '');
  eq('a missing record restores no tone', d.tone, '');

  const kept = assistPrefsNormalize({ length: 'long', direction: 'slower', tone: 'noir' });
  eq('a valid length is kept', kept.length, 'long');
  eq('the direction is kept', kept.direction, 'slower');
  eq('the tone is kept', kept.tone, 'noir');

  eq('an unknown length falls back to MED', assistPrefsNormalize({ length: 'epic' }).length, 'medium');
  eq('a non-string length falls back to MED', assistPrefsNormalize({ length: 3 }).length, 'medium');
  eq('a non-string direction is dropped', assistPrefsNormalize({ direction: { a: 1 } }).direction, '');
  eq('a long direction is capped', assistPrefsNormalize({ direction: 'x'.repeat(500) }).direction.length, 400);
  eq('a long tone is capped', assistPrefsNormalize({ tone: 'y'.repeat(80) }).tone.length, 40);
  eq('a hand-edited string is tolerated', assistPrefsNormalize('nope').length, 'medium');
  eq('the input is not mutated', assistPrefsNormalize({ length: 'short', extra: 1 }).extra, undefined);

  const patched = assistPrefsPatch({ length: 'long', direction: 'keep me' }, { direction: 'new direction' });
  eq('a patch keeps the untouched length', patched.length, 'long');
  eq('a patch replaces the direction', patched.direction, 'new direction');
  eq('a patch normalises the result', assistPrefsPatch({ length: 'long' }, { length: 'nonsense' }).length, 'medium');
  eq('an empty patch is just a normalise', assistPrefsPatch({ length: 'short' }).length, 'short');
  eq('a missing base is tolerated', assistPrefsPatch(null, { length: 'short' }).length, 'short');
}

// ── wiring ─────────────────────────────────────────────────────
{
  const utils = fs.readFileSync(new URL('../src/hmm-utils.jsx', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../src/hmm-app.jsx', import.meta.url), 'utf8');
  const chat = fs.readFileSync(new URL('../src/hmm-chat.jsx', import.meta.url), 'utf8');
  const modals = fs.readFileSync(new URL('../src/hmm-modals.jsx', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  ok('replies read the card style', /assistStyleFor\(char, settings\)\.style && `\[STYLE GUIDELINES/.test(utils));
  ok('the helpers are exported', /assistStyleFor, assistPrefsNormalize, assistPrefsPatch,/.test(utils));
  ok('every assist run resolves the style', /const assistStyle = assistStyleFor\(char, settings\)\.style/.test(chat) && /Style guidelines to follow: \$\{assistStyle\}/.test(chat));
  ok('in-place rewrite resolves it too', /assistStyleFor\(char, settings\)\.style \? `Style guidelines:/.test(chat));
  ok('the panel loads the chat\'s options', /S\.assistPrefs\(char\.id\)/.test(chat) && /setAssistLen\(prefs\.length\)/.test(chat) && /setAssistDir\(prefs\.direction\)/.test(chat));
  ok('and writes them back as they change', /S\.saveAssistPrefs\(char\.id, assistPrefsPatch/.test(chat));
  ok('the load pass does not overwrite with defaults', /if \(assistPrefsLoaded\.current !== char\.id\) \{ assistPrefsLoaded\.current = char\.id; return; \}/.test(chat));
  ok('the panel shows when the card owns the voice', /assistStyleFor\(char, settings\)\.source === 'character' &&/.test(chat));
  ok('the editor has the field', /ASSIST STYLE \/ VOICE/.test(modals) && /set\('assistStyle'/.test(modals));
  ok('the settings hint points at the override', /its own <strong>Assist Style \/ Voice<\/strong>/.test(modals));
  ok('prefs live in their own device-local key', /hmm_assist_prefs_\$\{id\}/.test(utils));
  ok('deleting a character deletes its prefs', /__idbDel\(`hmm_assist_prefs_\$\{id\}`\)/.test(utils));
  ok('writing prefs does not schedule a sync push', /!k\.startsWith\('hmm_assist_prefs_'\)/.test(utils));
  ok('saving the defaults clears the record', /if \(clean\.length !== 'medium' \|\| clean\.direction \|\| clean\.tone\)/.test(utils));
  ok('the badge is styled', /\.assist-style-src \{/.test(css));
  ok('the app keeps chat state out of this', !/assistStyle/.test(app));
}

done();
