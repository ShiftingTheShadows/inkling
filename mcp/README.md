# Inkling MCP server

Manage Inkling characters, personas, chats, folders and scripts from a Claude conversation.

## How it works

Inkling stores everything in browser IndexedDB, which nothing outside the tab can reach. The bridge is the Railway sync backend in `../server`:

```
Claude  ──►  inkling-mcp  ──►  /api/sync  ──►  Postgres
                                                  │
Inkling tab  ◄── pull + reload ◄── polls /api/sync/meta every 60s
```

So a character created here shows up in the app within about a minute, or immediately if you hit **Sync now** in Settings.

## Setup

Requires Node 18+, the sync server deployed, and Railway sync enabled in the app.

1. `npm install` in this directory.

2. Get the **absolute path** to `index.js` — the commands below need the full path for your own machine, not a relative one. From this directory:
   - macOS / Linux: `echo "$(pwd)/index.js"`
   - Windows PowerShell: `Resolve-Path index.js`

   You'll get something like `/home/you/inkling/mcp/index.js` or `C:\Users\you\inkling\mcp\index.js`. Use **that** path wherever the examples below say `<ABS_PATH>/index.js`.

3. Register the server, substituting your own path and your values from **Settings → Sync → Railway**:

```bash
claude mcp add inkling -s user \
  -e INKLING_SYNC_URL=https://your-app.up.railway.app \
  -e INKLING_SYNC_TOKEN=your-sync-token \
  -e INKLING_SYNC_PASSPHRASE=your-sync-passphrase \
  -- node <ABS_PATH>/index.js
```

The token and passphrase are stored in your Claude config in plaintext. Together they grant full read and write access to your entire backup — treat them like passwords and never commit them.

For **Claude Desktop**, add it to `claude_desktop_config.json` instead (use the same absolute path; on Windows, escape each backslash as `\\`):

```json
"inkling": {
  "command": "node",
  "args": ["<ABS_PATH>/index.js"],
  "env": {
    "INKLING_SYNC_URL": "https://your-app.up.railway.app",
    "INKLING_SYNC_TOKEN": "your-sync-token",
    "INKLING_SYNC_PASSPHRASE": "your-sync-passphrase"
  }
}
```

> Instead of putting the URL and token in every client's config, you can drop them once in `~/.inkling-mcp.json` as `{ "url": "...", "token": "...", "passphrase": "..." }` — the server reads that file when the env vars aren't set.

### Encrypted backups

If Railway sync is end-to-end encrypted (Settings → Sync → passphrase), the server holds only ciphertext and the bridge needs the same passphrase to read or write it. Give it `INKLING_SYNC_PASSPHRASE` (or `"passphrase"` in `~/.inkling-mcp.json`) and restart the MCP server.

Unlocking in the browser does not help here: the derived key lives in that tab's memory and is never sent anywhere, so the MCP process has to derive its own key from the passphrase. Without one it refuses rather than overwriting the encrypted backup with plaintext. A wrong passphrase fails to decrypt and says so; the backup is untouched.

On the Microsoft Store (MSIX) build of Claude Desktop, that file is **not** in `%APPDATA%\Claude`. A stale copy often lingers there and editing it does nothing. The live one is:

```
%LOCALAPPDATA%\Packages\Claude_<id>\LocalCache\Roaming\Claude\claude_desktop_config.json
```

Fully quit Claude Desktop from the tray and relaunch — it reads the config only at startup.

3. Redeploy the sync server. This MCP server needs the `revision` column added in `server/index.js`; an older deployment will reject writes with a 400.

## Remote connector (phone / claude.ai)

The stdio server only works where Claude can launch a local process, so it's desktop-only. `http.js` serves the same tools over Streamable HTTP, which is what claude.ai custom connectors (and therefore the Claude mobile apps) use.

```
Claude app (phone) ──► https://<mcp-host>/mcp/<secret> ──► http.js ──► sync server ──► Postgres
```

**Deploy it as a second Railway service** in the same project as the sync server:

1. **New → GitHub repo** (this repo). Under **Settings → Root Directory** set `mcp`, and **Settings → Deploy → Start Command** to `npm run http`.
2. Variables:
   - `INKLING_SYNC_URL`: your sync server URL (can be its private Railway URL)
   - `INKLING_SYNC_TOKEN`: your sync token
   - `INKLING_MCP_SECRET`: a new random string, 24+ chars: `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`
   - `INKLING_MCP_ALLOWED_HOSTS` (optional, comma separated): extra hostnames the server should answer on. `RAILWAY_PUBLIC_DOMAIN` and `VERCEL_URL` are picked up automatically.
3. **Settings → Networking → Generate Domain.**
4. In Claude (web or app): **Settings → Connectors → Add custom connector**, URL `https://<your-domain>/mcp/<INKLING_MCP_SECRET>`. Connectors added on the web show up on mobile.

The URL is the credential: claude.ai connectors can't send auth headers, so anyone with it has full read/write on your backup. It is a separate secret from the sync token on purpose, so it can be rotated (change the variable, re-add the connector) without touching sync. Wrong or missing secrets get a plain 404. Don't paste the URL anywhere public.

Local run: `INKLING_MCP_SECRET=... INKLING_SYNC_URL=... INKLING_SYNC_TOKEN=... npm run http` (port `PORT`, default 3001).

The HTTP transport only answers requests whose `Host` is loopback (`localhost`, `127.0.0.1`, `[::1]`) or listed in `INKLING_MCP_ALLOWED_HOSTS` / the platform's own domain. Anything else gets `403 host not allowed`, and a browser `Origin` that is neither same-origin nor loopback is refused too. That blocks DNS rebinding — a page on the internet pointing its own domain at `127.0.0.1` — while leaving the MCP client, curl and local development working, since none of those send a foreign Host or Origin.

## Tools

| Tool | What it does |
|---|---|
| `inkling_status` | Connection check plus counts. Start here if something misbehaves. |
| `inkling_list_characters` | All bots — id, name, tags, message count. Optional `search`. |
| `inkling_get_character` | One bot. Avatar omitted unless `include_avatar: true`; pass `fields` (camelCase or snake_case) to return only the parts you need. |
| `inkling_create_character` | New bot. Needs `name` and `first_message`. |
| `inkling_update_character` | Patch fields; anything you don't pass is left alone. |
| `inkling_delete_character` | Deletes the bot **and its chat history**. Requires `confirm: true`. |
| `inkling_list_personas` / `create` / `update` / `delete` | User personas. The last persona can't be deleted; deleting the active one switches to another. |
| `inkling_get_chat` | Read a character's messages, paged from the end (`limit`, `offset`). |
| `inkling_add_message` | Append a `user` or `assistant` message to a chat. |
| `inkling_update_message` | Rewrite one message in place, by id or 0-based index. Nothing else in the chat moves. |
| `inkling_delete_message` | Delete one message by id or 0-based index. Requires `confirm: true`. |
| `inkling_clear_chat` | Empty a chat, keep the character. Requires `confirm: true`. |
| `inkling_list_folders` / `create_folder` / `delete_folder` | Nestable character folders; the listing is a tree with characters, subtree totals and unfiled names. Deleting moves contents up a level. |
| `inkling_update_folder` | Rename, recolor or re-parent a folder. Refuses to move a folder into itself or its subfolders. |
| `inkling_move_character` / `inkling_move_characters` | Put one or many characters in a folder (`folder: ""` = top level). Bulk is all-or-nothing. |
| `inkling_list_scripts` / `get_script` / `create_script` / `add_script_entry` | Lorebook scripts and their keyword entries. Advanced (JS) scripts are not editable here. |
| `inkling_update_script` / `inkling_delete_script` | Change a script's name, description, enabled flag or scope (`global` / `characters`). Delete removes all its entries and requires `confirm: true`. |
| `inkling_update_script_entry` / `inkling_delete_script_entry` | Edit or remove one lorebook entry, addressed by id or name. Delete requires `confirm: true`. |

Characters can be addressed by id or by name. An ambiguous name is an error rather than a guess.

## Why writes use a revision

The backend stores the whole backup as one JSON blob per token. A write is therefore never "insert a character" — it is "replace everything". A write built from a stale read would roll back any chat saved from the browser in between.

Every mutating tool does read → apply → write, sending the revision it read. If the blob changed in between the server returns 409 and the tool replays against fresh data. `test/run.js` covers this: it forces an external write mid-flight and asserts both changes survive.

## Tests

```bash
npm test
```

Runs the real MCP server over stdio and Streamable HTTP against an in-memory fake of the sync backend — no Postgres, no credentials, nothing touches your real data.
