import { makeRunner } from './harness.js';
import { cargoVersion, releaseProblems, latestJson } from '../scripts/release-tools.mjs';

const { eq, ok, done } = makeRunner();
const good = { electron: '0.3.0', cargo: '0.3.0', tauri: '0.3.0', pubkey: 'dW50cnVzdGVk', tag: 'v0.3.0' };

eq('cargo version is read from [package]', cargoVersion('[package]\nname = "x"\nversion = "0.3.0"\n[dependencies]\nfoo = { version = "9" }'), '0.3.0');
eq('a dependency version is not mistaken for the package', cargoVersion('[dependencies]\nversion = "9"'), '');
eq('matching versions, a tag and a key are fine', releaseProblems(good), []);
ok('disagreeing versions are reported', releaseProblems({ ...good, cargo: '0.2.9' }).some(p => /disagree/.test(p)));
ok('a tag that does not match is reported', releaseProblems({ ...good, tag: 'v0.4.0' }).some(p => /does not match/.test(p)));
ok('no tag skips the tag check', releaseProblems({ ...good, tag: '' }).length === 0);
ok('the placeholder key is refused', releaseProblems({ ...good, pubkey: 'REPLACE_WITH_UPDATER_PUBKEY' }).some(p => /placeholder/.test(p)));
ok('a missing key is refused', releaseProblems({ ...good, pubkey: undefined }).some(p => /placeholder/.test(p)));

const j = latestJson({ tag: 'v0.3.0', assetName: 'Inkling_0.3.0_amd64.AppImage', signature: 'SIG\n', now: new Date('2026-12-18T00:00:00Z') });
eq('latest.json carries the bare version', j.version, '0.3.0');
eq('and the AppImage url on the tagged release', j.platforms['linux-x86_64'].url, 'https://github.com/ShiftingTheShadows/inkling/releases/download/v0.3.0/Inkling_0.3.0_amd64.AppImage');
eq('the signature is trimmed', j.platforms['linux-x86_64'].signature, 'SIG');
eq('pub_date is ISO', j.pub_date, '2026-12-18T00:00:00.000Z');
done();
