// G13: the Settings filter finds a field by what people actually read — labels,
// hints, option text and placeholders — and says so when nothing matches.
import fs from 'node:fs';
import { makeRunner } from './harness.js';

const { ok, eq, done } = makeRunner();

const modals = fs.readFileSync(new URL('../src/hmm-modals.jsx', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

// Pull the filter effect out so its logic can be checked without a browser.
const start = modals.indexOf('  // G13: the filter reads the same text');
const end = modals.indexOf('  }, [tab, settingsQuery]);', start);
const effect = start >= 0 && end > start ? modals.slice(start, end + 30) : '';
ok('the filter effect is present', effect.length > 400);

ok('the filter reads placeholders, not just text', /querySelectorAll\('input, textarea, select'\)/.test(effect) && /getAttribute\('placeholder'\)/.test(effect));
ok('aria-labels are searchable too', /getAttribute\('aria-label'\)/.test(effect));
ok('a section shows for its title or any row', /items\.some\(x => x !== title && hit\(x\)\) \|\| hit\(title\)/.test(effect));
ok('rows inherit their section title as a keyword', /hit\(el\) \|\| hit\(title\)/.test(effect));
ok('matches are counted per section', /sections \+= 1/.test(effect) && /setSettingsMatches\(q \? sections : null\)/.test(effect));
ok('the first match is brought into view', /scrollIntoView\(\{ block: 'nearest' \}\)/.test(effect));
ok('clearing the query restores the current tab', /: id === tab;/.test(effect) && /if \(!q\) root\.scrollTo\?\.\(\{ top: 0 \}\)/.test(effect));

ok('the search box reports its result count', /className="settings-search-count"/.test(modals) && /No settings match/.test(modals));
ok('the count is announced politely', /aria-live="polite"/.test(modals));
ok('one match is not called "1 sections"', /section\$\{settingsMatches === 1 \? '' : 's'\}/.test(modals));
ok('Escape clears the query instead of closing Settings', /e\.key === 'Escape' && settingsQuery\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); setSettingsQuery\(''\); \}/.test(modals));
ok('switching tabs clears the filter', /const switchTab = id => \{\s*setTab\(id\);\s*setSettingsQuery\(''\);/.test(modals));
ok('not searching means no count at all', /useState\(null\); \/\/ null = not searching/.test(modals) && /settingsMatches !== null && \(/.test(modals));
ok('the count is styled', /\.settings-search-count \{/.test(css));

// The tabs themselves must still map every section, or a search result would
// vanish the moment the query is cleared.
const TAB_OF_BLOCK = modals.slice(modals.indexOf('const TAB_OF = {'), modals.indexOf('};', modals.indexOf('const TAB_OF = {')));
const sectionTitles = [...effect.matchAll(/settings-section-title/g)];
ok('the filter groups by section title', sectionTitles.length >= 1);
const titles = ['API CONFIGURATION', 'WEB SEARCH', 'BEHAVIOR OVERRIDE', 'AI ASSIST', 'INTERFACE', 'THEME', 'IMAGE HOST', 'PERSONAS', 'ABOUT', 'STORAGE', 'DANGER ZONE'];
eq('every section belongs to a tab', titles.every(t => TAB_OF_BLOCK.includes(`'${t}'`)), true);

done();
