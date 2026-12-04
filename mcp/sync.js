// Thin client for the Inkling sync server (server/index.js), plus the
// read-modify-write loop every mutating tool goes through.
//
// The backend stores ONE JSON blob per token — characters, chats, histories,
// personas, settings and scripts all live in the same row. So a write here is
// never "insert a character": it's "replace the entire backup". That makes a
// stale read genuinely destructive (it would roll back chats saved from the
// browser in the meantime), which is why every write goes through
// mutate() with the server's revision as a compare-and-swap key.

import {
  isEncryptedSyncBlob, deriveSyncKey, decryptSyncPayload, encryptSyncPayload,
  SYNC_CRYPTO_ITERATIONS,
} from './crypto.js';

const trimUrl = u => String(u || '').replace(/\/+$/, '');

export class SyncClient {
  constructor({ url, token, passphrase = '', fetchImpl = fetch }) {
    this.url = trimUrl(url);
    this.token = token;
    this.passphrase = passphrase;
    this.fetch = fetchImpl;
    this._key = null;
    this._keyId = '';
  }

  // One PBKDF2 derivation per salt, reused for every tool call in this process.
  // The passphrase is fixed at construction; a re-keyed backup (new salt)
  // simply misses the cache and derives again.
  async #key({ salt, iterations } = {}) {
    const iters = Number(iterations) || SYNC_CRYPTO_ITERATIONS;
    const id = `${salt}:${iters}`;
    if (this._key && this._keyId === id) return this._key;
    const key = await deriveSyncKey(this.passphrase, salt, iters);
    this._key = key;
    this._keyId = id;
    return key;
  }

  async #json(res) {
    const text = await res.text().catch(() => '');
    try { return text ? JSON.parse(text) : {}; } catch { return { _raw: text }; }
  }

  async meta() {
    const res = await this.fetch(`${this.url}/api/sync/meta?token=${encodeURIComponent(this.token)}`);
    const body = await this.#json(res);
    if (!res.ok) throw new Error(`sync server ${res.status}: ${body.error || body._raw || res.statusText}`);
    return body;
  }

  async pull() {
    const res = await this.fetch(`${this.url}/api/sync?token=${encodeURIComponent(this.token)}`);
    const body = await this.#json(res);
    if (!res.ok) throw new Error(`sync server ${res.status}: ${body.error || body._raw || res.statusText}`);
    // D29: the server stores only the envelope. Open it with the passphrase
    // given to this process, and hand back the kdf parameters so a write can
    // re-seal the updated payload with the same salt instead of replacing the
    // encrypted backup with plaintext. A browser tab's "unlock" is no help
    // here: that key lives in the tab and never reaches this process.
    if (isEncryptedSyncBlob(body.data)) {
      if (!this.passphrase) {
        throw new Error(
          'This Inkling backup is end-to-end encrypted, and this MCP server was started without the passphrase. ' +
          'Set INKLING_SYNC_PASSPHRASE (or "passphrase" in ~/.inkling-mcp.json) to the passphrase from ' +
          'Inkling → Settings → Sync, then restart the MCP server. Unlocking the browser tab cannot fix it — ' +
          'the key stays in that tab, so this process has to be given the passphrase itself.'
        );
      }
      const data = await decryptSyncPayload(body.data, await this.#key(body.data.kdf));
      return {
        data,
        revision: body.revision ?? null,
        updatedAt: body.updatedAt ?? null,
        encryption: { salt: body.data.kdf.salt, iterations: body.data.kdf.iterations || SYNC_CRYPTO_ITERATIONS },
      };
    }
    return { data: body.data, revision: body.revision ?? null, updatedAt: body.updatedAt ?? null };
  }

  async push(data, expectedRevision, encryption = null) {
    const outgoing = encryption
      ? await encryptSyncPayload(data, await this.#key(encryption), encryption.salt, encryption.iterations)
      : data;
    const res = await this.fetch(`${this.url}/api/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: this.token, data: outgoing, expectedRevision }),
    });
    const body = await this.#json(res);
    if (res.status === 409) {
      const err = new Error('revision conflict');
      err.conflict = true;
      throw err;
    }
    if (!res.ok) throw new Error(`sync server ${res.status}: ${body.error || body._raw || res.statusText}`);
    return body;
  }

  // Read → apply → write, retrying from a fresh read when someone else wrote
  // first. `apply` must be pure enough to run again on the newer blob.
  async mutate(apply, { attempts = 4 } = {}) {
    let lastConflict = null;
    for (let n = 0; n < attempts; n++) {
      const { data, revision, encryption } = await this.pull();
      if (!data) throw new Error('No backup found for this token yet. Open Inkling and let it sync once first.');

      const draft = structuredClone(data);
      const result = apply(draft);
      if (result && result.abort) return { aborted: true, message: result.abort, data: draft };

      draft.exportedAt = new Date().toISOString();
      try {
        const pushed = await this.push(draft, revision ?? 0, encryption);
        return { aborted: false, result, revision: pushed.revision, data: draft };
      } catch (e) {
        if (!e.conflict) throw e;
        lastConflict = e;
        // Someone (your browser, another device) wrote between our read and
        // write. Re-read and replay rather than clobbering their change.
      }
    }
    throw new Error(
      `Gave up after ${attempts} attempts - the backup kept changing mid-write. ` +
      `Something is actively syncing; try again in a moment.`
    );
  }
}

// The sync server accepts a blob with no schema, so a malformed payload would
// only surface later as a broken app. Cheap sanity check before every push.
export function assertPayloadShape(data) {
  if (!data || typeof data !== 'object') throw new Error('backup payload is not an object');
  if (!Array.isArray(data.characters)) throw new Error('backup payload has no characters array');
  return data;
}
