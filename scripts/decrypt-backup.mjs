#!/usr/bin/env node
// One-off recovery for a backup written by the removed sync encryption.
// Inkling no longer encrypts backups, so a leftover envelope cannot be opened by
// the app or the MCP bridge. This turns it back into a plain backup you can
// import (Settings → Data) or push from the app.
//
//   node scripts/decrypt-backup.mjs backup.json [out.json]
//   node scripts/decrypt-backup.mjs --url https://your-sync.up.railway.app --token YOUR_TOKEN [out.json]
//
// The passphrase comes from INKLING_SYNC_PASSPHRASE, or is asked for.
import fs from 'node:fs';
import readline from 'node:readline';
import { webcrypto } from 'node:crypto';

const subtle = webcrypto.subtle;
const b64 = t => new Uint8Array(Buffer.from(String(t), 'base64'));

const args = process.argv.slice(2);
const take = flag => { const i = args.indexOf(flag); return i < 0 ? null : args.splice(i, 2)[1]; };
const url = take('--url'), token = take('--token');
const [inFile, outArg] = url ? [null, args[0]] : [args[0], args[1]];
if (!url && !inFile) {
  console.error('usage: node scripts/decrypt-backup.mjs <backup.json> [out.json]\n       node scripts/decrypt-backup.mjs --url <sync server> --token <token> [out.json]');
  process.exit(2);
}

const isEnvelope = d => d && typeof d === 'object' && d.type === 'inkling-encrypted-backup' && typeof d.iv === 'string' && typeof d.data === 'string' && d.kdf && typeof d.kdf.salt === 'string';

async function load() {
  if (url) {
    const r = await fetch(`${url.replace(/\/+$/, '')}/api/sync?token=${encodeURIComponent(token || '')}`);
    if (!r.ok) throw new Error(`sync server ${r.status}`);
    return (await r.json()).data;
  }
  const j = JSON.parse(fs.readFileSync(inFile, 'utf8'));
  return isEnvelope(j) ? j : (j && isEnvelope(j.data) ? j.data : j);
}

async function ask() {
  if (process.env.INKLING_SYNC_PASSPHRASE) return process.env.INKLING_SYNC_PASSPHRASE;
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  return new Promise(res => rl.question('Old sync passphrase: ', a => { rl.close(); res(a); }));
}

async function open(env, passphrase) {
  const base = await subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const key = await subtle.deriveKey(
    { name: 'PBKDF2', salt: b64(env.kdf.salt), iterations: Number(env.kdf.iterations) || 250000, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
  );
  try {
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv: b64(env.iv) }, key, b64(env.data));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new Error('Could not decrypt — wrong passphrase, or this is not the newest copy of the backup');
  }
}

const data = await load();
if (!isEnvelope(data)) { console.error('That file is not an encrypted Inkling backup — nothing to do.'); process.exit(1); }
const passphrase = await ask();
const payload = await open(data, passphrase);

// Keys that used to ride in a second sealed block go back into settings, since
// nothing will ever carry them again.
if (isEnvelope(payload.secrets)) {
  try {
    const secrets = await open(payload.secrets, passphrase);
    const s = payload.settings = { ...(payload.settings || {}) };
    for (const k of ['tavilyKey', 'braveKey', 'imageHostApiKey', 'apiKey', 'localApiKey']) if (secrets[k]) s[k] = secrets[k];
    for (const [id, key] of Object.entries(secrets.providers || {})) s.providers = { ...(s.providers || {}), [id]: { ...((s.providers || {})[id] || {}), key } };
    console.error(`Restored ${payload.secretsCount || 'the'} API key(s) into settings.`);
  } catch (e) { console.error('Note: the key block could not be opened (' + e.message + ') — keys were left out.'); }
}
delete payload.secrets; delete payload.secretsCount;

const out = outArg || 'inkling-backup-decrypted.json';
fs.writeFileSync(out, JSON.stringify(payload, null, 2), { mode: 0o600 });
console.error(`Wrote ${out} — ${(payload.characters || []).length} characters. Import it in Inkling, then push; the old encrypted copy on the server gets replaced.`);
