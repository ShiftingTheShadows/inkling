// Small, testable helpers for the Tauri release workflow.
//
//   node scripts/release-tools.mjs check [vX.Y.Z]
//       Fails unless desktop/package.json, src-tauri/Cargo.toml and
//       src-tauri/tauri.conf.json agree (and match the tag when one is given),
//       and the updater public key has been filled in.
//   node scripts/release-tools.mjs latest <tag> <AppImage name> <.sig file> [out]
//       Writes the latest.json that tauri-plugin-updater reads from the release.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'ShiftingTheShadows/inkling';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function cargoVersion(toml) {
  const pkg = String(toml).split(/^\[/m).find(s => s.startsWith('package]')) || '';
  return (pkg.match(/^version\s*=\s*"([^"]+)"/m) || [])[1] || '';
}

// Every problem with the version numbers and the updater key, as sentences.
export function releaseProblems({ electron, cargo, tauri, pubkey, tag = '' }) {
  const out = [];
  const versions = { 'desktop/package.json': electron, 'src-tauri/Cargo.toml': cargo, 'src-tauri/tauri.conf.json': tauri };
  const distinct = new Set(Object.values(versions));
  if (distinct.size > 1) out.push('versions disagree: ' + Object.entries(versions).map(([f, v]) => `${f}=${v}`).join(', '));
  if (tag && tag.replace(/^v/, '') !== tauri) out.push(`tag ${tag} does not match version ${tauri}`);
  if (!pubkey || /REPLACE_WITH/i.test(pubkey)) out.push('the updater public key in src-tauri/tauri.conf.json is still the placeholder — run  npx @tauri-apps/cli signer generate  and paste the .pub contents there');
  return out;
}

export function latestJson({ tag, assetName, signature, notes = '', now = new Date() }) {
  const version = String(tag).replace(/^v/, '');
  return {
    version,
    notes,
    pub_date: now.toISOString(),
    platforms: {
      'linux-x86_64': {
        signature: String(signature).trim(),
        url: `https://github.com/${REPO}/releases/download/${tag}/${assetName}`,
      },
    },
  };
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === 'check') {
    const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
    const problems = releaseProblems({
      electron: JSON.parse(fs.readFileSync(path.join(root, 'desktop/package.json'), 'utf8')).version,
      cargo: cargoVersion(fs.readFileSync(path.join(root, 'src-tauri/Cargo.toml'), 'utf8')),
      tauri: conf.version,
      pubkey: conf.plugins?.updater?.pubkey,
      tag: rest[0] || '',
    });
    if (problems.length) { problems.forEach(p => console.error('✗ ' + p)); process.exit(1); }
    console.log(`ok — version ${conf.version}, updater key set`);
  } else if (cmd === 'latest') {
    const [tag, assetName, sigFile, out = 'latest.json'] = rest;
    if (!tag || !assetName || !sigFile) { console.error('usage: latest <tag> <AppImage name> <.sig file> [out]'); process.exit(2); }
    fs.writeFileSync(out, JSON.stringify(latestJson({ tag, assetName, signature: fs.readFileSync(sigFile, 'utf8') }), null, 2) + '\n');
    console.log(`wrote ${out} for ${tag}`);
  } else {
    console.error('usage: release-tools.mjs check [tag] | latest <tag> <AppImage name> <.sig file> [out]');
    process.exit(2);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
