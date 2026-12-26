// `tauri android init` generates src-tauri/gen/android (not committed). This
// puts Inkling's own Android pieces into it. Run after init, before the build.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ours = f => path.join(root, 'src-tauri/android', f);
const app = path.join(root, 'src-tauri/gen/android/app');
const main = path.join(app, 'src/main');

const die = m => { console.error('✗ ' + m); process.exit(1); };
const read = f => fs.readFileSync(f, 'utf8');
function put(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

const activity = path.join(main, 'java/app/inkling/android/MainActivity.kt');
if (!fs.existsSync(activity)) die('no MainActivity — run `tauri android init` first');
put(ours('MainActivity.kt'), activity);
put(ours('InklingPlugin.kt'), path.join(main, 'java/app/inkling/plugin/InklingPlugin.kt'));
put(ours('network_security_config.xml'), path.join(main, 'res/xml/network_security_config.xml'));

// R8 must not rename or drop the plugin: Rust looks it up by name.
fs.writeFileSync(path.join(app, 'inkling.pro'), '-keep class app.inkling.** { *; }\n');

const manifestFile = path.join(main, 'AndroidManifest.xml');
let manifest = read(manifestFile);
if (!manifest.includes('FileProvider')) die('the generated manifest has no FileProvider');
const paths = path.join(main, 'res/xml/file_paths.xml');
if (!fs.existsSync(paths) || !read(paths).includes('<cache-path')) die('FileProvider does not cover the cache folder');
if (!manifest.includes('REQUEST_INSTALL_PACKAGES')) {
  manifest = manifest.replace('<application', '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n\n    <application');
}
if (!manifest.includes('networkSecurityConfig')) {
  manifest = manifest.replace('<application', '<application\n        android:networkSecurityConfig="@xml/network_security_config"');
}
fs.writeFileSync(manifestFile, manifest);

// `tauri icon` writes Android launcher icons here when gen/ did not exist yet.
const icons = path.join(root, 'src-tauri/icons/android');
if (fs.existsSync(icons)) fs.cpSync(icons, path.join(main, 'res'), { recursive: true });

console.log('android project ready');
