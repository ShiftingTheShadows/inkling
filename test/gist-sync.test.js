// Gist sync: the pure pieces that decide what a backup carries and what a
// failed GitHub call says. Both used to be wrong in ways that showed up on a
// real push (a bare "GitHub 403: Forbidden", or "your gist may be corrupted"
// for a token that simply could not read it back).
import { loadSlice, makeRunner } from './harness.js';

const {
  syncSecretGroups, collectSyncedSecrets, countSyncedSecrets,
  applySyncedSecrets, stripSyncedSecrets,
} = loadSlice('/* SYNC-SECRETS-START */', '/* SYNC-SECRETS-END */');
const { githubSyncErrorMessage, githubErrorDetail, gistFileOf } = loadSlice('/* GIST-API-START */', '/* GIST-API-END */');
const { deriveSyncKey, encryptSyncPayload, newSyncSalt, decryptSyncPayload } = loadSlice('/* SYNC-CRYPTO-START */', '/* SYNC-CRYPTO-END */');
const { eq, ok, done } = makeRunner();

const settings = {
  model: 'claude-haiku-4-5',
  theme: 'terminal',
  apiKey: 'sk-ant-secret',
  localApiKey: 'local-secret',
  globalPrompt: 'you are a helpful jailbreak',
  tavilyKey: 'tvly-abc123',
  braveKey: '',
  imageHost: 'imgbb',
  imageHostApiKey: 'imgbb-key-456',
  providers: {
    openrouter: { endpoint: 'https://openrouter.ai/api', model: 'x', key: 'or-secret' },
    local: { endpoint: 'http://localhost:11434', model: 'llama3', key: '' },
  },
};

// ── what is a sync secret ──────────────────────────────────────
{
  const g = syncSecretGroups(settings);
  eq('search and image-host keys are the always group', g.always, {
    tavilyKey: 'tvly-abc123', braveKey: '', imageHostApiKey: 'imgbb-key-456',
  });
  eq('provider keys are grouped for opt-in', g.providerKeys, { openrouter: 'or-secret' });

  const basic = collectSyncedSecrets(settings);
  eq('by default only the search and image-host keys travel', basic, {
    tavilyKey: 'tvly-abc123', imageHostApiKey: 'imgbb-key-456',
  });
  eq('and blank keys are left out', Object.prototype.hasOwnProperty.call(basic, 'braveKey'), false);
  eq('the count matches', countSyncedSecrets(basic), 2);

  const all = collectSyncedSecrets(settings, { includeProviderKeys: true });
  eq('opting in adds the provider keys', all.apiKey, 'sk-ant-secret');
  eq('including the per-provider profiles', all.providers, { openrouter: 'or-secret' });
  eq('the jailbreak prompt is never a secret that syncs', Object.prototype.hasOwnProperty.call(all, 'globalPrompt'), false);
  eq('the opt-in count', countSyncedSecrets(all), 5);
}

// ── the payload itself holds no key ───────────────────────────
{
  const safe = stripSyncedSecrets(settings);
  const json = JSON.stringify(safe);
  ok('no provider key in the payload', !json.includes('sk-ant-secret'));
  ok('no local key in the payload', !json.includes('local-secret'));
  ok('no search key in the payload', !json.includes('tvly-abc123'));
  ok('no image-host key in the payload', !json.includes('imgbb-key-456'));
  ok('no jailbreak prompt in the payload', !json.includes('helpful jailbreak'));
  eq('provider keys are blanked, not removed', safe.providers.openrouter.key, '');
  eq('provider endpoints survive', safe.providers.openrouter.endpoint, 'https://openrouter.ai/api');
  eq('ordinary settings survive', safe.theme, 'terminal');
  ok('the original settings object is untouched', settings.tavilyKey === 'tvly-abc123');

  const plain = JSON.stringify({ settings: stripSyncedSecrets({ ...settings, apiKey: '' }) });
  ok('and a payload is still readable JSON', plain.includes('"theme":"terminal"'));
}

// ── applying keeps what this device has ───────────────────────
{
  const local = { theme: 'legacy', tavilyKey: '', braveKey: 'brave-local', providers: { local: { key: 'local-keep', model: 'm' } } };
  const merged = applySyncedSecrets(local, { tavilyKey: 'tvly-remote', imageHostApiKey: 'img', providers: { openrouter: 'or-remote' } });
  eq('a key from the backup lands', merged.tavilyKey, 'tvly-remote');
  eq('the image-host key lands', merged.imageHostApiKey, 'img');
  eq('an untouched local key is kept', merged.braveKey, 'brave-local');
  eq('a provider key from the backup lands', merged.providers.openrouter.key, 'or-remote');
  eq('and the local profile keeps its own', merged.providers.local, { key: 'local-keep', model: 'm' });
  eq('unrelated settings are kept', merged.theme, 'legacy');
  ok('a blank in the backup never blanks this device', applySyncedSecrets({ tavilyKey: 'mine' }, { tavilyKey: '' }).tavilyKey === 'mine');
  ok('a missing field never blanks this device', applySyncedSecrets({ apiKey: 'mine' }, {}).apiKey === 'mine');
  ok('junk is ignored', applySyncedSecrets({}, null).tavilyKey === undefined);
}

// ── sealed on the wire ────────────────────────────────────────
{
  const salt = newSyncSalt();
  const key = await deriveSyncKey('a long enough passphrase', salt);
  const secrets = collectSyncedSecrets(settings, { includeProviderKeys: true });
  const payload = { version: 2, settings: stripSyncedSecrets(settings) };
  payload.secrets = await encryptSyncPayload(secrets, key, salt);
  payload.secretsCount = countSyncedSecrets(secrets);

  const wire = JSON.stringify(payload);
  ok('the gist copy contains no search key', !wire.includes('tvly-abc123'));
  ok('the gist copy contains no image key', !wire.includes('imgbb-key-456'));
  ok('the gist copy contains no provider key', !wire.includes('sk-ant-secret'));
  ok('the gist copy contains no openrouter key', !wire.includes('or-secret'));
  ok('the key block is a recognised envelope', payload.secrets.type === 'inkling-encrypted-backup');
  eq('decrypting gives the keys back', await decryptSyncPayload(payload.secrets, key), secrets);
}

// ── GitHub failures say something useful ──────────────────────
{
  const revoked = githubSyncErrorMessage(401, '{"message":"Bad credentials"}');
  ok('401 explains invalidity or revocation', /revoked/i.test(revoked) && /401/.test(revoked), revoked);
  ok('401 mentions the secret-scanning alarm', /secret scanning/i.test(revoked), revoked);
  ok('401 names the permission to fix', /Gists/i.test(revoked), revoked);
  ok('401 quotes GitHub', /Bad credentials/.test(revoked), revoked);

  const scope = githubSyncErrorMessage(403, '{"message":"Resource not accessible by personal access token"}');
  ok('403 names the missing permission', /Gists → Read and write/.test(scope), scope);
  ok('403 mentions the gist scope too', /gist scope/.test(scope), scope);
  ok('403 is not reported as corruption', !/corrupt|verification failed/i.test(scope), scope);

  const limited = githubSyncErrorMessage(429, '{"message":"API rate limit exceeded"}');
  ok('429 is a rate limit, not a permission problem', /rate-limit/i.test(limited), limited);
  const limited403 = githubSyncErrorMessage(403, '', { rateLimitRemaining: '0' });
  ok('403 with no requests left is a rate limit', /rate-limit/i.test(limited403), limited403);

  const missing = githubSyncErrorMessage(404, '{"message":"Not Found"}');
  ok('404 points at the gist id and account', /gist ID/i.test(missing) && /account/i.test(missing), missing);

  const tooBig = githubSyncErrorMessage(422, '{"message":"Validation Failed"}');
  ok('422 names the size ceiling', /10 MB/.test(tooBig), tooBig);

  const down = githubSyncErrorMessage(502, '');
  ok('5xx blames GitHub, not the backup', /GitHub is having trouble/.test(down), down);

  const offline = githubSyncErrorMessage(0, '', { network: true });
  ok('a network failure says nothing was sent', /Nothing was sent/.test(offline), offline);

  const other = githubSyncErrorMessage(418, '{"message":"teapot"}', { action: 'read the gist' });
  ok('an unknown status keeps the detail', /418/.test(other) && /teapot/.test(other) && /read the gist/.test(other), other);

  const html = githubSyncErrorMessage(500, '<html>oops</html>');
  ok('a non-JSON body is not swallowed', /oops/.test(html), html);

  eq('detail is read out of a GitHub JSON body', githubErrorDetail('{"message":"Bad credentials"}'), 'Bad credentials');
  eq('a plain string body becomes the detail', githubErrorDetail('Forbidden'), 'Forbidden');
  eq('an empty body has no detail', githubErrorDetail(''), '');
}

// ── reading a file out of a gist response ────────────────────
{
  const full = gistFileOf({ files: { 'hmm-data.json': { content: '{"a":1}', truncated: false } } }, 'hmm-data.json');
  eq('a small file is read directly', full, { content: '{"a":1}', truncated: false, rawUrl: '' });
  const cut = gistFileOf({ files: { 'hmm-data.json': { content: '{"a":', truncated: true, raw_url: 'https://gist.githubusercontent.com/x/raw/y' } } }, 'hmm-data.json');
  eq('a truncated file is flagged with its raw copy', cut, { content: '{"a":', truncated: true, rawUrl: 'https://gist.githubusercontent.com/x/raw/y' });
  eq('a gist without the backup file is null', gistFileOf({ files: {} }, 'hmm-data.json'), null);
  eq('an empty response is null', gistFileOf(null, 'hmm-data.json'), null);
}

done();
