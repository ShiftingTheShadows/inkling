# Inkling formatting reference

Everything here describes how text you type or receive is displayed. Nothing in this file changes behaviour — it is the reference for what the app already does.

Formatting applies to chat messages (yours and the AI's), the composer's draft preview, character greetings and card fields when they are shown, and chat exports. Menus, settings and dialogs use their own plain fields and ignore it.

Two interfaces exist. **Modern** (the default) draws roleplay beats — quoted speech, actions and prose each read differently. **Legacy** keeps the original flat layout, where the same marks render but every line is one size. Settings → Interface → **UI Style** switches between them; the Win98 theme always uses legacy.

---

## 1. Dialogue, actions and prose (modern chat)

An assistant reply is read as three kinds of text, and each is styled apart.

### Dialogue

Anything inside matching quotation marks is speech:

- straight quotes `"like this"`
- typographic quotes `“like this”`
- guillemets `«like this»`

A paragraph that is **only** dialogue becomes a **speech beat**: it is indented behind a 2px left rail, set slightly larger than body text (1.02em), and the spoken words are shown in the bright text colour. The rail takes its colour from the speaker, so each member of a group chat has their own; in a solo chat it is the accent colour, and your own messages use the accent.

A paragraph that mixes narration and speech stays an ordinary paragraph, but each quoted span is still marked as speech (tinted, lightly highlighted). The highlight does not carry across line breaks as a block.

Quotes must close to count. While a reply is still streaming, an opening quote with text after it is shown as speech already; once the message is complete, a quote that never closes is treated as prose (it was probably a stray mark).

### Actions

A paragraph that is nothing but `*an action*` or `_an action_` becomes an **action beat**: italic, in the quieter secondary text colour, and slightly smaller than body text (0.97em). This is the classic roleplay convention — one pose per line reads as stage direction.

A `*phrase*` inside a longer paragraph renders as italic action text but does not restyle the whole paragraph.

### Prose

Everything else is ordinary narration, at the normal chat text size and colour.

### Spacing

A single blank line separates paragraphs. Every **extra** blank line you type is kept as visible vertical space, so deliberately spaced-out messages (greetings especially) keep their layout instead of collapsing into one block. Trailing blank lines at the end of a message are dropped.

While you type, the composer can show a **BEAT PREVIEW** under the draft using exactly this renderer, so you can see how it will read before sending. The toggle is the eye/beat button in the composer's formatting bar.

Turning off **Split dialogue, actions and prose in chat** in Settings → Interface makes every message render as flat prose with the same inline marks, without the beat layout.

---

## 2. Sizes and colours at a glance (modern)

| Element | Look |
| --- | --- |
| Chat body | 13px by default (Settings → Interface → **Chat font size**, 11–18px), line-height 1.75, max 78 characters wide |
| Quoted speech, dialogue-only paragraph | 1.02em, left accent rail, bright text, slight indent |
| Quoted speech inside a mixed paragraph | Tinted highlight, normal size |
| Action-only paragraph | 0.97em, italic, secondary text |
| Your own speech beat | Accent-coloured rail and a warmer text tint |
| Headings | Bold accent-coloured; h1 1.15em, h2 1.08em, h3–h6 1em |
| Code | Monospace, accent colour, small panel |
| Blockquote | Left border, secondary text |
| Horizontal rule | Thin line, 10px above and below |
| Extra blank line | 1.3em gap |

Message alignment is set globally (left, centre, right or justify) and can be overridden per block — see the alignment fence below. Message density (compact, cozy, roomy) changes the space between messages, not the text size.

---

## 3. Inline marks

| You type | Result |
| --- | --- |
| `**bold**` | **Bold**, full text colour |
| `*italic*` | Italic action text (secondary colour) |
| `_italic_` | Plain italic |
| `__underline__` | Underlined |
| `~~struck~~` | Struck through, dimmed |
| `` `code` `` | Inline code |

Marks must sit on one line and cannot contain the mark character inside. Bold beats italic, so `**bold**` never reads as an action. The composer's formatting bar has a button for each of these, plus **Say it** (wraps the selection in quotation marks) and **Action** (wraps it in asterisks).

---

## 4. Blocks

| You type | Result |
| --- | --- |
| `# Heading` through `###### Heading` | Heading (all levels styled, h1/h2 larger) |
| `> quoted line` | Blockquote; consecutive `>` lines join into one quote |
| `- item`, `* item`, `+ item` | Bullet list; consecutive lines join |
| `1. item` | Numbered list; consecutive lines join |
| `---`, `***`, `____` (three or more) | Horizontal rule; also starts a new chapter in long chats |
| ```` ``` ```` … ```` ``` ```` | Fenced code block, preserved exactly |

Structure wins over beats: a list, quote, heading, code block or rule keeps its ordinary rendering, and only plain paragraphs are split into dialogue/action/prose.

### Alignment fence

```
:::center
This paragraph is centred.
:::
```

`:::left`, `:::center`, `:::right` and `:::justify` open a block; a line containing only `:::` closes it. Fences nest, and anything inside still formats normally. This overrides the global message alignment for that block.

### Choices fence

```
:::choices
Take her hand
Step back
:::
```

Used by the Undertale/Deltarune textbox. The last fence in a message is the live one; earlier ones stay literal text. Up to eight choices are offered, and the fence itself never appears in the prose.

---

## 5. Links and embeds

- `![alt](https://…)` — image, shown at up to 320×320 and clickable to enlarge.
- `[text](https://…)` — ordinary link, opens in a new tab.
- A bare `https://…` URL is linked automatically, and by file type it becomes:
  - an image for `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.avif`, `.bmp`
  - a YouTube player for `youtube.com/watch?v=` and `youtu.be/` links
  - an audio player for `.mp3`, `.ogg`, `.wav`, `.m4a`
  - a video player for `.mp4`, `.webm`, `.mov`
- Images attached to a message (rather than linked) are shown separately from the text, up to four per message.
- A link or image that fails to load is either hidden or shown as a plain link, never as a broken icon.

---

## 6. The textbox (Undertale / Deltarune)

Per character, the editor's **Textbox** tab can replace the ordinary transcript with a dialogue box: **Off**, **Undertale** or **Deltarune**.

- **Portraits** come from the character's named Expression sprites and are available in Deltarune style only; Undertale style has no overworld portrait.
- **`\E[Name]`** inside a reply switches the portrait mid-line. Names are bracketed because sprite names can contain spaces and parentheses. An unclosed tag stays literal text.
- **Choices** use the `:::choices` fence above; each becomes a selectable line in the box, and selecting one sends it as your message.
- **Pages** are split by the box's current width and height. The box can be dragged to resize. Clicking it (or using the page arrows) skips the typewriter and then turns the page.
- **Typing speed** is 5–120 characters per second (default 30). Only the newest reply types itself out; older replies render fully and never re-type. Reduced-motion, or a box that is not the newest, reveals instantly.
- **Auto-advance** turns the newest reply's page two seconds after it finishes typing, until the box is done. Paging by hand hands control back to you.
- **Typing sound** is a short square-wave blip per visible character (whitespace and punctuation are silent). Each character can override the global switch with its own on/off, pitch (150–900Hz, or auto from the name) and volume. The blip is decorative and never blocks rendering.
- **Textbox font** can be replaced with a TTF, OTF, WOFF or WOFF2 file up to 2MB, checked by file signature. It is stored in that browser only and never travels in a backup or sync, so each device uploads its own. Default is the bundled Determination Mono.

---

## 7. Names, groups and narration

- Each message shows its author above the text: your active persona's name (or "You") for your messages, the character's name for theirs.
- The name is tinted with that character's own colour in a group.
- Consecutive messages from the same speaker are grouped, so the name appears once rather than on every bubble.
- Messages sent as **Narrator** get an amber left rail and an amber "Narrator" label instead of your name.
- In the prompt the narrator is labelled `[NARRATOR: …]` so the model knows who is speaking.
- A reply's speaker colour also drives the dialogue rail in modern beats.

---

## 8. Macros

Character card text and greetings support two macros, replaced when the text is used:

| Macro | Becomes |
| --- | --- |
| `{{char}}` or `{{bot}}` | the character's name |
| `{{user}}` | the active persona's name, or "You" when none is set |

Matching is case-insensitive. Macros are expanded in greetings, first messages and prompt material, not written back into the card.

---

## 9. Instructions that shape output format

- **Style guidelines** (Settings → Behaviour → AI Assist) apply to every AI reply and every assist tool. Put format rules here — paragraph length, avoiding certain punctuation, how dialogue should be laid out — and they carry across all characters.
- A character can override them with its own **Assist Style / Voice** in the character editor's Advanced tab.
- **Character format template** (Settings → Behaviour) applies only to the AI character generator's Description and Personality output: plain text (default), W++ or Boostyle. It never affects greetings or chat.
- When a character uses a textbox, the system prompt adds those format instructions automatically: the `:::choices` fence for options and `\E[Name]` for portraits, with the list of that character's sprite names.
- The character assist proposes edits as a fenced block. Looking for an `edit` or `json` fence, it tolerates a bare fence, no fence at all, a block cut off by the token limit, snake_case keys, smart quotes, trailing commas and a single string where a list was expected. If a block truly cannot be read, the reply says so rather than silently applying nothing.

---

## 10. Character cards and chat archives

**Character cards** are imported and exported as SillyTavern `chara_card_v2`: a `.json` file, or a PNG carrying the card in its `chara` tEXt chunk. The editor's fields map as:

| Editor field | Card field |
| --- | --- |
| Name | `name` |
| Description | `description` |
| Personality | `personality` |
| Scenario | `scenario` |
| First message | `first_mes` |
| Alternate greetings | `alternate_greetings` |
| Example dialogues | `mes_example` |
| System prompt | `system_prompt` |
| Tags | `tags` |
| Lorebook entries | `character_book.entries` |

`mes_example` keeps the `<START>` style example dialogue you write, verbatim.

**Chat exports** come in three shapes:

- **Markdown** — a `# Character` title, then one section per message separated by `---`, each with `**Author**` (and a timestamp when the message has one) followed by the text. Attached images are noted as `(n images attached)`.
- **JSON** — `spec: "inkling-chat-v1"`, an `exportedAt`, the character's id and name, and the message rows (author, role, text, timestamp, image count).
- **HTML** — a standalone page with the same rows, one article per message, author and timestamp in a header, line breaks preserved.

Chat drafts, assistant conversations and character data all travel in the same sync/backup JSON; nothing in the display formatting above depends on having a backup.
