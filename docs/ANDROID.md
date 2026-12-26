# Android app

The Tauri app, built for arm64 phones (nearly every phone from the last several years,
Android 7 or newer). It is the same web app with the same local proxy as the desktop
build, so Claude, web search, image upload and sync work the same way.

## Install

1. Get the `.apk` from the [Releases page](https://github.com/ShiftingTheShadows/inkling/releases),
   or from the `inkling-android` artifact of an *Android build* run in the Actions tab.
2. Open it on the phone. Android asks you to allow installs from the app you opened it
   with; allow it, then tap **Install**.

## Updates

The app checks the latest GitHub release at launch and every six hours. When that release
has a newer APK it downloads it and asks to install; **Settings → Data → About** has a
**CHECK FOR UPDATES** button too. You always confirm the install yourself, and the first
time Android also asks you to let Inkling install apps.

Android only installs an update signed with the same key as the installed app. A
`-debug.apk` gets a new throwaway key on every build, so it can never be updated:
export a backup, uninstall it, then install a release-signed one.

## Signing key (once)

Keep the key file and its password somewhere safe. If you lose them, the next version
cannot update the installed app.

```
openssl req -x509 -newkey rsa:4096 -sha256 -days 10000 -nodes -subj "/CN=Inkling" -keyout key.pem -out cert.pem
openssl pkcs12 -export -inkey key.pem -in cert.pem -name inkling -out inkling.p12
rm key.pem cert.pem
base64 -w0 inkling.p12 > inkling.p12.base64
```

The second command asks you to choose a password. Then on GitHub, under
**Settings → Secrets and variables → Actions → New repository secret**, add:

| Name | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | the contents of `inkling.p12.base64` |
| `ANDROID_KEYSTORE_PASSWORD` | the password you chose |

Delete `inkling.p12.base64` afterwards. Never commit `inkling.p12`.

## Releasing

Set the same new version in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` (and its
entry in `Cargo.lock`) and `desktop/package.json`, commit, then push the matching tag
(`v0.3.0`). The *Android build* workflow attaches `Inkling-<version>-arm64.apk` to that
release. The app looks only at the latest release, so each release needs its APK.

## Building locally

Needs the Android SDK and NDK, JDK 17 and the `aarch64-linux-android` Rust target; the
steps are the ones in `.github/workflows/android.yml`.
