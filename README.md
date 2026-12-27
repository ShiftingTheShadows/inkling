# Inkling

A self-hosted, single-page AI roleplay chat client: characters, group chats, personas,
lorebooks, and a bunch of quality-of-life stuff, that runs in your browser or as a Linux
desktop app. Everything lives in IndexedDB on your device; nothing is stored on a server
unless you explicitly set up sync.

There's no product pitch here. This is a personal project, built and iterated on for
one person's own use, made public because there was no reason not to. If you found it,
poke around, fork it, steal whatever's useful. No support is promised.

## Features

- **Characters & group chats**: SillyTavern-compatible character cards (JSON and PNG
  card import/export), alternate greetings, example dialogues, per-character avatars.
- **Personas**: switch who *you* are mid-conversation.
- **Lorebook / Scripts**: keyword-triggered world info injected into context, with
  probability, depth, and grouping controls.
- **Character folders**: nestable, with colors.
- **Buddy**: a separate personal chatbot with its own chats, memories and web search,
  nothing shared with the roleplay side.
- **Web search**: optional, through your model's built-in search, Tavily, Brave, or keyless
  DuckDuckGo.
- **Local models**: an Ollama manager to list, pull and delete models.
- **Dialogue box**: Undertale / Deltarune style textbox.
- **AI Assist**: write-for-me, enhance draft, continue, and impersonate, powered by
  the same model you're chatting with.
- **Multiple providers**: the built-in Claude proxy (`api/anthropic.js`), OpenRouter,
  UncensoredLabs, or any local/self-hosted OpenAI-compatible endpoint (Ollama, LM Studio, etc).
- **Theming**: a dozen built-in themes, plus a custom background image (animated GIFs
  supported) and raw CSS injection for anything the built-in themes don't cover.
- **Sync**: back up and restore everything (characters, chats, personas, lorebook,
  settings) via a private GitHub Gist, or your own Railway-hosted sync server. See
  [`server/README.md`](server/README.md) for the Railway option.
- **MCP**: let Claude Code / Claude Desktop / Cursor create and edit characters from chat. The in-app
  **Connect Claude (MCP)** guide (Sync → Railway, or Ctrl+K) generates the config; details in
  [`mcp/README.md`](mcp/README.md). A remote HTTP mode lets the Claude phone app use it too.
- **PWA**: installable, works offline for anything already loaded.
- **Phone UI**: a dedicated mobile shell for the Android app and phone-sized browsers — bottom tabs, full-screen chats, and sheets — while desktop keeps its own layout.
- **In-app changelog**: pops up after an update so you don't have to go digging
  through commit history to remember what changed.

## Architecture

There's no framework build step for development. `index.html` loads React and Babel
Standalone from a CDN and transpiles the `src/*.jsx` files live in the browser, so you
can just open `index.html` and start editing.

```
index.html          - page shell + all CSS (themes, layout, components)
src/hmm-utils.jsx    - storage (IndexedDB), AI calls, macros, sync, card import/export
src/hmm-app.jsx      - root app: routing between chat/settings/modals, theme application
src/hmm-sidebar.jsx  - character list sidebar
src/hmm-chat.jsx     - chat view: messages, streaming, composer, group chat logic
src/hmm-modals.jsx   - the big modals (settings, character editor, import, sync, lorebook…)
src/hmm-search.jsx   - model-driven web search
src/hmm-folders.jsx  - character folders page
src/hmm-textbox.jsx  - Undertale / Deltarune dialogue box
src/hmm-buddy.jsx    - Buddy, the separate personal chatbot
src/hmm-mobile.jsx   - phone shell: bottom tabs, stacked views, sheets
src/hmm-local.jsx    - local models (Ollama) manager
src/hmm-mcp.jsx      - in-app MCP connection guide
api/anthropic.js     - Vercel edge function: thin streaming proxy to api.anthropic.com
api/search.js        - web search and page reader
api/imgupload.js     - image upload proxy
server/              - optional standalone sync server (Express + Postgres) for Railway
mcp/                 - MCP server (stdio and HTTP) on top of the Railway sync backend
desktop/             - Electron desktop app
src-tauri/           - Tauri desktop app (Rust)
packaging/arch/      - PKGBUILD for the Tauri build
test/                - `npm test`
build.mjs            - production build: esbuild-transpiles src/*.jsx into dist/, strips Babel
```

For production, `npm run build` runs esbuild once at deploy time instead of shipping
Babel and re-transpiling all that JSX in every visitor's browser. The dev workflow
(opening `index.html` directly) is unaffected.

## Linux desktop app

There are two desktop builds of the same web app: **Electron** (what's on the Releases
page) and **Tauri** (smaller native window on the system's WebKitGTK; see below). They keep
separate data, so move between them with *Export Backup* or sync.

### Electron

It bundles everything it needs, works
offline, and runs the `api/` functions locally, so Claude, web search and image upload work
without any hosting. Your data lives in the app's own profile (`~/.config/Inkling`).

**Download:** grab the AppImage or `.deb` from the Releases page (built by the
*Linux desktop build* workflow — push a `v*` tag, or run it by hand from the Actions tab).
The AppImage updates itself: it checks the Releases page on launch and every six
hours, downloads the new image, and offers *Restart & Install*. *Help → Check for
Updates…* runs a check on demand. `.deb` and `.tar.gz` installs update by hand.

```
chmod +x Inkling-*.AppImage && ./Inkling-*.AppImage     # AppImage
sudo apt install ./Inkling-*.deb                         # Debian / Ubuntu
```

**Build it yourself:**

```
npm install                    # repo root (web build)
cd desktop && npm install
npm start                      # build + launch
npm run dist                   # AppImage + deb + tar.gz into desktop/release/
```

It serves on `127.0.0.1:47831` (override with `INKLING_PORT`). Keep that port stable: saved
data is tied to it.

**If the AppImage prints `dlopen(): error loading libfuse.so.2` and no window opens**, the
distro has no FUSE 2 — Ubuntu 22.04 and newer and Debian 12 ship it without one, and the
AppImage cannot mount itself without it. Either install it (`sudo apt install libfuse2t64` on
24.04+, `sudo apt install libfuse2` on older releases), or run the AppImage without FUSE:

```
./Inkling-*.AppImage --appimage-extract-and-run
```

The `.deb` and `.tar.gz` from the same release need no FUSE at all.

### Tauri

A Rust port in `src-tauri/`, using the system `webkit2gtk-4.1` instead of a bundled
Chromium. There is no Tauri download on the Releases page yet. On Arch, build and install it
from a checkout:

```
cd packaging/arch && makepkg -si
```

The *Tauri desktop build* workflow builds a signed `.deb` and AppImage (run it by hand or
push a `v*` tag). It needs the updater signing key set up first; the steps are at the top of
`.github/workflows/desktop-tauri.yml`. It uses the same port and `INKLING_PORT` override as
the Electron app.

## Android app

An arm64 APK built from `src-tauri/`, which updates itself from GitHub Releases (you
confirm each install). Install, signing and release steps are in
[docs/ANDROID.md](docs/ANDROID.md).

## Running it

```
npm install
npm run build   # writes dist/, what actually gets deployed
npm test
npm run lint
```

Or just open `index.html` directly in a browser for local dev (no build step needed).

Deployed on [Vercel](https://vercel.com). `vercel.json` points the build command at
`npm run build` and serves `dist/`. `api/anthropic.js` runs as a Vercel Edge Function.

## Data & privacy

Characters, chats, and settings are stored client-side in IndexedDB. Things leave your
device when you generate content (your chosen AI provider), use web search (the search
backend and the pages it reads), upload an image (your image host), or configure sync (Gist
or Railway). Backups are plain JSON; there is no sync encryption.

What's in a backup depends on where it goes:

| Backup | API keys | Custom jailbreak/system prompt |
|---|---|---|
| Exported JSON file | never | never |
| GitHub Gist sync | never | never |
| Railway sync | **yes, in plain text, by default** | never |

**Railway sync carries your keys.** Search and image-host keys (Tavily, Brave, imgbb /
freeimage) and provider keys (Anthropic, OpenRouter, local and so on) go to your sync server
unencrypted, so anyone or anything with your sync token can read them, MCP agents included.
To stop a device sending them, untick the boxes under **Sync API keys** on the Railway tab.
That doesn't remove keys already on the server, because later pushes carry them forward. If
your token ever leaks, revoke the keys at the provider.

## Credits

- Built with [React](https://react.dev) and [esbuild](https://esbuild.github.io).
- Character card format compatible with [SillyTavern](https://github.com/SillyTavern/SillyTavern)'s `chara_card_v2` spec.
- Image hosting for greeting images via [freeimage.host](https://freeimage.host) by default, or [imgbb](https://imgbb.com) / your own public upload endpoint (Settings → Integrations).
- AI generation via [Anthropic's Claude API](https://www.anthropic.com), [OpenRouter](https://openrouter.ai), or any OpenAI-compatible endpoint you point it at.
- Hosted on [Vercel](https://vercel.com); optional sync backend on [Railway](https://railway.app).

Not affiliated with, endorsed by, or sponsored by Anthropic, SillyTavern, freeimage.host,
Vercel, or Railway, just a hobby project that uses their public APIs/services.

## License

[MIT](LICENSE): do whatever you want with it, no warranty, no liability. See
[`LICENSE`](LICENSE) for the legal text nobody's going to enforce.
