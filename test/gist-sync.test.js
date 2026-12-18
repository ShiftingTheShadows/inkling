// Gist sync: the pure pieces that decide what a backup carries and what a
// failed GitHub call says. Both used to be wrong in ways that showed up on a
// real push (a bare "GitHub 403: Forbidden", or "your gist may be corrupted"
// for a token that simply could not read it back).
import { loadSlice, makeRunner } from './harness.js';

const { stripSyncedSecrets, legacyEncryptedBackupError } = loadSlice('/* SYNC-SECRETS-START */', '/* SYNC-SECRETS-END */');
const { githubSyncErrorMessage, githubErrorDetail, gistFileOf } = loadSlice('/* GIST-API-START */', '/* GIST-API-END */');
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

// ── a leftover encrypted backup is recognised, not restored ──
{
  const env = { type: 'inkling-encrypted-backup', v: 1, iv: 'a', data: 'b', kdf: { salt: 'c' } };
  const err = legacyEncryptedBackupError(env);
  ok('an old envelope is refused', err && err.legacyEncrypted === true, err);
  ok('the refusal names the recovery script', /decrypt-backup\.mjs/.test(err.message), err.message);
  eq('a normal payload passes', legacyEncryptedBackupError({ version: 2, characters: [] }), null);
  eq('junk passes', legacyEncryptedBackupError(null), null);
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
