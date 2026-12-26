// Buddy and the user's characters: he can list, search and read the whole
// library without asking, and edits are proposals until applied.
import fs from 'node:fs';
import { makeRunner } from './harness.js';

const { eq, ok, done } = makeRunner();
const src = fs.readFileSync(new URL('../src/hmm-utils.jsx', import.meta.url), 'utf8');
const region = name => {
  const start = `/* ${name}-START */`, end = `/* ${name}-END */`;
  const a = src.indexOf(start), b = src.indexOf(end);
  if (a < 0 || b < 0) throw new Error(`region not found: ${name}`);
  return src.slice(a + start.length, b);
};
// The card helpers lean on the assist edit reader and the Buddy prompt.
const u = new Function(`${['ASSIST-EDITS', 'BUDDY-EXPORTS', 'BUDDY-CARDS'].map(region).join('\n')}
return { buddyMentions, buddyMentionQuery, buddyMentionSuggest, buddySearchCards, parseBuddyReads, buddyTurn, parseBuddyCardEdits, parseBuddyEdits, buddyApplyCardEdit, buddyUndoCardEdit, buddyMemoryTranscript };`)();

const mira = {
  id: 'c1', name: 'Mira Voss', description: 'SECRET-DESC', personality: 'SECRET-PERS', scenario: 'SECRET-SCEN',
  firstMessage: 'SECRET-FIRST', alternateGreetings: ['SECRET-ALT'], exampleDialogues: 'SECRET-EX',
  systemPrompt: 'SECRET-SYS', tags: ['SECRET-TAG'], avatar: 'data:image/png;base64,AVATARBYTES',
};
const fox = { id: 'c2', name: 'Fox', description: 'A thief. SECRET-FOX' };
const redFox = { id: 'c3', name: 'Red Fox', description: 'SECRET-REDFOX', tags: ['vampire'] };
const party = { id: 'g1', name: 'Party', isGroup: true };
const chars = [mira, fox, redFox, party];

// ── @mentions ────────────────────────────────────────────────────
eq('@ full name, any case', u.buddyMentions('what about @MIRA VOSS?', chars), ['c1']);
eq('@ first name, with possessive', u.buddyMentions("fix @mira's intro", chars), ['c1']);
eq('a plain name is not a mention', u.buddyMentions('mira voss and fox', chars), []);
eq('longest name wins', u.buddyMentions('@Red Fox is moody', chars), ['c3']);
eq('both when both are named', u.buddyMentions('@Red Fox vs @Fox', chars), ['c3', 'c2']);
eq('an email address is not a mention', u.buddyMentions('me@fox.com', chars), []);
eq('groups have no card', u.buddyMentions('@Party', chars), []);
eq('regex characters in a name', u.buddyMentions('talk to @K.O. (v2) now', [{ id: 'k', name: 'K.O. (v2)' }]), ['k']);

eq('the word being typed', u.buddyMentionQuery('hey @mi', 7), { start: 4, caret: 7, query: 'mi' });
eq('nothing without an @', u.buddyMentionQuery('hey mi', 6), null);
eq('not inside an email', u.buddyMentionQuery('me@fo', 5), null);
eq('suggests name starts first', u.buddyMentionSuggest(chars, 'fo').map(c => c.name), ['Fox', 'Red Fox']);
eq('a bare @ lists everyone', u.buddyMentionSuggest(chars, '').map(c => c.id), ['c2', 'c1', 'c3']);
eq('a finished mention stops suggesting', u.buddyMentionSuggest(chars, 'Fox '), []);

// ── Full access ──────────────────────────────────────────────────
const say = content => [{ role: 'user', content }];
const small = u.buddyTurn({ profile: {}, chat: {}, history: say('hi'), chars });
eq('a small library goes in whole, nothing asked', small.cards.map(c => c.id), ['c1', 'c2', 'c3']);
ok('every text field is there', ['DESC', 'PERS', 'SCEN', 'FIRST', 'ALT', 'EX', 'SYS', 'TAG'].every(k => small.system.includes(`SECRET-${k}`)));
ok('the avatar is not', !small.system.includes('AVATARBYTES'));
ok('no characters, no library section', !/CHARACTER LIBRARY/.test(u.buddyTurn({ profile: {}, chat: {}, history: say('hi'), chars: [party] }).system));

const big = [...chars, ...Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, name: `Extra ${i}`, description: 'x'.repeat(2000) }))];
const index = u.buddyTurn({ profile: {}, chat: {}, history: say('hi'), chars: big });
ok('a big library is indexed by name', ['Mira Voss', 'Red Fox', 'Extra 19'].every(n => index.system.includes(n)) && !index.system.includes('SECRET-DESC'));
eq('with no card loaded yet', index.cards, []);
const pointed = u.buddyTurn({ profile: {}, chat: {}, history: say('look at @mira'), chars: big });
eq('@ loads the card right away', [pointed.cards.map(c => c.id), pointed.keep, pointed.mentioned], [['c1'], ['c1'], ['c1']]);
ok('and says who is meant', /@mentioned: Mira Voss/.test(pointed.system) && pointed.system.includes('SECRET-DESC'));
eq('opened cards stay for follow-ups', u.buddyTurn({ profile: {}, chat: { openCards: ['c1'] }, history: say('and her past?'), chars: big }).cards.map(c => c.id), ['c1']);
eq('every card asked for at once is loaded', u.buddyTurn({ profile: {}, chat: {}, history: say('all'), chars: big, opened: big.map(c => c.id) }).cards.length, 23);
ok('search results reach the prompt', /SEARCH RESULTS for "thief"[\s\S]*Fox \| card c2/.test(u.buddyTurn({ profile: {}, chat: {}, history: say('who steals?'), chars: big, searches: ['thief'] }).system));

eq('search finds by card text', u.buddySearchCards(chars, 'vampire').map(h => h.id), ['c3']);
eq('search needs every word', u.buddySearchCards(chars, 'thief vampire'), []);
eq('read by id', u.parseBuddyReads('```read\n{"cards": ["c1"]}\n```', chars), { clean: '', ids: ['c1'], searches: [], asked: true });
eq('read by name, plus a search', u.parseBuddyReads('One sec.\n```read\n{"cards": ["mira voss"], "search": "thief"}\n```', chars), { clean: 'One sec.', ids: ['c1'], searches: ['thief'], asked: true });
eq('read all', u.parseBuddyReads('```read\n{"cards": "all"}\n```', chars).ids, ['c1', 'c2', 'c3']);
eq('bare JSON read request', u.parseBuddyReads('{"read": ["c2"]}', chars).ids, ['c2']);
ok('a card edit is not a read request', !u.parseBuddyReads('```card\n{"card":"c1","description":"x"}\n```', chars).asked);
ok('unrelated JSON is left alone', !u.parseBuddyReads('```json\n{"cards": ["ace"]}\n```', chars).asked);

// ── Proposed card changes ────────────────────────────────────────
const cards = [{ id: 'c1', name: 'Mira Voss' }];
const reply = 'Sharper now.\n```card\n{"card": "c1", "personality": "Dry.", "name": "Mira", "addGreetings": ["Yo."]}\n```\n```edit\n{"remember": ["Likes dry humour"]}\n```';
const parsed = u.parseBuddyCardEdits(reply, cards);
eq('card fields are read', parsed.cardEdits, [{ charId: 'c1', name: 'Mira Voss', fields: { personality: 'Dry.', name: 'Mira', addGreetings: ['Yo.'] } }]);
const own = u.parseBuddyEdits(parsed.clean);
eq('card fields never become Buddy edits', own.edits, { remember: ['Likes dry humour'] });
eq('prose survives', own.clean, 'Sharper now.');
ok('a card block inside an edit fence is still a card', u.parseBuddyCardEdits('```edit\n{"card":"c1","personality":"x"}\n```', cards).cardEdits.length === 1);
ok('bare JSON with a card key too', u.parseBuddyCardEdits('Here: {"card":"Mira Voss","scenario":"x"}', cards).cardEdits.length === 1);

const blind = u.parseBuddyCardEdits('```card\n{"card":"c2","description":"x"}\n```', cards, chars);
eq('a card he has not seen is not offered', [blind.cardEdits, blind.unseen, blind.clean], [[], ['c2'], '']);
eq('a card that does not exist is refused', u.parseBuddyCardEdits('```card\n{"card":"zz","description":"x"}\n```', cards, chars).refused, 1);
const cut = u.parseBuddyCardEdits('```card\n{"card":"c1","description":"half a sent"}', cards);
eq('a cut-off block is never offered', [cut.cardEdits, cut.unreadable], [[], true]);

const changed = u.buddyApplyCardEdit(mira, 'personality', 'Dry.');
eq('apply changes one field', [changed.char.personality, changed.char.description, mira.personality], ['Dry.', 'SECRET-DESC', 'SECRET-PERS']);
eq('undo restores it', u.buddyUndoCardEdit(changed.char, changed.undo).personality, 'SECRET-PERS');
eq('undo leaves a newer edit alone', u.buddyUndoCardEdit({ ...changed.char, personality: 'mine' }, changed.undo), null);
eq('adding greetings keeps the old ones', u.buddyApplyCardEdit(mira, 'addGreetings', ['Yo.']).char.alternateGreetings, ['SECRET-ALT', 'Yo.']);
eq('replacing greetings replaces', u.buddyApplyCardEdit(mira, 'alternateGreetings', ['Yo.']).char.alternateGreetings, ['Yo.']);
eq('no-op edits are reported as such', u.buddyApplyCardEdit(mira, 'personality', 'SECRET-PERS'), null);
eq('unknown fields are ignored', u.buddyApplyCardEdit(mira, 'avatar', 'x'), null);

// ── Memory ───────────────────────────────────────────────────────
const talk = [{ role: 'user', content: 'I write at night' }, { role: 'assistant', content: 'SECRET-DESC is great' }];
eq('card chats feed memory the user lines only', u.buddyMemoryTranscript(talk, 'Buddy', true), 'User: I write at night');
ok('other chats are unchanged', u.buddyMemoryTranscript(talk, 'Buddy', false).includes('Buddy: SECRET-DESC'));

done();
