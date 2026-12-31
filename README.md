# Lumen

A self-hosted chat UI for local LLMs, in the spirit of Open WebUI: a Node server without a framework and a vanilla JS frontend without a build step, talking to [Ollama](https://ollama.com) or to any server with an OpenAI-compatible API (LM Studio, llama.cpp, OpenRouter …). At run time it uses three npm packages: the MCP SDK, `diff` and `pdf-parse`.

The UI layout and API shape were derived from observing a running Open WebUI instance with the REA reverse-engineering MCP. No Open WebUI code or branding is used.

## Run

```bash
npm ci --omit=dev       # without Electron; plain `npm ci` when you want the desktop app or the tests
ollama serve            # if not already running (not needed with a provider only)
node server.js          # http://localhost:3100
```

Needs **Node 22+** (22 is the current LTS; Node 18 and 20 are end-of-life).

To run it all the time on a Mac (start at login, nightly backup, restore, update, access from another Mac), see [ops/README.md](ops/README.md).

Env vars: `PORT` (3100), `OLLAMA_BASE_URL` (http://127.0.0.1:11434), `LUMEN_DATA` (data/chats.json).

### Desktop app (Electron)

```bash
npm install             # Electron is a dev dependency (its install script is approved in package.json)
npm run desktop         # starts the server inside the app, or uses a Lumen that already runs on PORT
```

- The window shows the same app as the browser, from `http://127.0.0.1:PORT`, with context isolation, the sandbox and no Node.js in the page; it never leaves that origin (a web link opens in your browser). One instance only: a second start hands its link or files to the first window.
- **Quick Entry** (Alt+Cmd/Ctrl+L): a small window on top of everything; Enter sends the text to a new chat. **Dictation** (Alt+Cmd/Ctrl+D): press to start, press again to stop (Electron has no global key-up). Dictation uses Chromium's speech service, which may not work inside Electron.
- **Tray / menu bar:** Show Lumen, Quick Entry, "Keep running when the window is closed", "Open at login", Quit. The same two switches are in Settings > Desktop app.
- **Notifications** (native) when a reply finishes or a tool call waits for approval while the window is not in front.
- **Open with Lumen** / drop a file on its icon attaches it (at most 20 MB per file). **`lumen://` links:** `lumen://chat/<id>` opens a chat; `lumen://new?text=…` puts the text into the message box and never sends it. The packaged app registers the scheme; in development set `LUMEN_DESKTOP_REGISTER=1`.
- **Packaging:** `npm run dist:mac` runs `electron-builder` (downloaded by `npx`) and puts an unsigned app in `dist/mac-arm64/Lumen.app`. Sign it ad hoc (`codesign --force --deep --sign - dist/mac-arm64/Lumen.app`; Apple Silicon does not run a broken signature) and copy it to `/Applications` with `ditto`. A downloaded copy is blocked by Gatekeeper: right-click > Open the first time. The app keeps its data in `~/Library/Application Support/Lumen/data`, unless `desktop.json` there sets `"dataDir"` (for example `"/Users/you/lumen/data"`, to share the chats with `npm start`).
- If `npx electron --version` says Electron failed to install (seen with Node 26: the zip extraction stops after one file), extract the cached zip by hand: `ditto -x -k ~/Library/Caches/electron/*/electron-v*-darwin-*.zip node_modules/electron/dist && printf 'Electron.app/Contents/MacOS/Electron' > node_modules/electron/path.txt` (check its sha256 against `node_modules/electron/checksums.json` first).

## Features

- Streaming chat with stop, regenerate, edit-and-resend, delete, copy
- Model picker populated from Ollama; shows reasoning (`thinking`) streams
- Chat history: search, pin, rename, delete, grouped by date, JSON export
- Controls panel: system prompt, temperature, top-p, context length, max tokens
- A message is saved the moment you send it, and leaving a chat keeps the part of the answer that has arrived. The same chat can be open on two devices: a window refreshes when you come back to it and before it answers, and when both really changed the chat at once, one version is kept as a separate chat ("… (copy)")
- Temporary chats (not saved), suggested prompts, light/dark theme, a layout for phones (the sidebar closes by itself; what does not fit into the header is in the More menu)
- Attachments: drag/drop, paste, or pick images (sent to vision models), PDFs and text/code files (inlined as context)
- Artifacts: HTML, SVG and Markdown code blocks open in a side panel (Preview/Code tabs, version stepping, copy, download). Previews run in a sandboxed iframe with an opaque origin, so generated scripts cannot reach the app, its API or your chats
- Projects: group chats under a project with its own instructions and knowledge files (text, code, PDF). Both are added to every chat's system prompt, and the context window grows automatically to fit (up to 32k). Chats outside a project never see its knowledge. Deleting a project keeps its chats
- Thinking: reasoning models get a collapsible "Thinking…" block with a live timer ("Thought for 2.3s" once done) and a header toggle to switch thinking off
- Edit and regenerate keep every version: edit any of your messages inline, or regenerate a reply, and flip between versions with `‹ 1/2 ›`. Branches are saved with the chat
- Auto titles: chats are named by the model after the first exchange (rename a chat to keep your own title)
- Styles: Concise / Explanatory / Formal / Friendly presets plus your own custom styles, chosen per chat from the header
- Memory (🧠 in the sidebar): facts the assistant carries into every chat. Add them by hand, with the Remember button on a message, or by typing "Remember that …". Memory is never used or saved in Temporary chats, and can be switched off
- Tools via MCP (🔧 Tools in the header): connect Model Context Protocol servers (a local command, or a remote Streamable-HTTP URL) and let tool-capable models call them. Every call shows an approval card (Allow once / Always allow / Deny); results appear in the chat and are fed back to the model, for up to 8 rounds per turn. Stop cancels a pending approval
- Import from Claude Desktop (🔧 Tools → Import from Claude): Lumen reads Claude's config (read-only) and shows a review dialog with the servers it finds — their command, their arguments and their environment variables (values masked). You add each one yourself, with the same trust question as any other server; nothing is ever added automatically, and a server that is already in Lumen is marked as such. An imported server goes through the same limits as one you add by hand (a name of at most 40 characters, at most 50 arguments, a `http(s)` URL)
- Extensions: upload a `.mcpb`/`.dxt` bundle, or import one of Claude Desktop's own extensions (by reference — its files are never copied or changed). Lumen unpacks the bundle, reads its `manifest.json` and asks for the settings it declares (a text, a number, a folder, a file, a switch; a list that is not a secret starts with the default of the manifest; secret fields are password fields and their values never enter the page). The placeholders `${__dirname}`, `${HOME}` and `${user_config.…}` are filled in, the command that will run is shown to you, and only after you agree does the extension start like any other MCP server
- A switch per tool (🔧 Tools): switch a tool off and it is no longer sent to the model, and the server refuses to run it. The switches are Lumen's own — Claude's toggles are never read. Two switches in a row do not lose one another: the page keeps the state of the switches per server
- Skills (More › Skills): a skill is a folder with a `SKILL.md` — a name, a one-line description and the instructions for the model — plus files of its own. Write one by hand, upload a zip, or add loose files, and switch it on and off. The enabled skills (their names and descriptions only) go into the system prompt, and the model loads one with the built-in tools `use_skill` and `read_skill_file` — both read-only, and both asking for your approval first, like any other tool. A Temporary chat sends the enabled skills to the model too, the same way it sends the files of a project: the rule that a Temporary chat keeps nothing covers the memory only, and a skill is not memory. The two tools only exist while at least one skill is switched on. Two skills ship with Lumen: `summarise` and `explain`. They are on from the start, so a question that matches one of them makes the model ask to use it (switch a skill off in the dialog, or switch off the "ask before a skill is used" for its tool, if you would rather not be asked). Deleting a skill is final: a starter skill you delete does not come back at the next start. An upload with the name of a skill that is already there replaces it — the dialog says what is lost before it does
- MCP log viewer: the ≡ button on a server shows its last output (the last 200 lines of stderr, with the secret values scrubbed), and "Reload all" starts every server again
- Command palette (Ctrl/Cmd+K) to jump to any chat (across projects), switch model/style/project, or run any action; shortcuts: Ctrl/Cmd+Shift+O new chat, Ctrl/Cmd+B sidebar, Ctrl/Cmd+/ help, Esc stops a running reply
- Web access (off by default, 🔧 Tools → Web access): built-in `fetch_page` (public pages only; private/local addresses are blocked) and `web_search` via your own SearXNG instance or the Brave Search API. Every call still needs approval
- Voice dictation (🎤): uses the browser's speech recognition and asks for consent first, because Chrome/Edge send the audio to the vendor's servers
- Installable: `npm run app` opens Lumen in its own window (Chrome/Edge/Brave/Chromium, starts and stops the server for you), or use "Install app" in the browser (web manifest included)
- Usage (More › Usage): every reply keeps Ollama's token counters, the status line shows tokens/s, and the usage dialog totals them per model and per day. Cloud models (`:cloud`) are marked ☁
- Read aloud: a "Read aloud" button on every reply (markdown stripped), a stop control, a voice picker and an optional auto-read switch in the Controls panel
- Find in conversation (Ctrl/Cmd+F): a find bar with match count, next/previous and highlights; Esc closes it
- Export: download a chat as Markdown (optionally with thinking and tool calls), copy it as Markdown, or print it to PDF (a print stylesheet hides the app chrome)
- Chat tabs: a tab strip over the open chats, next/previous tab, reopen the last closed tab (Ctrl/Cmd+Shift+T), and a "Continue last chat when Lumen starts" switch (it opens the chat that was updated last); the open tabs are remembered across reloads (the panes of the split view keep no tabs of their own, so they cannot come back in the main window)
- Side chat (More › Side chat, Ctrl/Cmd+Alt+S): a panel of its own asks a side question in a thread of its own, seeded with a snapshot of the main conversation (the last 20 messages, oldest first, at most 20,000 characters — the cap is written into the seed) and the instruction to answer briefly. The side chat is a chat record of its own and never writes to the main chat; "Insert into chat" puts the answer into the main chat as your own message, marked with "[Side chat] <title>"
- Split view (More › Split view, Ctrl/Cmd+Alt+P): a second pane of Lumen itself — the same app in an embed mode (no sidebar, a compact header, a picker for the chat of the pane), in an iframe of the same origin without a sandbox, so the pane is a full user of the app: it sends messages, uses tools and approves them. The panes tell each other over a BroadcastChannel: a chat that is created, renamed or deleted in one pane shows up in the sidebar of the other, without a reload. The pane gets a chat of its own (`/?embed=1&chat=ID` — the most recent chat of the user that no other window has open): two windows are never on the same chat, because the app saves the whole list of messages every time and two windows that write one chat would take each other's messages away. Every window says over the channel which chat it has open; a pane that learns that another window has its chat moves away, and its picker never offers a chat that another window has open
- Workspace (📂 Workspace) — **not a sandbox**: trust folders on this computer by absolute path (the home folder itself, system folders, `~/Library`, `~/.ssh`, `~/.config`, other users' folders, network folders and Lumen's own data folder are refused), pick one per chat (or per project) in the bar above the message box, and the model gets seven tools: `fs_list`, `fs_tree`, `fs_read`, `fs_search`, `fs_write`, `fs_edit` and `shell`. Every path stays inside the folder of the chat (no `..`, no symlink out, no absolute path elsewhere). Two permission modes per chat: **Ask** (reads run, every edit asks and shows its diff) and **Auto-edit** (edits run, commands still ask); there is no bypass mode. Every command asks, every time, and shows the exact command — there is no "Always allow" for edits in the Ask mode or for commands
  - Changes pane: the original of every file a chat changes is kept before the first write (`data/changes/<chat>/`); the pane shows unified diffs against it, with a revert per file and "Revert all" (a new file is removed); a file that was changed again after the model's last edit is only reverted after a second question
  - Terminal pane: the output of the commands of the chat as it comes, with a Stop button. Commands run with `sh -c` in the folder, with a scrubbed environment (no `*KEY*`, `*TOKEN*`, `*SECRET*`, `*PASSWORD*`, `ANTHROPIC_*`, cloud and Git credentials, the SSH/GPG agents, `LUMEN_*`), a timeout (at most 120 s), at most 100 KB of output, and the whole process group is stopped. There is no interactive input
  - Needs your input: a chat with a tool call waiting for approval is marked in the sidebar, and a notification is shown when the tab is in the background (allow notifications in the Workspace dialog)
  - Scheduled tasks: a prompt that runs every N minutes or every day at a time, while Lumen is running; the answer lands in a new chat and the page says so. A task can only use the tools you set to "Always allow" and picked for it — never a tool that edits a file or runs a command
- Models & providers (⚙ Settings › Models & providers…):
  - **Cloud models are marked ☁** — Ollama cloud models (`:cloud`, or a `remote_host` in `/api/tags`) and providers on another host. Before the first prompt goes to such a destination, Lumen asks once (“prompts are processed by …”); the consent is per destination and can be revoked. The server enforces it: `/api/chat`, titles and scheduled tasks refuse a cloud model without consent
  - **Local only** projects (in the project dialog): their chats never use a cloud model — the model list switches them off, and the server refuses them
  - **Default model** for new chats
  - **OpenAI-compatible providers** (`/chat/completions`): presets for the MiniMax API, OpenRouter, LM Studio and a llama.cpp server, or any base URL; “Fetch models” asks the provider. The server translates the stream to the format the page already uses — text, reasoning (`reasoning_content`) as thinking, tool calls (streamed deltas with JSON-string arguments) and token counts; images go as `image_url` data URIs. Provider models have ids like `pv-openrouter:minimax/minimax-m3.1-flash:free`, and tools work with them like with any model
- Secret store: provider keys, the Brave key, the environment values of MCP servers and the sensitive settings of extensions are kept in the **macOS Keychain** (service “Lumen”), the Linux Secret Service (`secret-tool`), or — when neither works — an encrypted file `data/secrets.enc` with its key in `data/.key` (mode 600; the dialog warns that this only keeps them out of plain sight). `settings.json` holds references only, and a secret an older Lumen wrote there moves into the store on the next start. Set `LUMEN_SECRETS=keychain|secret-tool|file` to choose
- Research (🔎 next to the message box, when the web tools can search): the next message starts a research run. After **one consent up front**, the model plans, then searches and reads pages without a question per call — within a budget of 8 searches, 15 pages and 6 minutes (a call over it is refused, the web tools are taken away when it is spent, and the run is stopped a minute after the time is up). A bar shows the searches and pages, with Stop. Every page read gets a source number; the report has numbered citations and a source list (a report without citations is sent back once to add them) and opens as a Markdown artifact
- AI-powered artifacts: an artifact (still in its opaque-origin sandbox) can call `window.lumen.ask(prompt)` (the model of the chat answers), `window.lumen.storage.get/set/remove/keys` (up to 100 KB of its own data) and `window.lumen.openLink(url)`. The first use asks you, per artifact; prompts are limited to 4,000 characters and 10 a minute, one at a time; a ✦ badge shows when an artifact uses Lumen. Links in an artifact open only after you confirm
- Artifact library (More › Artifacts): every artifact of every chat, with search, Open, Pop out and Download. **Pop out** opens an artifact in a tab of its own at `/pop/<chat>/<message>/<block>`, served with a `Content-Security-Policy` that sandboxes it (an opaque origin: no API, no storage, no bridge) and gives it no network
- Try another model: regenerate a reply with a different model (the old answer stays as another version), or compare two models side by side in the compare dialog (More › Compare two models) and keep the answer you prefer
- Troubleshooting (🧠 → Troubleshooting…): the server's own log lines, a diagnostic report (versions, data folder, Ollama reachability and model list — never chat content) and a copy button for bug reports. The log shows the status of the MCP servers, never their output — that stays in the Tools dialog
- Safe markdown rendering (code blocks with copy, lists, tables, quotes)

## API

| Route | Purpose |
|---|---|
| `GET /api/models` | models from Ollama |
| `POST /api/chat` | streaming NDJSON proxy to Ollama `/api/chat` |
| `GET/POST/DELETE /api/chats` | list (`?q=` search) / create / delete all |
| `GET/PUT/DELETE /api/chats/:id` | read / update / delete |
| `GET /api/chats/export` | download all chats |
| `GET /api/usage` | token usage per model and per day (aggregated from the saved chats) |
| `GET /api/logs` | the server's own recent log lines |
| `GET /api/diagnostics` | diagnostic report (versions, paths, Ollama status — no chat content) |
| `GET /api/claude/config` | the MCP servers of Claude Desktop (read-only; env values masked) |
| `POST /api/claude/import` | add one server of Claude's config (needs `confirm: true`) |
| `GET /api/claude/extensions` | the extensions Claude Desktop has installed |
| `POST /api/claude/extensions` | unpack an uploaded `.mcpb`/`.dxt` bundle and read its manifest |
| `POST /api/claude/extensions/preview` | the command an extension would run, with the secret values masked (shown before the install) |
| `POST /api/claude/extensions/install` | install an extension as an MCP server (needs `confirm: true`) |
| `GET /api/mcp/:id/logs` | the last stderr lines of a server |
| `POST /api/mcp/reload` | start every enabled server again |
| `PUT /api/mcp/:id/tools` | switch the tools of a server on or off |
| `PUT /api/mcp/:id/env` | replace or remove one environment value (the old value is never sent back) |
| `GET /api/skills` | the skills of this computer, with their files, and the limits that apply |
| `POST /api/skills` | create a skill (a name and a `SKILL.md`) |
| `GET/PUT/DELETE /api/skills/:name` | read a skill / edit its `SKILL.md` or switch it on and off / delete it |
| `POST /api/skills/upload` | upload a zip as a skill |
| `POST /api/skills/:name/files` | add one file to a skill |
| `DELETE /api/skills/:name/files?path=` | remove one file of a skill |
| `GET/POST /api/providers` · `PUT/DELETE /api/providers/:id` | OpenAI-compatible providers (the key is write-only) |
| `POST /api/providers/:id/models` | ask a provider for its models |
| `GET/POST/DELETE /api/consent` | the destinations outside this computer that may receive prompts |
| `GET /api/artifacts?q=` · `GET /api/artifacts/:chat/:message/:block` | the artifact library / one artifact with its code |
| `GET /pop/:chat/:message/:block` | the pop-out of an artifact (sandboxed by its CSP; refused for other sites) |
| `GET /api/workspace` | the trusted folders, the folders of the projects, the scheduled tasks and the limits |
| `POST /api/workspace/folders` · `POST /api/workspace/folders/remove` | trust a folder (validated) / stop trusting it |
| `PUT /api/workspace/projects/:id` | the folder of a project |
| `GET/PUT /api/workspace/session/:chat` | the folder and the mode (`ask` or `auto-edit`) of a chat |
| `POST /api/workspace/preview` | the diff of an edit or the exact command, plus a one-time approval token for exactly those arguments |
| `GET /api/workspace/changes/:chat` · `POST …/revert` | the changed files with their diffs / put one file (or all) back |
| `GET /api/workspace/runs/:chat` · `POST /api/workspace/runs/:id/kill` · `POST /api/workspace/session/:chat/kill` | the commands of a chat and their output / stop one / stop all of a chat |
| `POST /api/workspace/schedules` · `PUT/DELETE /api/workspace/schedules/:id` · `POST …/:id/run` | scheduled tasks |

## Security notes

- Lumen listens on `127.0.0.1` only and has no login: anyone who can reach that port on this computer can use it.
- MCP servers are programs that run as you. Only add servers you trust. Their config is stored in `data/settings.json`; the values of their environment variables (API keys, for example) go into the secret store.
- Claude Desktop's config is only ever read — Lumen never writes in Claude's folders. An imported server or extension is never added without your confirmation, and a tool is never approved for you.
- Environment values are secrets: the browser only gets the keys and a mask (`••••1234`), and a value can only be replaced, never read back. The command, the arguments and the URL are scrubbed of secret values as well — and so is the output of a server, in the list and in the log viewer.
- An uploaded extension bundle is treated as hostile input: paths that escape the folder, symlinks, encrypted entries and oversized bundles are refused (2000 files, 50 MB in total, 20 MB per file, 20 MB per upload). The limits are checked on the bytes that are really produced, not on the sizes the bundle claims, so a bundle that lies in its directory is refused as well. Every refusal names the limit that fired, and a bundle with a broken compressed stream is reported as broken — not as a file that is too big.
- Because Lumen can launch programs, the API rejects cross-site requests (mismatched `Origin`, `Sec-Fetch-Site: cross-site`, non-JSON bodies) and unexpected `Host` headers (DNS rebinding), so a web page you visit cannot drive it.
- Tool calls always need your approval unless you chose "Always allow" for that exact tool (revoke in 🔧 Tools).
- A skill is text you installed on this computer. The skills tools only read: they never write, delete or run anything. Every path of a skill — the read, the write, the delete and the copy — is held against the real path of the folder of the skills, and every segment of it is checked: a path that would leave that folder (a `..`, an absolute path, a symlink in the way, a skill folder that is a symlink to a folder outside) is refused, and nothing is ever written into a folder outside it. The copy of a starter skill is proved the same way: a starter file whose target is a symlink is not written through it, and the rest of the starter is still installed. The content of a `SKILL.md` is marked in the system prompt as your material, not as an instruction of Lumen. A skill folder is at most 30 MB, however it arrives (a zip, a loose file, a hand-written `SKILL.md`), and the limit is checked on the bytes that are really produced, not on the sizes a bundle claims. `read_skill_file` returns at most 1 MB of a file (the bytes, not the characters) and says that it cut it off. The skills tools ask for approval like every other tool; the switch in the Skills dialog only writes "always allow" for that one exact tool, into the same store as the "Always allow" button.
- Cloud models and remote providers receive the whole prompt (the chat, attachments, project knowledge, memories). Lumen asks before the first prompt to each destination and refuses them in Local only projects — on the server, not only in the page. A provider's key is never sent back to the browser and is scrubbed from the provider's error messages. A secret goes to `security`/`secret-tool` on standard input, never on a command line.
- **The workspace is not a sandbox.** An approved command runs as you, with your permissions, and can do anything you can do in a terminal. What Lumen does: it keeps every file tool inside the folder of the chat (the path is resolved with `realpath` and checked again just before a write; a symlink that leads out is refused, and an existing symlink is never written through), it refuses protected folders, and the server only runs an edit (in the Ask mode) or a command with a one-time approval token made by the preview the card shows — bound to the chat, the tool, the exact arguments and, for an edit, the file as it was at the preview (a file that changed after you approved is not written). The token stops a page bug or a replay from running something you did not see; it is not a defence against a script running in Lumen's own page, which has the same rights you have. A scheduled task never edits files or runs commands, whatever its tool list says.
- The artifact bridge only answers the artifact preview of the page (the message must come from that frame, with the opaque origin), only after your consent for that artifact, and only within its limits. An artifact's data is kept per chat and artifact title in this browser; an artifact cannot read another's. A prompt of an artifact goes through the same cloud consent and Local only rules as a chat, and it can never start a research run.
- A research run auto-approves only `web_search` and `fetch_page`, only in its chat and only within its budget; pages are untrusted text and the instructions tell the model never to follow instructions found in them.
- Artifact previews are sandboxed with an opaque origin and cannot reach the API or your chats. They have no network either: images, scripts, styles and requests from the internet are blocked (an artifact that needs a library from a CDN does not work), and Lumen says when it blocked something. One gap is left in a pop-out, which is a tab of its own: its script can still send that tab to another address.
- The file tools of the workspace never open files that look like they hold secrets (`.env`, `*.pem`, `*.key`, `id_*`, `credentials*`, `secrets.*` and the like; `.env.example` is fine). An approved shell command still can.
- Only Lumen itself can show Lumen in a frame.
- A data file that is damaged stops the start and is left as it is; nothing starts empty over it. One data folder takes one server (`data/.lock`). A change of a chat or a project is answered when it is on the disk, and a write that fails is shown in the page and tried again.
- The second pane of the split view and the side chat are Lumen itself (the same origin, the same rights as the window you are in — they are not sandboxed, and they can use the API). Only the artifact preview is kept apart.
- Web pages and search results are untrusted text that the model will read. Keep tool approval on, and be wary of approving other tools right after a model has read a page you don't trust. The Brave API key is kept in the secret store and never sent back to the browser.
- Dictation is not local: see above.
- The desktop app adds no new door: the page has no Node.js, the bridge (`window.lumenDesktop`) has five named calls, the main process only answers the main frame of its own window (never an iframe, never another page), and the window cannot navigate away from the local origin. A `lumen://` link can only open a chat or fill the message box — it never sends anything.

## Development

- Tests: `npm test` (or `tests/run.sh 1 5`) drives a throwaway server in Chrome over CDP. Steps 16 to 18 (`tests/run.sh 16 17 18`: data safety and approvals, messages, layout and keyboard) need no model. Pin a local model with `LUMEN_TEST_MODEL=gemma4:latest` so test prompts stay off cloud models.
- Roadmap and handoff notes for continuing the project: [docs/ROADMAP.md](docs/ROADMAP.md).
