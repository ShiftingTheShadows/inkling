// Node port of the browser's SYNC-CRYPTO slice (src/hmm-utils.jsx, between
// SYNC-CRYPTO-START/END). The backup on the sync server is an AES-GCM envelope
// whose key is derived from a passphrase with PBKDF2-SHA256. A Node process
// cannot reach the browser's in-memory key, so the bridge derives the same key
// from the same passphrase; the passphrase stays in this process's environment
// (or ~/.inkling-mcp.json) and is never sent to the server.
import { webcrypto } from 'node:crypto';

const subtle = webcrypto.subtle;

export const SYNC_CRYPTO_TYPE = 'inkling-encrypted-backup';
export const SYNC_CRYPTO_VERSION = 1;
export const SYNC_CRYPTO_ITERATIONS = 250000;

const b64Encode = bytes => Buffer.from(bytes).toString('base64');
const b64Decode = text => new Uint8Array(Buffer.from(String(text), 'base64'));

export function isEncryptedSyncBlob(data) {
  return !!data && typeof data === 'object'
    && data.type === SYNC_CRYPTO_TYPE
    && data.v === SYNC_CRYPTO_VERSION
    && typeof data.iv === 'string'
    && typeof data.data === 'string'
    && !!data.kdf && typeof data.kdf.salt === 'string';
}

export async function deriveSyncKey(passphrase, saltB64, iterations = SYNC_CRYPTO_ITERATIONS) {
  if (typeof passphrase !== 'string' || passphrase.length < 8) {
    throw new Error('Passphrase must be at least 8 characters');
  }
  const base = await subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: b64Decode(saltB64), iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'],
  );
}

export async function decryptSyncPayload(envelope, key) {
  if (!isEncryptedSyncBlob(envelope)) throw new Error('Not an encrypted Inkling backup');
  let plain;
  try {
    plain = await subtle.decrypt(
      { name: 'AES-GCM', iv: b64Decode(envelope.iv) }, key, b64Decode(envelope.data),
    );
  } catch {
    throw new Error('Could not decrypt this backup — wrong passphrase, or it was re-encrypted on another device');
  }
  return JSON.parse(new TextDecoder().decode(plain));
}

export async function encryptSyncPayload(payload, key, saltB64, iterations = SYNC_CRYPTO_ITERATIONS) {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const cipher = await subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  return {
    type: SYNC_CRYPTO_TYPE,
    v: SYNC_CRYPTO_VERSION,
    kdf: { name: 'PBKDF2-SHA256', iterations, salt: saltB64 },
    cipher: 'AES-GCM-256',
    iv: b64Encode(iv),
    data: b64Encode(new Uint8Array(cipher)),
    encryptedAt: new Date().toISOString(),
  };
}
