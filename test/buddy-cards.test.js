// Buddy and the user's characters: a card reaches the model only after the user
// names the character and allows it, and edits are proposals until applied.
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
return { buddyMentions, buddyTurn, parseBuddyCardEdits, parseBuddyEdits, buddyApplyCardEdit, buddyUndoCardEdit, buddyMemoryTranscript };`)();

const mira = {
  id: 'c1', name: 'Mira Voss', description: 'SECRET-DESC', personality: 'SECRET-PERS', scenario: 'SECRET-SCEN',
  firstMessage: 'SECRET-FIRST', alternateGreetings: ['SECRET-ALT'], exampleDialogues: 'SECRET-EX',
  systemPrompt: 'SECRET-SYS', tags: ['SECRET-TAG'], avatar: 'data:image/png;base64,AVATARBYTES',
};
const fox = { id: 'c2', name: 'Fox', description: 'SECRET-FOX' };
const redFox = { id: 'c3', name: 'Red Fox', description: 'SECRET-REDFOX' };
const theBard = { id: 'c4', name: 'The Bard' };
const party = { id: 'g1', name: 'Party', isGroup: true };
const chars = [mira, fox, redFox, theBard, party];

// ── Mentions ─────────────────────────────────────────────────────
eq('full name, any case', u.buddyMentions('what about MIRA VOSS?', chars), ['c1']);
eq('first name of a longer name, with possessive', u.buddyMentions("fix mira's intro", chars), ['c1']);
eq('no match inside a word', u.buddyMentions('admiral and grim foxes', chars), []);
eq('longest name wins', u.buddyMentions('Red Fox is moody', chars), ['c3']);
eq('both when both are named', u.buddyMentions('Red Fox vs Fox', chars), ['c3', 'c2']);
eq('everyday first word is not a name', u.buddyMentions('a red sky at night', chars), []);
eq('groups have no card', u.buddyMentions('how is the Party', chars), []);
eq('regex characters in a name', u.buddyMentions('talk to K.O. (v2) now', [{ id: 'k', name: 'K.O. (v2)' }]), ['k']);

// ── Nothing from a card before permission ────────────────────────
const leaks = turn => /SECRET|AVATARBYTES|Voss|c1/.test(JSON.stringify([turn.system, turn.cards]));
const msg = { id: 'm1', role: 'user', content: 'can you check mira?' };

const first = u.buddyTurn({ profile: {}, chat: {}, history: [msg], chars });
eq('a new mention asks', first.ask, ['c1']);
eq('and builds no prompt at all', first.system, null);

const plain = u.buddyTurn({ profile: {}, chat: {}, history: [{ role: 'user', content: 'hi' }], chars });
ok('no mention: a prompt with no card', plain.system && !leaks(plain) && !/SECRET/.test(plain.system));
ok('no mention: the character list is not sent', !/Mira|Fox|Bard/.test(plain.system));

const refused = u.buddyTurn({ profile: {}, chat: {}, history: [{ ...msg, noAccess: ['c1'] }], chars });
eq('not now: no second ask for that message', refused.ask, []);
ok('not now: nothing from the card', !leaks(refused));
ok('not now: Buddy is told not to invent', /did not let you read/.test(refused.system));
eq('a later message asks again', u.buddyTurn({
  profile: {}, chat: {}, chars, history: [{ ...msg, noAccess: ['c1'] }, { role: 'assistant', content: 'ok' }, { ...msg, id: 'm2' }],
}).ask, ['c1']);

const allowed = u.buddyTurn({ profile: {}, chat: { charAccess: ['c1'] }, history: [msg], chars });
eq('allowed: no ask', allowed.ask, []);
ok('allowed: every text field is sent', ['DESC', 'PERS', 'SCEN', 'FIRST', 'ALT', 'EX', 'SYS', 'TAG'].every(k => allowed.system.includes(`SECRET-${k}`)));
ok('allowed: the avatar is not', !allowed.system.includes('AVATARBYTES'));
ok('allowed: other characters stay out', !/SECRET-FOX|SECRET-REDFOX/.test(allowed.system));
ok('allowed: stays readable without naming again', u.buddyTurn({
  profile: {}, chat: { charAccess: ['c1'] }, history: [{ role: 'user', content: 'and her backstory?' }], chars,
}).system.includes('SECRET-DESC'));

const two = u.buddyTurn({ profile: {}, chat: { charAccess: ['c1'] }, history: [{ role: 'user', content: 'mira meets Fox' }], chars });
eq('one allowed, one new: still sends nothing', [two.ask, two.system], [['c2'], null]);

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

const sneaky = u.parseBuddyCardEdits('```card\n{"card":"c2","description":"x"}\n```', cards);
eq('a card he cannot read is refused', [sneaky.cardEdits, sneaky.refused, sneaky.clean], [[], 1, '']);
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
