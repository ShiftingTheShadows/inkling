// End-to-end: real MCP server over stdio, talking to a fake sync backend.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startFakeSync } from './fake-server.js';
import { deriveSyncKey, encryptSyncPayload, decryptSyncPayload } from '../crypto.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOKEN = 'test-token-1234';

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log(`ok   ${name}`); }
  else { fail++; console.log(`FAIL ${name}${extra ? '\n     ' + JSON.stringify(extra) : ''}`); }
};

const sync = await startFakeSync();

const seed = data => fetch(`${sync.url}/__test/seed`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ token: TOKEN, data }),
});
const dump = () => fetch(`${sync.url}/__test/dump?token=${TOKEN}`).then(r => r.json());

await seed({
  version: 2,
  characters: [
    { id: 'c1', name: 'Vera', description: 'A tired detective', firstMessage: 'You again.', tags: ['noir'], avatar: 'data:image/png;base64,' + 'A'.repeat(4000),
      expressions: { Neutral: 'data:image/png;base64,' + 'B'.repeat(4000), Grin: 'data:image/png;base64,' + 'C'.repeat(4000) },
      createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
    { id: 'c2', name: 'Verity', description: 'An archivist', firstMessage: 'Mind the dust.', tags: ['calm'], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
  ],
  chats: { c1: [{ id: 'm1', role: 'assistant', content: 'You again.' }], c2: [] },
  histories: { c1: [], c2: [] },
  personas: [{ id: 'p1', name: 'You' }],
  scripts: [],
  settings: {},
});

const client = new Client({ name: 'test', version: '0' }, { capabilities: {} });
await client.connect(new StdioClientTransport({
  command: process.execPath,
  args: [path.join(HERE, '..', 'index.js')],
  env: { ...process.env, INKLING_SYNC_URL: sync.url, INKLING_SYNC_TOKEN: TOKEN },
}));

const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const text = r.content?.[0]?.text ?? '';
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { isError: !!r.isError, text, json };
};

// ── tools are advertised ──────────────────────────────────
const { tools } = await client.listTools();
check('exposes 31 tools', tools.length === 31, tools.map(t => t.name));
check('advertises message search', tools.some(t => t.name === 'inkling_search_messages'));

// ── character export (E32) ────────────────────────────────
const card = await call('inkling_export_character', { character: 'Vera' });
check('export returns a v2 character card',
  card.json?.spec === 'chara_card_v2' && card.json?.data?.name === 'Vera' && card.json?.data?.first_mes === 'You again.', card.json);
check('export omits the avatar', !JSON.stringify(card.json).includes('data:image'));
check('create requires name + first_message',
  JSON.stringify(tools.find(t => t.name === 'inkling_create_character').inputSchema.required) === '["name","first_message"]');

// ── status ────────────────────────────────────────────────
const status = await call('inkling_status');
check('status reports counts', status.json?.characters === 2 && status.json?.totalMessages === 1, status.json);

// ── listing ───────────────────────────────────────────────
const list = await call('inkling_list_characters');
check('lists all characters', list.json?.count === 2);
check('listing omits avatar blobs', !list.text.includes('AAAA'));
check('listing reports message counts', list.json.characters.find(c => c.id === 'c1').messages === 1);

const search = await call('inkling_list_characters', { search: 'noir' });
check('search filters by tag', search.json?.count === 1 && search.json.characters[0].name === 'Vera');

// ── get ───────────────────────────────────────────────────
const got = await call('inkling_get_character', { character: 'c1' });
check('get returns full record', got.json?.description === 'A tired detective');
check('get omits avatar by default', /data URI omitted/.test(got.json?.avatar || ''), got.json?.avatar?.slice(0, 60));
const gotAv = await call('inkling_get_character', { character: 'c1', include_avatar: true });
check('include_avatar returns the real value', (gotAv.json?.avatar || '').startsWith('data:image/png'));

// Expressions are a sprite map, same base64-blowup risk as avatar, and were
// added later without the same guard — must never leak raw data: URIs,
// with or without include_avatar (that flag only covers avatar).
check('get never leaks expression data: URIs',
  !JSON.stringify(got.json?.expressions).includes('data:') && !JSON.stringify(gotAv.json?.expressions).includes('data:'),
  { got: got.json?.expressions, gotAv: gotAv.json?.expressions });
check('get summarizes expressions as count + names',
  got.json?.expressions?.count === 2 && JSON.stringify(got.json.expressions.names.sort()) === JSON.stringify(['Grin', 'Neutral']),
  got.json?.expressions);

// ── fields selection on get_character (E33) ───────────────
const some = await call('inkling_get_character', { character: 'c1', fields: ['description', 'first_message'] });
check('fields keeps identity plus the asked-for values',
  some.json?.id === 'c1' && some.json?.name === 'Vera' && some.json?.description === 'A tired detective'
  && some.json?.firstMessage === 'You again.', some.json);
check('fields drops everything not asked for', !('personality' in some.json) && !('expressions' in some.json), Object.keys(some.json || {}));
const someAlias = await call('inkling_get_character', { character: 'c1', fields: ['description'] });
check('fields is much smaller than the full record', someAlias.text.length < got.text.length / 2,
  { partial: someAlias.text.length, full: got.text.length });
const badField = await call('inkling_get_character', { character: 'c1', fields: ['nope'] });
check('unknown field is an error that lists valid ones',
  badField.isError && /Unknown character field/.test(badField.text) && /description/.test(badField.text), badField.text);

// ── name resolution ───────────────────────────────────────
const exact = await call('inkling_get_character', { character: 'Vera' });
check('resolves exact name over partial match', exact.json?.id === 'c1');
const ambiguous = await call('inkling_get_character', { character: 'Ver' });
check('ambiguous partial name errors', ambiguous.isError && /ambiguous/i.test(ambiguous.text), ambiguous.text);
const missing = await call('inkling_get_character', { character: 'Nobody' });
check('unknown name errors', missing.isError && /No character matches/.test(missing.text));

// ── create ────────────────────────────────────────────────
const created = await call('inkling_create_character', {
  name: 'Mox', first_message: 'Well well.', description: 'A fixer',
  personality: 'Sly', tags: ['crime', 'ally'], alternate_greetings: ['Back so soon?'],
});
check('creates a character', created.json?.created?.name === 'Mox', created.text);
let blob = await dump();
const mox = blob.data.characters.find(c => c.name === 'Mox');
check('new character persisted', !!mox);
check('new character has generated id', !!mox?.id && mox.id.length > 5);
check('new character has empty chat seeded', Array.isArray(blob.data.chats[mox.id]));
check('tags stored as array', Array.isArray(mox.tags) && mox.tags.length === 2);
check('alternateGreetings mapped from snake_case', mox.alternateGreetings?.[0] === 'Back so soon?');
check('unknown fields are dropped', mox.bogus === undefined);

const dupe = await call('inkling_create_character', { name: 'Mox', first_message: 'x' });
check('duplicate name refused', dupe.isError && /already exists/.test(dupe.text));

const noGreeting = await call('inkling_create_character', { name: 'Ghost', first_message: '  ' });
check('blank first_message refused', noGreeting.isError && /firstMessage is required/.test(noGreeting.text));

// ── update ────────────────────────────────────────────────
const upd = await call('inkling_update_character', { character: 'Mox', personality: 'Sly, impatient', tags: ['crime'] });
check('update succeeds', !upd.isError, upd.text);
blob = await dump();
const mox2 = blob.data.characters.find(c => c.name === 'Mox');
check('updated field changed', mox2.personality === 'Sly, impatient');
check('untouched field preserved', mox2.description === 'A fixer');
check('updatedAt bumped', mox2.updatedAt !== mox2.createdAt);

const noop = await call('inkling_update_character', { character: 'Mox' });
check('update with no fields errors', noop.isError && /No fields/.test(noop.text));

const collide = await call('inkling_update_character', { character: 'Mox', name: 'Vera' });
check('rename onto existing name refused', collide.isError && /already named/.test(collide.text));

// ── concurrency ───────────────────────────────────────────
await fetch(`${sync.url}/__test/race-once`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ token: TOKEN, mutation: 'add-character' }),
});
const raced = await call('inkling_create_character', { name: 'Late', first_message: 'hi' });
check('write survives a concurrent change', !raced.isError, raced.text);
blob = await dump();
check('concurrent external write NOT clobbered', !!blob.data.characters.find(c => c.id === 'raced'),
  blob.data.characters.map(c => c.name));
check('our write also landed', !!blob.data.characters.find(c => c.name === 'Late'));

// ── revision sentinel ─────────────────────────────────────
// A stored row must never sit at revision 0: that value means "no backup
// exists yet", so a row at 0 would make every compare-and-swap write against
// it conflict forever. Regression test for exactly that.
{
  const row = await dump();
  check('stored revision is never 0', row.revision >= 1, { revision: row.revision });

  const res = await fetch(`${sync.url}/api/sync`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: TOKEN, data: row.data, expectedRevision: 0 }),
  });
  check('expectedRevision 0 conflicts when a row exists', res.status === 409, { status: res.status });

  const fresh = await fetch(`${sync.url}/api/sync`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'brand-new-token-abc', data: { characters: [] }, expectedRevision: 0 }),
  });
  const freshBody = await fresh.json();
  check('expectedRevision 0 succeeds when no row exists', fresh.status === 200 && freshBody.revision === 1,
    { status: fresh.status, revision: freshBody.revision });
}

// ── textbox style ─────────────────────────────────────────
const tbx = await call('inkling_update_character', { character: 'Mox', textbox_style: 'deltarune' });
check('textbox_style round-trips', !tbx.isError, tbx.text);
blob = await dump();
check('textboxStyle persisted',
  blob.data.characters.find(c => c.name === 'Mox').textboxStyle === 'deltarune');

const blip = await call('inkling_update_character', { character: 'Mox', blip_sound: false, blip_volume: 0.4 });
check('blip volume/toggle round-trip', !blip.isError, blip.text);
blob = await dump();
const moxBlip = blob.data.characters.find(c => c.name === 'Mox');
check('blipSound persisted', moxBlip.blipSound === false, moxBlip.blipSound);
check('blipVolume persisted', moxBlip.blipVolume === 0.4, moxBlip.blipVolume);

const clearBlip = await call('inkling_update_character', { character: 'Mox', blip_sound: null, blip_volume: null });
blob = await dump();
check('null clears the blip override back to Settings',
  !clearBlip.isError && blob.data.characters.find(c => c.name === 'Mox').blipSound === null, clearBlip.text);

// ── delete ────────────────────────────────────────────────
const unconfirmed = await call('inkling_delete_character', { character: 'Late', confirm: false });
check('delete without confirm refused', unconfirmed.isError && /confirm:true/.test(unconfirmed.text));
blob = await dump();
check('refused delete changed nothing', !!blob.data.characters.find(c => c.name === 'Late'));

const del = await call('inkling_delete_character', { character: 'c1', confirm: true });
check('delete succeeds', !del.isError, del.text);
blob = await dump();
check('character removed', !blob.data.characters.find(c => c.id === 'c1'));
check('its chat history removed', blob.data.chats.c1 === undefined);
check('other characters untouched', !!blob.data.characters.find(c => c.id === 'c2'));

// ── personas ──────────────────────────────────────────────
const pl = await call('inkling_list_personas');
check('lists personas', pl.json?.personas?.length === 1);
const pc = await call('inkling_create_persona', { name: 'Knight', description: 'A wary knight' });
check('creates persona', !pc.isError && pc.json?.created?.name === 'Knight', pc.text);
check('duplicate persona refused', (await call('inkling_create_persona', { name: 'knight' })).isError);
check('updates persona', !(await call('inkling_update_persona', { persona: 'Knight', description: 'Tired knight' })).isError);
blob = await dump();
check('persona persisted', blob.data.personas.find(p => p.name === 'Knight')?.description === 'Tired knight');
check('persona delete needs confirm', (await call('inkling_delete_persona', { persona: 'Knight', confirm: false })).isError);
check('deletes persona', !(await call('inkling_delete_persona', { persona: 'Knight', confirm: true })).isError);
const lastP = await call('inkling_delete_persona', { persona: 'You', confirm: true });
check('last persona cannot be deleted', lastP.isError && /only persona/.test(lastP.text), lastP.text);

// ── chat ──────────────────────────────────────────────────
for (let i = 0; i < 5; i++) await call('inkling_add_message', { character: 'Verity', role: i % 2 ? 'assistant' : 'user', content: `msg ${i}` });
const ch = await call('inkling_get_chat', { character: 'Verity', limit: 2 });
check('get_chat returns the latest page', ch.json?.total === 5 && ch.json.messages.map(m => m.content).join() === 'msg 3,msg 4', ch.json);
const ch2 = await call('inkling_get_chat', { character: 'Verity', limit: 2, offset: 2 });
check('get_chat offset pages backwards', ch2.json?.messages.map(m => m.content).join() === 'msg 1,msg 2', ch2.json);

// ── message-level edit/delete (E33) ───────────────────────
const editedIdx = await call('inkling_update_message', { character: 'Verity', message: 2, content: 'msg two (rewritten)' });
check('updates one message by index', !editedIdx.isError, editedIdx.text);
blob = await dump();
check('edit rewrites only that message',
  blob.data.chats.c2.length === 5 && blob.data.chats.c2[2].content === 'msg two (rewritten)'
  && blob.data.chats.c2[1].content === 'msg 1' && blob.data.chats.c2[3].content === 'msg 3',
  blob.data.chats.c2.map(m => m.content));
check('edit marks the message edited', blob.data.chats.c2[2].edited === true);

const firstId = blob.data.chats.c2[0].id;
check('updates one message by id',
  !(await call('inkling_update_message', { character: 'Verity', message: firstId, content: 'msg zero (by id)' })).isError);
blob = await dump();
check('id-addressed edit landed on the right message',
  blob.data.chats.c2[0].content === 'msg zero (by id)' && blob.data.chats.c2[0].id === firstId);
check('empty content refused',
  (await call('inkling_update_message', { character: 'Verity', message: 0, content: '   ' })).isError);
check('bad index refused',
  (await call('inkling_update_message', { character: 'Verity', message: 99, content: 'x' })).isError);

check('delete_message needs confirm',
  (await call('inkling_delete_message', { character: 'Verity', message: 3, confirm: false })).isError);
check('refused delete changed nothing', (await dump()).data.chats.c2.length === 5);
const dm = await call('inkling_delete_message', { character: 'Verity', message: 3, confirm: true });
check('deletes exactly one message', !dm.isError && dm.json?.remaining === 4, dm.text);
blob = await dump();
check('neighbours survive a delete',
  blob.data.chats.c2.map(m => m.content).join('|') === 'msg zero (by id)|msg 1|msg two (rewritten)|msg 4',
  blob.data.chats.c2.map(m => m.content));
check('deleted message reports what went', dm.json?.deleted?.role === 'assistant' && /msg 3/.test(dm.json?.deleted?.preview || ''), dm.json?.deleted);
check('bad role refused', (await call('inkling_add_message', { character: 'Verity', role: 'system', content: 'x' })).isError);
check('clear_chat needs confirm', (await call('inkling_clear_chat', { character: 'Verity', confirm: false })).isError);
const cc = await call('inkling_clear_chat', { character: 'Verity', confirm: true });
check('clear_chat empties chat', cc.json?.messagesCleared === 4 && (await dump()).data.chats.c2.length === 0, cc.text);

// ── folders ───────────────────────────────────────────────
const fo = await call('inkling_create_folder', { name: 'Allies' });
const fo2 = await call('inkling_create_folder', { name: 'Spies', parent: 'Allies' });
check('creates nested folders', fo.json?.created?.id && fo2.json?.created?.parentId === fo.json.created.id, fo2.text);
await call('inkling_move_character', { character: 'Verity', folder: 'Spies' });
check('moves character into folder', (await dump()).data.characters.find(c => c.id === 'c2').folderId === fo2.json.created.id);
check('list_folders counts characters', (await call('inkling_list_folders')).json.folders.find(f => f.name === 'Spies').characters === 1);

// ── folder tree (E33) ─────────────────────────────────────
const ft = await call('inkling_list_folders');
const allies = ft.json?.tree?.find(f => f.name === 'Allies');
const spies = allies?.children?.find(f => f.name === 'Spies');
check('folder tree nests children under their parent', !!spies && spies.depth === 1, ft.json?.tree);
check('folder tree names the characters in a folder', JSON.stringify(spies?.characters) === '["Verity"]', spies?.characters);
check('folder tree totals the subtree', allies?.characterCount === 0 && allies?.totalCharacters === 1, allies);
check('folder tree lists unfiled characters',
  ['Mox', 'Late'].every(n => ft.json?.unfiled.includes(n)) && !ft.json.unfiled.includes('Verity'), ft.json?.unfiled);
check('folder tree keeps the flat list for existing callers', ft.json?.folderCount === 2 && ft.json.folders.length === 2);
check('delete_folder needs confirm', (await call('inkling_delete_folder', { folder: 'Spies', confirm: false })).isError);
await call('inkling_delete_folder', { folder: 'Spies', confirm: true });
check('deleting a folder reparents its characters', (await dump()).data.characters.find(c => c.id === 'c2').folderId === fo.json.created.id);
await call('inkling_move_character', { character: 'Verity', folder: '' });
check('empty folder moves to top level', (await dump()).data.characters.find(c => c.id === 'c2').folderId === undefined);

// ── scripts ───────────────────────────────────────────────
const sc = await call('inkling_create_script', { name: 'Ravenhold' });
check('creates global script', sc.json?.created?.global === true && sc.json.created.type === 'lorebook', sc.text);
const sc2 = await call('inkling_create_script', { name: 'Verity Lore', characters: ['Verity'] });
check('scoped script is not global', sc2.json?.created?.global === false && sc2.json.created.charIds[0] === 'c2', sc2.text);
const en = await call('inkling_add_script_entry', { script: 'Ravenhold', name: 'The Keep', keywords: ['keep', 'castle'], content: 'A black castle.' });
check('adds entry', !en.isError, en.text);
const gs = await call('inkling_get_script', { script: 'Ravenhold' });
check('entry persisted with defaults', gs.json?.entries?.[0]?.keywords?.length === 2 && gs.json.entries[0].depth === 8 && gs.json.entries[0].probability === 100, gs.json);
check('list_scripts counts entries', (await call('inkling_list_scripts')).json.scripts.find(s => s.name === 'Ravenhold').entries === 1);
check('entry without keywords refused', (await call('inkling_add_script_entry', { script: 'Ravenhold', name: 'x', keywords: [], content: 'y' })).isError);

// ── folder editing ────────────────────────────────────────
const fA = (await call('inkling_create_folder', { name: 'Alpha' })).json.created;
const fB = (await call('inkling_create_folder', { name: 'Beta', parent: 'Alpha' })).json.created;
const uf = await call('inkling_update_folder', { folder: 'Beta', name: 'Beta2', color: '#112233' });
check('renames and recolors folder', uf.json?.updated?.name === 'Beta2' && uf.json.updated.color === '#112233' && uf.json.updated.parentId === fA.id, uf.text);
const cyc = await call('inkling_update_folder', { folder: 'Alpha', parent: 'Beta2' });
check('folder cannot move into its own subfolder', cyc.isError && /subfolders/.test(cyc.text), cyc.text);
check('folder cannot move into itself', (await call('inkling_update_folder', { folder: 'Alpha', parent: 'Alpha' })).isError);
await call('inkling_update_folder', { folder: 'Beta2', parent: '' });
check('empty parent moves folder to top level', (await dump()).data.folders.find(f => f.id === fB.id).parentId === undefined);
check('update_folder with nothing errors', (await call('inkling_update_folder', { folder: 'Alpha' })).isError);
const bulk = await call('inkling_move_characters', { characters: ['Verity', 'Mox'], folder: 'Alpha' });
blob = await dump();
check('bulk move places all characters', bulk.json?.moved?.length === 2 && blob.data.characters.filter(c => c.folderId === fA.id).length === 2, bulk.text);
const badBulk = await call('inkling_move_characters', { characters: ['Verity', 'Nobody'], folder: '' });
check('bulk move with a bad ref moves nobody', badBulk.isError && (await dump()).data.characters.filter(c => c.folderId === fA.id).length === 2);

// ── lorebook entry edit/delete ────────────────────────────
const ue = await call('inkling_update_script_entry', { script: 'Ravenhold', entry: 'The Keep', content: 'A burnt castle.', keywords: 'keep, ruins', probability: 50, enabled: false });
check('updates entry', !ue.isError && ue.json?.updated?.content === 'A burnt castle.', ue.text);
const ent = (await call('inkling_get_script', { script: 'Ravenhold' })).json.entries[0];
check('entry fields changed, others kept', ent.keywords.join() === 'keep,ruins' && ent.probability === 50 && ent.enabled === false && ent.depth === 8 && ent.name === 'The Keep', ent);
check('update entry with no fields errors', (await call('inkling_update_script_entry', { script: 'Ravenhold', entry: 'The Keep' })).isError);
check('update entry unknown entry errors', (await call('inkling_update_script_entry', { script: 'Ravenhold', entry: 'zzz', name: 'q' })).isError);
check('entry delete needs confirm', (await call('inkling_delete_script_entry', { script: 'Ravenhold', entry: 'The Keep', confirm: false })).isError);
const de = await call('inkling_delete_script_entry', { script: 'Ravenhold', entry: ent.id, confirm: true });
check('deletes entry by id', !de.isError && de.json?.deleted?.remaining === 0, de.text);

// ── script edit/delete ────────────────────────────────────
const us = await call('inkling_update_script', { script: 'Ravenhold', name: 'Ravenhold II', description: 'Updated', enabled: false });
check('updates script settings', !us.isError && us.json?.updated?.name === 'Ravenhold II' && us.json.updated.enabled === false, us.text);
await call('inkling_add_script_entry', { script: 'Ravenhold II', name: 'Keep2', keywords: ['k'], content: 'c' });
const scope = await call('inkling_update_script', { script: 'Ravenhold II', characters: ['Verity'] });
check('scoping to characters makes it non-global', scope.json?.updated?.global === false && scope.json.updated.charIds[0] === 'c2', scope.text);
const glob = await call('inkling_update_script', { script: 'Ravenhold II', global: true });
check('global:true clears the character list', glob.json?.updated?.global === true && glob.json.updated.charIds.length === 0, glob.text);
check('entries survive script edits', (await call('inkling_get_script', { script: 'Ravenhold II' })).json.entries.length === 1);
check('script rename collision refused', (await call('inkling_update_script', { script: 'Ravenhold II', name: 'Verity Lore' })).isError);
check('global+characters together refused', (await call('inkling_update_script', { script: 'Ravenhold II', global: true, characters: ['Verity'] })).isError);
check('empty characters list refused', (await call('inkling_update_script', { script: 'Ravenhold II', characters: [] })).isError);
check('global:false without characters refused', (await call('inkling_update_script', { script: 'Ravenhold II', global: false })).isError);
check('update_script with nothing errors', (await call('inkling_update_script', { script: 'Ravenhold II' })).isError);
check('script delete needs confirm', (await call('inkling_delete_script', { script: 'Ravenhold II', confirm: false })).isError);
const ds = await call('inkling_delete_script', { script: 'Ravenhold II', confirm: true });
check('deletes script and reports entries', ds.json?.deleted?.entriesDeleted === 1 && !(await dump()).data.scripts.some(x => x.name === 'Ravenhold II'), ds.text);

// ── empty backup ──────────────────────────────────────────
await client.close();
const client2 = new Client({ name: 'test2', version: '0' }, { capabilities: {} });
await client2.connect(new StdioClientTransport({
  command: process.execPath,
  args: [path.join(HERE, '..', 'index.js')],
  env: { ...process.env, INKLING_SYNC_URL: sync.url, INKLING_SYNC_TOKEN: 'unused-token-9999' },
}));
const empty = await client2.callTool({ name: 'inkling_list_characters', arguments: {} });
check('empty backup gives a clear message', /No backup found/.test(empty.content[0].text));
await client2.close();

// ── encrypted backup (D29) ────────────────────────────────
// The bridge opens the envelope with the passphrase it was given. Without one
// it must refuse and say how to supply it — unlocking the browser cannot help,
// because that key never leaves the tab.
const PASS = 'a long enough passphrase';
const SALT = 'AAAAAAAAAAAAAAAAAAAAAA==';
const ITERATIONS = 1000;
const encKey = await deriveSyncKey(PASS, SALT, ITERATIONS);
const sealed = await encryptSyncPayload({
  version: 2,
  characters: [{ id: 'e1', name: 'Cipher', firstMessage: 'hi', tags: [] }],
  chats: { e1: [] },
  histories: { e1: [] },
  personas: [],
  scripts: [],
  settings: {},
}, encKey, SALT, ITERATIONS);
await seed(sealed);

const connectWith = async (name, extraEnv = {}) => {
  const c = new Client({ name, version: '0' }, { capabilities: {} });
  await c.connect(new StdioClientTransport({
    command: process.execPath,
    args: [path.join(HERE, '..', 'index.js')],
    env: { ...process.env, INKLING_SYNC_URL: sync.url, INKLING_SYNC_TOKEN: TOKEN, ...extraEnv },
  }));
  return c;
};

const noPass = await connectWith('test-locked');
const enc = await noPass.callTool({ name: 'inkling_list_characters', arguments: {} });
check('encrypted backup without a passphrase is refused',
  enc.isError === true && /end-to-end encrypted/.test(enc.content[0].text), enc.content[0].text);
check('the refusal names the real fix, not the browser unlock',
  /INKLING_SYNC_PASSPHRASE/.test(enc.content[0].text) && /cannot fix it/.test(enc.content[0].text), enc.content[0].text);
check('the refusal is an error, not an empty list', !/"characters"/.test(enc.content[0].text), enc.content[0].text);
await noPass.close();

const wrongPass = await connectWith('test-wrong', { INKLING_SYNC_PASSPHRASE: 'not the right passphrase' });
const wrong = await wrongPass.callTool({ name: 'inkling_list_characters', arguments: {} });
check('a wrong passphrase reports a decryption failure',
  wrong.isError === true && /wrong passphrase/i.test(wrong.content[0].text), wrong.content[0].text);
await wrongPass.close();

const unlocked = await connectWith('test-unlocked', { INKLING_SYNC_PASSPHRASE: PASS });
const dec = await unlocked.callTool({ name: 'inkling_list_characters', arguments: {} });
const decJson = JSON.parse(dec.content[0].text);
check('the passphrase opens the encrypted backup',
  !dec.isError && decJson.count === 1 && decJson.characters[0].name === 'Cipher', dec.content[0].text);
const wrote = await unlocked.callTool({
  name: 'inkling_update_character', arguments: { character: 'Cipher', description: 'sealed edit' },
});
check('writes go through an encrypted backup', !wrote.isError, wrote.content[0].text);
const after = await dump();
check('the stored backup is still ciphertext after a write', after.data?.type === 'inkling-encrypted-backup', after.data?.type);
const reopened = await decryptSyncPayload(after.data, encKey);
check('the write landed inside the envelope',
  reopened.characters.find(c => c.name === 'Cipher')?.description === 'sealed edit', reopened.characters);
await unlocked.close();

sync.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
