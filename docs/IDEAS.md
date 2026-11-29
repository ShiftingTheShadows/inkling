# Inkling — improvement backlog

A catalogue of follow-ups brainstormed against the current code, then ranked at the
bottom from most to least necessary. Items are numbered so the ranking can refer to
them without restating them.

Effort tags: **S** ≈ under an hour, **M** ≈ an afternoon, **L** ≈ a day or more.

> **Status:** D24, D27, A3, F35, D25, A4, A1, A2, A5, A6, A7, B9, B10, B11, B12,
> A8, B13, B14, B15, B16, B17, B18, C19, C20, C21, C22, C23, D26, D28, D29, D30, E31, E32, E33, E34,
> F36, F37, F38, F39, F40, F41, F42, F43 and F44 are implemented, and the follow-up batch G
> below is implemented in full (G1–G19) — see
> [plans/2026-11-17-data-safety-three.md](superpowers/plans/2026-11-17-data-safety-three.md).
> G11 was re-verified afterwards against a history that is not uniform-height (images, long
> paragraphs, code blocks, system notes) and now reserves attached-image size, corrects late
> image loads and jumps in one step; the gaps that remain are listed at the end of the priority
> section.
> D29's three product decisions were answered before it was built; the chosen paths are
> recorded in its entry, so they are not open questions.

---

## A. Providers & keys

`settings.provider` is `claude | openrouter | local | custom`; everything non-Claude
funnels through one OpenAI-compatible branch using a single shared
`localEndpoint` / `localApiKey` / `localModel` (`src/hmm-modals.jsx`, `callAI` in
`src/hmm-utils.jsx`).

- **A1 — done.** **Per-provider profiles, not one global trio.** Switching OpenRouter → Ollama
  → back currently makes you retype URL, key and model each time, and `provider` +
  endpoint *do* sync across devices, so a phone ends up pointed at `localhost:11434`.
  Store `providers[<id>] = { endpoint, key, model, extra }` with an active pointer. *(M)*
- **A2 — done.** **Preset picker instead of "custom".** Same code path, pre-filled base URLs +
  key hints + model lists: OpenAI, Google Gemini (OpenAI-compat endpoint), Groq,
  DeepSeek, Mistral, xAI, Together, Cerebras, Fireworks, LM Studio, llama.cpp, vLLM,
  plus "other". *(S)*
- **A3 — done.** **"Test connection" button** in Settings — a 1-token request reporting auth
  error vs bad model vs unreachable endpoint. Today the only way to learn a key is wrong
  is to send a message and get `*Provider error…*` saved into the transcript as a fake
  assistant message. *(S)*
- **A4 — done.** **Kill the dead config.** `openrouterKey` / `openrouterModel` exist in the
  settings defaults but the UI writes `localApiKey` / `localModel` for OpenRouter. *(S)*
- **A5 — done.** **Live model lists.** `OPENROUTER_MODELS` is 11 hardcoded slugs "verified
  2026-10" that will rot; OpenRouter's `/api/v1/models` is public. Ollama's `/api/tags`
  is already consumed. Show context length and rough price per model. *(S/M)*
- **A6 — done.** **Provider feature parity.** The request body is `model, messages, temperature,
  max_tokens, top_p, stream`. Missing the things roleplay wants: **stop sequences**
  (`\n{{user}}:`), presence/frequency penalty, `top_k`, seed, and **Anthropic prompt
  caching** (`cache_control` on system prompt + lorebook) — a real cost and latency win
  on long contexts. *(M)*
- **A7 — done.** **Per-task model override.** Assists, summarizer and character generation all
  use the chat model; a cheap "utility model" (Haiku / a local model) saves money. *(S)*
- **A8 — done.** **Usage honesty.** The `~tkns` meter reads the provider-reported input+output
  of the latest reply (Anthropic's cache-read/creation tokens included) and shows no `~` when
  the number is exact; endpoints that report nothing still fall back to a 4-chars-per-token
  estimate. The denominator is the model's real window — Settings → Context window, then the
  cached live OpenRouter catalogue, then known model families, then 16k — so the meter and
  auto-summarize fire at the same real percentage. *(S)*

## B. Chat & composer QOL

- **B9 — done.** **Per-chat persona.** Active persona is global (`src/hmm-app.jsx`); playing two
  characters means switching manually. Remember a persona per character with a "global"
  default. *(S)*
- **B10 — done.** **Auto-summarize at a threshold.** `summarizeContext` is manual (min 8
  messages); trigger at ~75% of context and show a collapsible "earlier context
  summarized" marker. *(M)*
- **B11 — done.** **Retry / error handling.** No backoff on 429/5xx, no timeout when a provider
  stalls, and errors become chat content. Keep the bubble as an error state with
  **Retry** and **Switch provider**. *(S/M)*
- **B12 — done.** **Message search upgrade.** Ctrl+F filters the current chat only; add match
  count, prev/next jump, and palette-wide full-text search across chats and lorebook
  entries. *(M)*
- **B13 — done.** **Swipe on user messages** too, and **edit-in-place** without resending
  (currently edit resends and truncates). *(M)*
- **B14 — done.** **Continue without a user turn** for solo characters — a CONTINUE action
  in the composer streams the next assistant beat with a "continue the scene" instruction and
  no invented user message, through the normal abort/error/retry path. *(S)*
- **B15 — done.** **Multi-member group turns** — a per-group DIRECTOR toggle hands speaker
  choice to the cheap utility model (which sees the last ten lines and is told who just spoke);
  an unusable answer, an unavailable model or a single-member group falls back to the normal
  mention-then-rotation rule, so a turn can never stall. A REPLIES PER TURN setting of 1–3 makes
  that many members answer in sequence, each seeing the replies before it. Both live on the group
  record (so they sync) and are editable from the chat menu and the group editor; manual SPEAK
  buttons remain single replies. *(M)*
- **B16 — done.** **Clipboard paste + drag-drop images** into the composer (file picker only
  today), multiple images per message, `capture` on the mobile input for camera. *(S)*
- **B17 — done.** **Timestamps / separators toggle.** A Settings → Appearance checkbox
  (`showTimestamps`, on by default and synced) hides every message time while keeping the
  transcript readable. *(S)*
- **B18 — done.** **Chat export** — the chat menu exports this one log as Markdown, JSON
  (`inkling-chat-v1`) or a self-contained HTML page, all from one shared row model that names
  speakers and notes attached images. *(S)*

## C. Textbox / Undertale mode

- **C19 — done.** **Present mode.** The component's own comment says it's built so "the later
  fullscreen present mode can reuse it unchanged"; that mode doesn't exist yet.
  Fullscreen, hidden chrome, bigger box, click/space to advance. *(M)*
- **C20 — done.** **Click-to-advance and number keys 1–8 for choices** — clicking the box only
  skips typing; advancing pages needs the ▼ button. *(S)*
- **C21 — done.** **User font upload** — Settings → Appearance → Textbox Font accepts TTF, OTF,
  WOFF or WOFF2 up to 2 MB, identified by file signature rather than extension (a renamed HTML
  file is refused with the reason), applied immediately via an injected `@font-face` and
  `--tbx-font`, restored before first render on reload, and resettable to the bundled
  Determination Mono. The file is stored in IndexedDB as a device-local asset and is deliberately
  absent from the sync payload and exported backups, so another device re-uploads its own; a
  proportional font warns (measured `i` vs `W`) instead of blocking, because the textbox only
  needs monospace for alignment. *(S)*
- **C22 — done.** **Per-character blip volume / on-off.** The character editor's Textbox tab
  gains a BLIP SOUND choice — follow the global Settings switch, always on, or muted — and a
  BLIP VOLUME slider from 0–100% (0% is a mute), both stored on the character record so they
  sync and appear in backups. The typing path resolves them once per character
  (`blipForCharacter`), scales the synthesized blip's gain, and leaves the existing global
  switch as the default, so a character with no override sounds exactly as before. *(S)*
- **C23 — done.** **Auto-advance pages.** A Settings → Appearance checkbox
  (`textboxAutoAdvance`, off by default) makes the newest textbox turn its own pages: it types,
  waits two seconds, then shows the next page, repeating until the last one. Historical replies
  stay still, a streaming reply waits until the stream ends, and any manual page turn (clicking
  the box, ▼ or ◀ BACK) stops auto-advance for that message so the reader keeps control. *(S)*

## D. Data safety & sync

- **D24 — done.** **Surface write failures.** `__idbPut` failure is only a `console.warn`; a
  quota error silently loses data. Toast plus a "storage full, export now" banner. *(S)*
- **D25 — done.** **Headless auto-backup** — automatic local snapshot before destructive ops
  (delete character, clear chat, import backup), plus a rolling restore point. *(M)*
- **D26 — done.** **Trash bin** — deleting a character (with its chat and history) or clearing
  a chat parks a copy in `hmm_trash` for 30 days; Settings → Storage lists each entry with
  RESTORE and EMPTY TRASH, and expired entries are purged on launch. *(M)*
- **D27 — done.** **Merge, don't replace.** `restorePayload` overwrites the characters array
  wholesale, so pulling or importing a backup discards local-only characters. Offer
  merge-by-id (replace / keep both / skip). *(M)*
- **D28 — done.** **Revision CAS on the browser path.** The server supports `expectedRevision`
  (built for MCP) but the browser omits it and keeps last-write-wins, and a pull triggers
  a full `location.reload()`. Send the revision and prompt "remote changed — keep mine /
  take theirs". *(M)*
- **D29 — done.** **End-to-end encrypt the sync blob** — the Railway backup is stored server-side
  as an AES-GCM envelope (PBKDF2-SHA256, per-key salt, fresh IV) keyed by a separate passphrase
  the server never sees, unlocked once per device and optionally remembered. Enabling encrypts
  and replaces the plaintext revision; a locked device refuses to push plaintext and an
  unencrypted client refuses to overwrite an encrypted backup (checked via the `encrypted` meta
  flag); MCP refuses ciphertext instead of writing through it; changing the passphrase
  re-encrypts and uploads before committing the new key, and a forgotten passphrase is
  unrecoverable. Gist sync is unchanged and the UI says so. *(M/L)*
  - **Decisions (answered, implemented):** a separate passphrase unlocked once per device with
    optional remember; enabling encrypts and replaces the stored plaintext immediately; changing
    the passphrase re-encrypts and uploads first, with no recovery path.
  - **Operational note:** the `/api/sync/meta` `encrypted` flag only takes effect once the
    `server/` service is redeployed. Until then pulls still detect and decrypt encrypted blobs,
    but the pre-push guard cannot see that a backup is encrypted.
- **D30 — done.** **Server hardening** — rate-limit `/api/sync` and `/api/sync/meta` (token
  guessing is unthrottled, minimum length 8), tighten CORS, add a purge path. *(S)*

## E. MCP

- **E31 — done.** **`inkling_search_messages`** — full-text across every chat; the most obviously
  missing tool for "what did we say about X".
- **E32 — done.** **`inkling_export_character`** — an MCP tool returning a `chara_card_v2`
  object (avatar data excluded) so a character can move between installs without a browser
  round-trip.
- **E33 — done.** **Smaller MCP edits and reads.** `inkling_update_message` and
  `inkling_delete_message` change or remove one message by id or 0-based index without touching
  the rest of the chat (delete requires `confirm:true`); `inkling_list_folders` returns a real
  nested tree with each folder's characters, subtree totals and the unfiled characters;
  `inkling_get_character` takes `fields` (camelCase or snake_case) and returns only those values
  plus id and name, refusing an unknown name with the valid list. *(M)*
- **E34 — done.** **Read-only mode** — an env flag exposing only read tools.

## F. Smaller fixes noticed while reading

- **F35 — done.** Status bar shows `settings.model` even when the provider is OpenRouter/local —
  misleading. *(S)*
- **F36 — done.** **Sidebar without chat reads.** A one-line chat summary (count, cleaned
  preview, last speaker and timestamp) is written to `hmm_chat_meta` whenever a chat is saved,
  and the character list builds its rows from that single map instead of calling `S.chat(id)`
  per row. Opening or re-rendering the sidebar therefore costs one metadata read no matter how
  many characters or messages exist; message bodies are read only when a chat opens. The map is
  derived state, excluded from the sync payload, backfilled on the next boot for existing
  chats, and dropped when a character is deleted. *(S)*
- **F37 — done.** **Alphabetical sidebar sort.** The sidebar's order row adds **A→Z**, sorting
  case-insensitively by character name (equal names keep their existing order). The choice is
  stored as `settings.sidebarSort` alongside ALL, ★ FAV and RECENT, so it is still selected
  after a reload and travels with synced settings; search, tag filters, favourites and the F36
  metadata-based rows are all applied unchanged around it. *(S)*
- **F38 — done.** No linter; `test/hooks-check.mjs` exists specifically to catch what
  `eslint-plugin-react-hooks` would find statically. *(S/M)*
- **F39 — done.** CI only builds the desktop app — no workflow for `npm test` + `npm run build`.
  *(S)*
- **F40 — done.** **Page reading, keyless search and DNS-rebinding hardening.**
  `api/search.js` still reads plain HTML directly, but a `text/html` page that yields less than
  400 characters of prose (an empty SPA shell) is re-read through `r.jina.ai`, which renders
  JavaScript; a reader refusal (its anonymous tier can answer with a JSON error) falls back to
  the direct text and never leaks that JSON as page content. The reply now says which path was
  used (`reader: 'html' | 'jina'`). Keyless search tries DuckDuckGo's HTML endpoint and, when it
  blocks or returns nothing, falls back to Jina's keyless reader search (`s.jina.ai`), parsing
  its links into results — no API key involved in either step. Outbound page reads resolve the
  hostname over DNS-over-HTTPS and refuse any answer in loopback, private, link-local, CGNAT,
  benchmarking or multicast space (v4 and v6), re-check every redirect hop, and fail closed when
  the address cannot be verified, so a hostname that looks public but resolves to
  `127.0.0.1` or `169.254.169.254` is never fetched. The remote MCP server (`mcp/http.js`)
  additionally answers only loopback or operator-listed hosts and refuses a foreign browser
  `Origin`, which blocks DNS rebinding against the local connector while leaving the MCP client,
  curl and local/preview development unaffected. *(M)*
- **F41 — done.** **Configurable image host.** Greeting-image uploads no longer assume
  freeimage.host: Settings → Integrations has an IMAGE HOST picker (FREEIMAGE.HOST, IMGBB,
  CUSTOM) and, for CUSTOM, a URL field. `freeimage` stays the default and an unconfigured
  install sends the same request it always did (same URL, `source` file field, `format=json`).
  imgbb posts the file as `image` to `api.imgbb.com` with its own key. The custom host receives
  multipart `file` (plus `key` when one is set) at your own public URL, and the public link is
  read from its `url`, `data.url`, `link`/`href`, or a bare plain-text URL — enough for a
  self-hosted uploader or an S3/R2 worker. The custom URL goes through the same public-address
  gate as page reads (`safeUrl` + DNS resolution, refusing loopback, private, link-local, CGNAT
  and multicast answers, v4 and v6), so a synced settings blob cannot turn the upload proxy into
  a request to your own network; a URL whose address cannot be verified is refused rather than
  fetched. *(M)*
- **F42 — done.** **Lazy chat loading.** Boot no longer pulls every chat and saved
  session into memory. It keeps the small records (characters, settings, folders, personas,
  scripts, the chat-summary map) synchronous and remembers which characters have a chat on disk;
  `S.loadChats(id)` reads one character's chat + session history from IndexedDB when that
  character is opened, and `S.loadAllChats()` does the full read for the few paths that genuinely
  need every conversation (sync push, backup export, auto snapshot, command-palette deep search,
  restore/merge). The sidebar and welcome screen still show per-character message counts and
  previews without loading anything, because both read the F36 summary map. A save is refused if
  the chat exists on disk but has not been loaded, so a view that mounted too early cannot
  overwrite a real history with an empty one; restoring a backup marks the incoming chats loaded
  and writes them deliberately. Measured with the same store before and after: the old boot held
  6 keys and 18 message/session entries in memory, the new boot holds 3 keys and no message
  bodies, deferring both characters until one is opened. **Avatars are Blobs at rest.**
  `hmm_chars` and `hmm_personas` hold base64 data URLs in memory only: every write converts each
  `data:` avatar to a Blob in IndexedDB (about a quarter less stored data for the same bytes), and
  boot converts them back before the first render. Everything that consumes an avatar —
  `<img src>`, the gist/Railway payload, the encrypted envelope, the PNG card export — still sees
  the exact original base64 string, so the wire formats are byte-identical. An existing base64
  record is rewritten once at boot, remote-URL and empty avatars pass through untouched, a
  malformed data URL is left alone rather than corrupted, and the no-IndexedDB fallback keeps
  base64 because its JSON copy would flatten a Blob. Trashed characters and the automatic snapshot
  still carry base64 (they are JSON restore points, written back through `saveChars`). *(M)*
- **F43 — done.** **Stale deploy comments.** `build.mjs` said Netlify published `dist/`
  and the Claude call site said a Netlify function hosted the API, while the project deploys on
  Vercel (`vercel.json` runs `npm run build` into `dist/`; `.github/workflows/web.yml`). Both
  comments now name Vercel and the actual function path, and `test/repo.test.js` fails if the
  Netlify claim comes back. Comments only — no runtime behavior changed. *(S)*
- **F44 — done.** **Modal dialog semantics** — every modal is `role="dialog"` + `aria-modal`,
  labelled from its title, moves focus inside, traps Tab and restores focus on close; icon-only
  buttons take `aria-label` from their tooltip. *(M)*

## G. Assist & UI follow-ups

Batch G is a fresh ranked pass written after everything above shipped. G1 was taken
first because the composer was the last place the app could silently replace text the
user had typed.

- **G1 — done.** **Assist review sheet — accept, retry, keep original.** Write for me,
  Enhance and Impersonate used to end with → into the composer, so a generated line
  replaced the draft and a second run stacked style onto already-generated text. Every
  generated draft now opens a review sheet above the composer showing the proposed text,
  **Accept** (⌘/Ctrl+Enter) to keep it, **Try again** to generate another version (the last
  three are kept, switchable with ‹ ›, newest selected), and **Keep original** / Escape / × to
  close the sheet with the draft untouched. Retrying reuses the same mode, length and
  direction, and a fresh request starts a new review. Editing the composer while a review
  is open dismisses it, sending clears it, and switching characters clears it, so a stale
  suggestion cannot land in the wrong chat. `continue` is unchanged: it extends the
  character's last message (through plan-vs-question logic and branches), not the
  composer, so there is nothing to review. State lives in three pure helpers
  (`assistReviewNext`, `assistReviewText`, `assistReviewCycle`) and the behavior is
  guarded by `test/assist.test.js`. *(M)*
- **G2 — done.** **Selection-scoped rewrite.** Enhance used to resend the whole composer, so
  tightening one line meant rewriting everything around it. With text selected, Enhance now
  sends only that fragment and asks for a drop-in replacement; **Accept** splices it back over
  the same span, so the rest of the draft is untouched and the caret lands right after the new
  text. Selection edges are trimmed first, so stray spaces around the quote survive. The
  options popover gained four tone presets — more descriptive, plainer, dialogue only, shorten
  — which stack with whatever direction you type and are reused by **Try again**, and the
  review sheet labels the result ENHANCED FRAGMENT with a REPLACE FRAGMENT action to make it
  clear the rest of the message stays. With nothing selected, Enhance behaves exactly as
  before: the whole draft is enhanced. The span logic lives in four pure helpers
  (`assistScopeFromDraft`, `assistScopeSplice`, `assistTonePresets`, `assistToneHint`) in a
  marked region of `hmm-utils.jsx`, guarded by `test/assist-scope.test.js`. *(S)*
- **G3 — done.** **Group-aware continue.** Continue built its prompt from the character in
  hand, which in a group is the group record — a pseudo-character with a name and a member
  list but no personality, scenario or example dialogue — so a continuation came back flat and
  was attributed to the group. In a group it now resolves the member who wrote the line being
  continued from that message's `charId`, builds the system prompt from that member's own
  fields plus the existing group scene block, and sends history through the same name-prefixed
  transcript normal group replies use, so the model can still tell the speakers apart. The
  continuation is appended to the same message through its branch list as before, so the
  pre-continuation version stays one swipe away, and the toast names the member. A line with
  no member voice — a narrator turn, or someone who has since left the group — is refused with
  a clear message instead of being continued as the group. Solo chats keep the original path
  unchanged. The speaker resolver is `groupContinueSpeaker` in a marked region of
  `hmm-utils.jsx`, guarded by `test/group-continue.test.js`. *(S)*
- **G4 — done.** **Undo summarize.** Summarizing is non-destructive now: the last four
  messages stay visible and every earlier message is carried verbatim on the summary itself
  (`hiddenMessages`, with `hiddenIds` alongside), so the exact transcript — order, timestamps,
  branches, pinning, images — comes back after a reload with no second store to keep in sync.
  The summary card shows **↺ UNDO SUMMARY · RESTORE n MESSAGES** in the transcript, More
  actions gains an Undo Summary entry while one is pending, and undo drops the summary (it
  cannot linger as a message or be undone twice). A summary made before this cannot be undone
  and says so; deleting a summary asks first. Summaries are not assist targets, and the folded
  payload never reaches an export or the provider. Helpers are `summaryFold`, `summaryUndo`,
  `summaryUndoable` and `summaryUndoCount` in a marked region of `hmm-utils.jsx`, covered by
  `test/summary-undo.test.js`. *(S)*
- **G5 — done.** **Per-message assist actions.** The newest reply's action row has a vary menu
  — **REWRITE, PUNCH UP, SHORTER, LONGER, NARRATE** — and each one retells that same reply
  rather than continuing the scene: every rule keeps the beats, facts and dialogue it already
  had and forbids new events. The request streams into the assist sidebar as a word diff like
  any other assist, the panel is labelled with the action (`PUNCH UP · VARIATION`), **ADD
  VARIATION** writes the accepted text with `msgVaryBranch` as a new entry in the message's
  existing `branches` and switches to it, and the toast says how many variations there are —
  so the original is one tap away on the `‹ 1/2 ›` arrows instead of being overwritten by an
  in-place edit. **TRY AGAIN** stacks another variant in the same review, a rate limit or a
  dead endpoint reports through the G9 failure panel and **RETRY** replays the same action on
  the same message, and a failure bubble is never offered for retelling. An identical
  generation is a no-op, so two branches cannot read the same. Pinned by
  `test/msg-vary.test.js` — action list, prompts, branch write, review flag and the panel
  wiring — and verified in the preview with a mocked provider: PUNCH UP on a reply produced
  `2/2` with the new text, and `‹` went back to the original. *(M)*
- **G6 — done (with G18).** **Streaming assists with a stop button.** Every composer assist
  now runs through `callAI`'s SSE path into the assist sidebar, so the suggestion is visible
  while it is being written, and **■ STOP** aborts the request and hands the partial text to the
  same review the finished one would get. *(M)*
- **G7 — done.** **Context inspector.** The context bar is now a button (and More actions has
  the entry) that opens a card with the next send measured before it happens: the message
  count and their estimated tokens, the built system prompt with its character and token
  counts, the estimated input total and the share of the resolved window it takes, then the
  prompt itself in full, scrollable and copyable. `contextInspector` adds the system prompt to
  `estimateContextTokens` and reads `contextTokensFromMessages` for the reported figure, so the
  card can say which it is: a green **✓ The last reply reported N tokens from the provider…**
  when a turn carried usage, or an amber **≈ No reply has reported usage yet, so these counts
  are estimated…** when it did not — a zero that looked like a measurement was the thing to
  avoid. **SUMMARIZE CONTEXT** closes the card and runs the existing summarizer, disabled with
  the reason (“needs at least 8 messages”) until there is enough to fold, and **PROVIDER &
  MODEL** goes straight to Settings. Pinned by `test/context-inspector.test.js` (30 assertions:
  the arithmetic, both notes, the summarizer threshold, the null-not-zero reported figure and
  the wiring) and checked in the preview both ways: with no usage it read 3 messages / 137
  estimated tokens / 1% of 16,000 and the amber note; after a message carried usage it read
  the green “reported 1,280 tokens” note. *(M)*
- **G8 — done.** **Per-character assist style and remembered options.** `assistStyleGuidelines`
  was global, so one character could not be clipped and another ornate. A character now carries
  its own **Assist Style / Voice** (character editor → Advanced); `assistStyleFor(char, settings)`
  resolves it everywhere prose is built — the roleplay system prompt, every assist run, and the
  in-place rewrite — with the card winning and Settings the fallback, so the two can never
  disagree. The assist panel shows `VOICE: CARD` when the card is in force. The panel also
  remembers LENGTH, direction and tone per chat under `hmm_assist_prefs_<chatId>` (device-local,
  excluded from sync pushes and deleted with the character), so reopening a conversation restores
  what the last run used instead of resetting to MED; the first pass after a load only adopts the
  stored values so the defaults cannot overwrite them. Pinned by `test/assist-style.test.js` (44
  assertions) and checked in the preview with a mocked provider: a card style of
  `CARD-VOICE-MARK` and a global `GLOBAL-STYLE-MARK` produced a request carrying only the card
  style, LONG and the typed direction reached the prompt, the prefs came back after a reload, and
  clearing the card style hid the badge while keeping the chat's direction. *(S)*
- **G9 — done.** **Assist failure honesty.** A failed assist used to be one
  `Assist error: 401 …` toast whether the key was missing, refused or merely rate limited,
  and there was no way to run the request again — worse, `callAI` turns a provider failure
  into reply text for the transcript's error bubbles, so an assist could show the error
  paragraph as the *suggestion*. The assist now classifies the failure (`assistFailure`) and
  shows it in its own sidebar panel: a label (KEY REFUSED, RATE LIMITED, NO SUCH MODEL, NO
  ANSWER, UNUSABLE REPLY), the sentence to act on, and where that is not already said, a
  hint. **RETRY** appears for the retryable kinds and replays the stored request — same mode,
  direction, length, tone and message target, marked as a retry — while a key or model
  failure offers **OPEN SETTINGS** instead. `callAI` gained `opts.throwOnError`, which the
  assist and every other utility call that already classifies errors now passes (message
  rewrite, character assistant, distillation, voice check, story recap, card audit, character
  generation, summarizer), so a failure throws into that handler rather than being written
  into a field or a summary; a normal chat turn keeps its error bubble. Guarded by
  `test/repo.test.js`, which finds every `callAI` call whose options carry a system prompt or
  `structured: true` and fails if one stops asking for the failure, plus the classification
  assertions in `test/chat-tools.test.js`. Verified in the preview with a mocked provider:
  429 showed RATE LIMITED with RETRY, and RETRY against a working provider produced the
  review diff; 401 showed KEY REFUSED with OPEN SETTINGS and no RETRY. *(S)*
- **G10 — done.** **Field-scoped character generation.** Every prose field in the character
  editor (first message, description, personality, scenario, example dialogues, system prompt)
  now has a ✦ beside its label. Clicking it writes that field, or rewrites it in place when it
  already has words, asking the model for one JSON key instead of a whole card: the other fields,
  the tags and the card's voice notes go into the prompt as context, the field's own current text
  is handed over for an edit (fact-for-fact, cooler temperature), the author's style guidelines
  and the W++/Boostyle format hint ride along, and a field being written is never fed back as its
  own context. Arguments — the field guides, the context builder, the prompt and the cleanup that
  strips fences, repeated labels and wrapping quotes — live in `/* FIELD-GEN-* */` so they are
  tested without React (`test/field-gen.test.js`, 64 assertions). One request at a time; the
  button spins (respecting reduced motion), a failure is reported beside that label and as a
  classified toast, clicking another field or closing the editor aborts the request, and the value
  the AI replaced stays one click away as **↺ UNDO** beside the label. Verified in the preview
  with a mocked provider: the scenario sparkle replaced "A tavern at closing time." with the
  mocked reply, the toast read "Scenario rewritten — undo beside the label", and UNDO restored the
  old text and dropped the offer. *(M)*
- **G11 — done.** **Windowed transcript.** A chat now mounts the **tail** of its history
  instead of all of it: 80 messages at rest, with a 60-message page mounted every time the
  reader reaches the top of what is mounted, and a `winTo` bound beside it so a jump into the
  middle does not drag the tail along (`null` means “follow the newest message”). The window is
  a count, not a measured height, so there is no estimate to be wrong about: the slice is one
  `filtered.slice()`, and whatever is prepended lands above the viewport and is paid for
  exactly, by adding the height delta to `scrollTop` in a layout effect.
  Because a real history is not a column of equal paragraphs — pictures, long paragraphs, code
  blocks, system notes — the reading position is held explicitly instead of being left to the
  browser's `overflow-anchor`: `chatAnchorStart` records the first message in view and its
  offset from the top of the viewport, `chatAnchorFrame` re-applies that offset every frame
  while the reader is calm, and `chatAnchorNow` re-applies it immediately from a capture-phase
  `load` listener when a picture that was above them finishes loading, so the correction lands
  before the frame paints. A 3 s hold after each prepend also covers the browser catching up.
  A picture in an attached image cell reserves its intrinsic box before it loads
  (`imageIntrinsicSize` reads the PNG/GIF/WebP/JPEG header out of the data URL, cached by byte
  size, and the `<img>` carries `width`/`height`), so the common case never moves at all; a
  remote markdown image can only be sized once it arrives, which is what the hold and the load
  correction are for. Verified in the preview against a seeded 420-message chat with an image
  every eleventh message and deliberately slow images: six page-ups from the tail to `x0` each
  kept the held message's rect unchanged (drift 0) — including a prepend that pulled in a 200 px
  image above the reader — and layout-shift entries stayed ≤0.0002 once the app's own anchoring
  was forced on with `overflow-anchor: none`. Search still renders every **match** (`filtered` is
  the match list, so the whole result set is mounted, highlight and next/previous intact), and
  every path that jumps to a message — the palette, search's next/prev, chapters, the scene map,
  `revealMsg` — mounts the destination window (`idx − CHAT_WINDOW_LEAD` … `idx + CHAT_WINDOW_TAIL`)
  in one step, waits for that render and then scrolls, instead of growing toward the target and
  scrolling twice, so a jump to the first message of a 1000-message chat leaves the window
  neither short nor over-grown. Messages shorter than 80% of the viewport are centred, taller
  ones sit 12% below the top, and `revealMsg` indexes `messages` rather than the filtered match
  list so closing search leaves a sane window. The arithmetic lives in `/* WINDOW-* */` and
  `/* IMG-SIZE-* */`; `test/transcript-window.test.js` is 102 assertions, including a mixed-height
  paging simulation (400 messages of five different heights, five prepends down to index 20 with
  drift 0, then a late 200 px image absorbed), the anchor hold, and the header parsers. Typing
  into the composer with 1000 messages mounted measured 3.63 ms per update against 5.82 ms
  before the window, and opening a 1000-message chat painted its first message in 249 ms.
  Switching characters resets the window to the tail. *(L)*
- **G12 — done.** **Shortcut sheet and action palette.** `?` (outside a text field) opens a
  sheet of every binding, grouped by where it applies: ANYWHERE (palette, this sheet, settings,
  new character, sync, Esc), IN A CHAT (search, assist toggle, accept, send, newline), IN THE
  COMPOSER (the `/write`, `/enhance`, `/continue`, `/imp` + Tab modes), EDITING A MESSAGE and
  the palette's own keys. The table lives in `shortcutGroups()` so the sheet cannot drift from
  the handlers, and the footer goes straight to the palette. The palette gained an action mode:
  a query that starts with `>` matches the open chat's published commands instead of searching
  characters and messages, so `>summarize`, `>new chat`, `>export`, `>present`, `>facts`,
  `>chapters`, `>scene`, `>voice`, `>distill` and `>inspector` **run** against the live
  conversation — the same functions the header menu calls, with the current messages, because
  ChatView republishes them into `ctx.chatActions` (a ref, so nothing re-renders in a loop) on
  every render; group chats are not offered the character-only pair. Run hits carry a `RUN`
  badge, the palette closes before acting, and Enter now calls `preventDefault` — without it the
  Enter's default activation clicked the `×` of the card that had just opened, which is why a
  run command appeared to do nothing. Pinned by `test/shortcuts.test.js` (34 assertions: the
  table, the matcher, the registry, `>` mode, the close, the preventDefault) and checked in the
  preview: `?` listed 5 groups and 20 rows, `>inspector` opened CONTEXT INSPECTOR — ARIA and it
  stayed open, `>facts` opened CHAT FACTS, Enter on “sync” still opened SYNC, and typing `?`
  into the composer typed a question mark instead of opening the sheet. *(M)*
- **G13 — done.** **Settings search.** Settings had a filter, but it read only visible text:
  placeholders — including every example format — were invisible to it, an unmatched query
  silently showed an empty panel, and the first result could sit below the fold. The filter now
  reads labels, hints, option text, placeholders and aria-labels; a section opens for its own
  title or for any row inside it (so “theme” keeps the theme cards together); the header reports
  “N sections” or “No settings match”; the first match is scrolled into view; Escape clears the
  query instead of closing Settings, and switching tabs starts a fresh search. Pinned by
  `test/settings-search.test.js` (17 assertions, including that every section maps to a tab, so
  clearing a search cannot strand a section). Checked in the preview: “sk-” → API KEY,
  “temperature” → one section, “zzzz” → No settings match, Escape emptied the box with Settings
  still open, and switching to DATA cleared the query and showed its four sections. *(M)*
- **G14 — done.** **Mobile layout pass.** `--vvh`/`100dvh` and the visualViewport script were
  already there, but nothing respected a notch: the topbar sat under the cutout and the status
  bar under the home indicator. The app now carries `env(safe-area-inset-top/bottom)` itself, so
  the deck and the fixed sidebar drawer (and its backdrop) clear both. The assist panel changed
  shape on phones: at ≤720px it is a **bottom sheet** — absolute at the foot of `.chat-body`, full
  width, rounded top, grab handle, 62dvh capped at 420px and at 100% of the transcript area, with
  a short slide-in — instead of the full-height side drawer that covered the composer; because it
  lives inside the transcript area, the input bar stays reachable while a suggestion is on
  screen. Pinned by `test/mobile-layout.test.js` (22 assertions). Measured in a 390×844 viewport:
  `.app` 0–844 with the topbar inside it, the composer 701–799, and the sheet 111–531 inside
  `.chat-body` (111–558) with the input area starting at 558 — no overlap; the phone drawer sat
  at 52..(viewport−22) and Settings rendered full-screen with a scrollable body. *(M)*
- **G15 — done.** **Avatar crop and fallback.** Both halves existed from the avatar-size work
  (a drag-and-slide crop on upload, and initials in the sidebar, the chat header, the persona list
  and the assist reference chips), so this pass closed the gaps a phone and a dead URL open. The
  crop box now tracks every pointer: a second finger starts a **pinch** that zooms between 1× and
  3× around the pinch midpoint (a cancelled gesture is dropped, and a finished pinch never leaves
  a drag behind), a **RESET** button and a double-click put the photo back to centred and fitted,
  and the clamp/centring/zoom maths moved into `/* AVATAR-CROP-* */` in `hmm-utils.jsx` so it is
  tested rather than inline. The character editor preview now catches an image that fails to load
  (a deleted upload, an expired link) and shows the character's initials, resetting when a new URL
  is typed. Pinned by `test/avatar-crop.test.js` (30 assertions). *(S)*
- **G17 — done.** **Per-chat facts ledger.** A short list of things the story must keep true,
  reached from the chat header menu (Facts & Continuity, with a count). Facts are scoped to one
  chat under `hmm_facts_<chatId>` and written through `S.facts`/`S.saveFacts`, deliberately
  device-local like a draft: they are prompt material for this conversation, not part of the
  character record, so they are excluded from the auto-sync push and deleted with the character
  in `deleteCharData`. Add, edit and delete are pure helpers (`addFact`, `updateFact`,
  `deleteFact`) capped at 60 facts and 240 characters each, and editing a fact to nothing
  deletes it. `factsPromptBlock` renders them as a `[CHAT FACTS — established, keep consistent]`
  block that `buildSystemPrompt` appends to every roleplay prompt — group turns pass the
  group's ledger explicitly, because their prompt is built for a member — and `storySoFarPrompt`
  prepends the same block to the recap, so a recorded detail is honoured in both places. The
  panel reuses the chapters modal styling and the utility-model error classifier. Guarded by
  `test/facts.test.js`, and the request payload was verified in the preview: the `/api/anthropic`
  body's system prompt carried the recorded fact while a deleted one was gone. *(M)*
- **G16 — done.** **Scene chapters and story so far.** `buildChapters` slices the transcript
  at explicit scene breaks (`---`, `***`, `___`) and, where the writer never used one, every
  twelve turns, skipping any cut that would leave a one- or two-message chapter so the list
  does not fill with stubs. Each chapter is named after the first spoken line in it (markdown
  stripped, ~52 characters), falling back to the first prose and then to "Chapter N"; context
  summaries are not part of a chapter. A sticky bar inside the transcript names the chapter
  on screen, read from the inline divider elements on scroll so an added message or a resize
  stays honest, and it opens a list where an entry jumps to that chapter's first message. The
  Story So Far button calls the utility model with `storySoFarPrompt` — one paragraph of what
  happened plus an OPEN THREADS line — for the whole chat or up to the end of a chosen
  chapter, and the result can be copied or put in the composer as context. Prompt and slicing
  are pure and guarded by `test/chapters.test.js`. *(M)*
- **G18 — done.** **Live assist sidebar with an inline diff.** AI Assist was a set of composer
  buttons that opened a small popover and then dropped a finished block of text into a review
  strip above the composer — you never saw it work, and you had to trust that the model had
  returned something usable. It is now a docked sidebar (`aside.assist-side`, opened from the
  sparkle in the chat header, from any composer assist button, or with **Ctrl+.**), with the four
  modes as tabs, length and tone controls, a direction box, and the suggestion rendered the way
  an editor shows an edit: unchanged prose plain, additions in green, removals struck through in
  red, plus **+n / −n** word counts. The model is only ever asked for the replacement text; the
  diff is computed in the app (`assistDiff`, `assistDiffStats`, `assistCleanText`,
  `assistStreamText` in a marked region of `hmm-utils.jsx`) with token-level LCS over words and
  whitespace, matched from both ends first so a growing stream stays stable, and falling back to
  a coarse replace on input far too large to diff in a frame. Suggestions now **stream** in —
  `callAI` is called with `onChunk`, throttled to one animation frame — and **■ STOP** aborts the
  request and keeps what had arrived. Accept/Try again/Keep original and Ctrl+Enter/Escape still
  decide what lands, the review is measured against the draft so accepting a fragment rewrite
  only replaces that fragment, and the panel is a full-width drawer on narrow screens. Guarded by
  `test/assist-sidebar.test.js`. *(M)*
- **G19 — done.** **Assist a message, and diff the character assist.** The sidebar could only
  edit the composer, so a reply you wanted tightened had to be taken into the message editor
  first. Every message now has an assist action, and selecting text inside a reply raises an
  ASSIST SELECTION button at the selection; either way the sidebar shows a target chip naming the
  message and whether the whole thing or just the selected span is being rewritten, and Accept
  splices the result back and saves it through the same in-place edit path the message editor
  uses. Selections are matched against the message's own source text first — the beat renderer
  adds its own quote glyphs and drops markdown, so a selection that cannot be located falls back
  to the whole message rather than a wrong span (`assistSelectionIn`, `assistMessageTarget`,
  `assistTargetSplice`). While wiring this, `assistReviewNext` was found to drop `scope` on a
  fresh review — a pre-existing bug that made every Accept replace the whole draft — so the
  reducer now carries the span and the target through, and a retry keeps both. The character AI
  assist got the same reading: proposed field edits are rendered as `AssistDiffView` diffs
  (current field vs proposal, +n/−n) in a review strip under the conversation, with APPLY per
  field, APPLY ALL and DISMISS; applying one field drops only that proposal. Guarded by
  `test/message-assist.test.js`. *(M)*

---

## Priority order — what's left, most to least necessary

Everything marked done above is shipped. **Nothing on this list is open** — G1–G19 are all
implemented; the next ideas to arrive start a new section.

Known gaps in the shipped work, recorded here so they are not re-derived:

- **G11, remote images.** An image attached to a message is measured from its data URL and
  reserves its box before loading, so it never moves the transcript. A remote markdown image
  (`![](https://…)`) has no size until it downloads, so it is covered only by the 3 s anchor hold
  and the capture-phase `load` correction; a remote image that arrives after the hold ends while
  the reader sits still can still shift the view once. The real fix is to store the intrinsic
  size when the image is inserted.
- **G11, touch.** Paging was verified with wheel/trackpad scrolling in the desktop preview. An
  actual touch device — momentum fling, overscroll, the on-screen keyboard — is unverified.
- **AI paths.** Every AI surface was exercised against a mocked provider. A real provider
  key and model (live streaming, extended thinking, web search, provider-reported usage) is
  unverified in this environment and should be checked by hand with a key.
