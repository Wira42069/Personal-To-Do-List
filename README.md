# Keel

A personal, Notion-like to-do list that keeps each day pointed at what you really want from your life.

You write your day the way it comes to mind. Keel turns it into tasks, links each one to a long-term desire, and carries the plan into the tools you already use: your Obsidian daily note, a Notion database, Google Docs and Drive, Claude, ChatGPT, Gemini, and your own apps. When a short-term pull shows up, Keel helps you pause and choose on purpose.

A keel is the part of a boat below the waterline. You don't see it, but it's what stops a gust from pushing you off course.

## Start

Double-click **`Start Keel.cmd`**. The first run installs and builds everything (about a minute), then Keel opens at <http://localhost:5335>. Keep that window open while you use Keel; close it to stop.

From a terminal instead:

```powershell
npm install
npm run build
npm start
```

To have Keel start quietly whenever you sign in to Windows (so reminders, Obsidian sync and the Claude tools are always there):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-startup.ps1
```

Requires Node.js 20.19 or newer.

### As a desktop app

Run `npm run desktop` once (or `powershell -ExecutionPolicy Bypass -File desktop\install.ps1`). It puts **Keel** on your Desktop and in the Start menu. Opening it starts Keel quietly in the background if it isn't running and shows it in its own Edge window, with no tabs or address bar. Right-click it on the taskbar to pin it.

Closing the window leaves Keel running so your syncs keep working. **Stop Keel** in the Start menu saves everything and stops it. Add `-StartAtLogin` to start Keel in the background when you sign in to Windows, `-StartWidgetAtLogin` to also launch the floating Clock / Stopwatch widget at sign-in, or `-Remove` to take the shortcuts away. If it won't start, the reason is in `data\server.log`.

### Floating Clock / Stopwatch Widget & Context Sticky Notes

Run **`npm run widget`** or double-click **`Keel Widget`** (created by `desktop\install.ps1`, or `desktop\Keel Widget.vbs`). It compiles once into a tiny (~90 KB) native Windows Win32/GDI+ app (`data\KeelWidget.exe`) and runs as a **separate, ultra-lightweight desktop app** (~15–30 MB RAM, 0% idle CPU, zero Electron/DirectX overhead)—draggable, resizable, closeable, and working even when Keel's server isn't running yet.

- **Clock & Stopwatch:** Switch in 1 click between a crisp floating clock and a stopwatch (or press `Alt+Shift+S` from anywhere), with hover-only controls and optional live Deep Focus countdown.
- **Open Keel directly:** Click the compass button on the widget (or right-click → *Open Keel* / *Widget Settings…*) to open Keel straight away.
- **Opt-in Context Sticky Notes:** Toggle sticky notes on from the widget or **Settings → Desktop clock widget**, then press `Alt+Shift+K` (or click `+`) in any app, browser tab, Google Doc, or thread to attach a Markdown + clickable-checkbox sticky note that auto-pops silently without stealing focus. Checking off items or settling a flow feeds directly into Today's **Active flows** & **Morning Momentum**, and starting a Deep Focus session automatically silences surface pop-ups.
- **Live UI customizer:** Open **Settings → Desktop clock widget** for a live interactive preview with surface styles (*Frosted pill*, *Minimal card*, *Floating text*), Keel palette sync or custom colours/presets, transparency, idle dimming, size, roundness, and typography.

## A day with Keel

1. **Morning.** Open Today. Set how you want to feel today, then write your day in the box, one thing per line. Press **Plan my day** (or **Plan with …** if you've connected an AI).
2. **Sharpen it.** Press **Sharpen my plan**. Keel proposes an order with the critical work first, rewrites vague tasks as clear outcomes and gives each big one a "Start with" first step you can begin in five minutes. You tick what to keep and press **Use this plan**. Without an AI it still sorts by priority and by what serves your long-term desires.
3. **Think one through.** If a task still feels foggy, pick it under the list (or choose *Think it through* from its ⋯ menu). The **Thinking Corner** opens a short conversation: talk it out with your AI, answer Keel's guided questions, or just write. When it's clear, press **Make a plan**, edit the small steps, and **Add them to today**. They land right under the original task, which gets the first step.
4. **During the day.** Work down the list. Press ▶ on a task for a focus session that keeps its long-term desire in view. Each finished task drops a coloured mark on the bearing line that runs from your morning to your North Star.
5. **When something pulls at you** (scrolling, a game, a snack): press **Feeling a pull?** or `Alt+G`. Name it, ride out three breaths while the tide rises and falls, see which long-term desire it competes with, then choose: back to your task, a real five-minute break, or ten minutes of it on purpose. No judgment either way; Keel just keeps count of the waves you ride out.
6. **Evening.** Close the day with three short answers. They go to your journal, your Obsidian daily note and your Google journal doc. With an AI connected, Keel can write a short note about the day.

When you come back after a while away it tells you what you were working on and why it matters. All of this is adjustable in Settings.

**All tasks** shows every task as a table or a board. Drag a row by its handle to reorder it; dropping it among another day's tasks moves it to that day.

**Colours:** Settings has five palettes, each in dark and light: Obsidian (black and purple, the default), Gemini blue, Claude orange, ChatGPT monochrome, and Sea glass (Keel's original green-blue).

### Morning launch, inbox, calendar and library

- **Morning launch.** Until 1 pm (adjustable), Today opens with the shape of the day: classes, the nearest deadlines and exams with days left, and up to four candidates for *the one thing that would make today count*. Pick one, write the first two minutes of it, and press **Start 50 minutes of deep work** or **Just 2 minutes**. The one thing stays pinned at the top of Today and in your Obsidian daily note.
- **Inbox** (`Alt+I` from anywhere). Catch ideas, interests, books and questions one per line. Keel guesses the kind and the area of life (study, career, mind, social, body, systems, life). Then place each one: Today, This week, This month or Someday, or turn it into a task. Ideas left unsorted for a week get a small marker.
- **Calendar.** A month view of classes (weekly repeats), exams, deadlines and events, together with each day's tasks. Import or export `.ics`.
- **Library.** Keel reads the books in your reading-list folder (PDF and EPUB, on your computer only) by Jung, Dostoevsky, Nietzsche, Piaget, Peterson, Kierkegaard, Frankl, Neumann, the Stoics, Tolstoy, Campbell and craft authors, and keeps a few hundred passages from each. The morning launch shows one matched to your one thing; the Library page lets you draw by figure or character (Alyosha, Zosima, Myshkin, Ivan…), search, keep favourites, and ask *What are you facing?*. With an AI connected the answer is built only from those passages. Passages never appear as pop-ups.

### Writing your day

| Write | Keel understands |
| --- | --- |
| `draft chapter 3 2h`, `reply to Sam 15m`, `1h30 edit outline` | length |
| `gym at 6pm`, `standup 9:30am` | time |
| `call the bank tomorrow`, `book flights friday`, `next week`, `someday` | day |
| `run 5k #health`, `#writer` | links a long-term desire by its tag, or any word of its title |
| `pay rent !!`, `(urgent)` | priority |
| `send report -- attach the Q3 numbers` | notes |
| `- [ ] task`, `- [x] done task`, numbered lists | checklists from anywhere |

Words you list on the North Star page (like *chapter, draft, edit*) link matching tasks automatically.

### Keyboard

`Ctrl+K` search and commands · `Alt+G` feeling a pull · `Alt+N` write my day · `Ctrl+Enter` plan · `Alt+↑/↓` move a task · `/` block menu in pages

## Connections

Everything is set up from the **Connections** page inside Keel. Notes on each:

### BinusMaya

Connections → **BinusMaya** → **Sign in** opens an Edge window; sign in once with your campus account. Keel keeps that session in `data/binusmaya/profile` and reads your class schedule and assignment deadlines into the calendar every few hours. There's no public API, so Keel reads the same data the site loads; the last raw read is saved in `data/binusmaya/last-capture.json` if something comes out wrong. **Forget sign-in** deletes the session. If you close the window without signing in, Keel notices and you can press **Sign in** again; **Cancel** stops a sign-in that's still waiting.

### Claude CLI, T3 Code and OpenMausBot

Connections → **Claude CLI, T3 Code and OpenMausBot** installs Keel as a user-scope MCP server for Claude Code plus a `keel` skill in `~/.claude/skills`. Any of those apps can then read your morning brief, set the one thing, catch ideas, add calendar events and search your library.

### Obsidian (two-way)

Paste your vault folder and press **Connect vault**. Keel reads your Daily Notes (or Periodic Notes) settings and writes today's plan into your daily note between two hidden markers (`%% keel:start %%` and `%% keel:end %%`). The rest of the note is yours and is never touched.

- Tick a box in Obsidian, rename a task, or type a new `- [ ] line` inside the Keel section: it shows up in Keel within seconds.
- Each task links to its desire (`[[Become a writer]]`), and Keel keeps one note per desire in `Keel/North Star/`, so Obsidian's backlinks show every day you worked toward it.
- `Keel/Inbox.md` holds your inbox under *To sort, Today, This week, This month, Someday*. Move a line to another heading to place it, tick it to close it, or type a new `- [ ]` line to catch an idea from your phone.
- The daily note also lists the one thing, the day's schedule and what's coming up.
- Keel waits a few seconds after you stop typing in a note before it reads or writes it.

### Notion (two-way)

1. Create an internal integration at <https://www.notion.so/profile/integrations> and copy its secret.
2. In Notion, open a page, choose ⋯ > Connections, and add your integration.
3. In Keel, paste the secret, then paste that page's link and press **Create** (or paste an existing database's link and press **Use**; Keel adds any columns it needs).

Keel mirrors tasks into the database. Ticks, renames, date changes and new rows you make in Notion come back into Keel (checked every 2 minutes, or press Sync now).

### Google Docs and Drive

Google requires personal tools to use your own sign-in app. It's a one-time, five-minute setup, described step by step on the Connections page: create a Google Cloud project, enable the Docs and Drive APIs, and create an OAuth client of type **Desktop app**. Paste the client ID and secret, then **Sign in with Google**.

Keel then keeps a **Keel today** doc that always shows today's plan, appends each closed day to a **Keel journal** doc, and (optionally) backs up your data to a Keel folder in Drive. It uses the `drive.file` permission, so it can only see files it created.

If Google rejects the redirect address, create a **Web application** client instead and add `http://127.0.0.1:5335/api/integrations/google/callback` as an authorized redirect URI.

### AI models and assistants

There are three ways to bring AI in, and you can use all of them:

1. **Your AI inside Keel.** Under *Your AI*, choose one provider. It powers *Plan with…*, *Sharpen my plan*, the Thinking Corner partner, *Break into steps* and day summaries. Use *Load models* to pick from what your account offers.

   | Provider | What it needs | Default model |
   | --- | --- | --- |
   | Claude Pro | Claude Code (`claude`), signed in with your Claude Pro/Max account; no key and no API bill. Keel turns off its tools, skips your Claude Code settings and saves no sessions | `haiku` at high effort (or `sonnet`, `opus`) |
   | Claude API | API key (or `ANTHROPIC_API_KEY`) | `claude-opus-5-5`, with Anthropic's server-side fallback if Claude declines a request |
   | ChatGPT (OpenAI) | API key (or `OPENAI_API_KEY`) | `gpt-5-mini` |
   | Gemini | API key (or `GEMINI_API_KEY`) | `gemini-flash-latest` |
   | Antigravity (Google AI Pro) | The Antigravity CLI (`agy`), signed in once; no key. Keel runs it in an empty folder, never approves tools, and deletes its requests from your Antigravity history | `gemini-4-hydrogen-high` (also Neon, Carbon, and the Claude models your plan includes) |
   | OpenRouter | API key (or `OPENROUTER_API_KEY`) | `openrouter/auto` (any model OpenRouter offers) |
   | Mistral | API key (or `MISTRAL_API_KEY`) | `mistral-small-latest` |
   | DeepSeek | API key (or `DEEPSEEK_API_KEY`) | `deepseek-chat` |
   | Cloudflare Workers AI | Account ID and a Workers AI API token (or `CLOUDFLARE_API_TOKEN`) | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
   | Ollama (local, free, private) | Ollama running on this computer; no key | `llama3.2` (run `ollama pull llama3.2` first) |

2. **MCP: Claude Desktop, Claude Code, Antigravity CLI, Codex.** On the Connections page, press *Add to Claude Desktop*, *Add to Antigravity* (writes `~/.gemini/config/mcp_config.json`) or *Add to Codex* (Keel backs up each config file first), or run the Claude Code command it shows:

   ```powershell
   claude mcp add keel --scope user -- node "D:\My own programs\Personal To Do List\server\mcp.js"
   ```

   Then just talk: *"what's on today?"*, *"add call the bank tomorrow to my list"*, *"plan my day around my North Star"*, *"I keep opening YouTube"*. Tools: `keel_get_today`, `keel_add_tasks`, `keel_plan_day`, `keel_complete_task`, `keel_update_task`, `keel_get_north_star`, `keel_add_goal`, `keel_log_pull`, `keel_week_review`, `keel_save_reflection`, `keel_search`, plus a *plan my day* and an *evening reflection* prompt. If Keel isn't running, the MCP server starts it.
3. **Any chat in the browser** (claude.ai, chatgpt.com, gemini.google.com). Press **Copy my context** (or the clipboard icon on Today), paste it into a chat, and the assistant knows your long-term desires and today's plan. Its answer comes back as a checklist; press **Paste a plan back** to turn it into tasks.

Tip: turn on **Folder export** pointed at your Google Drive folder, and Claude, ChatGPT and Gemini can read `Keel/North Star.md` through their Google Drive connections.

### Folder export

Writes `Keel/Daily/<date>.md`, `Keel/North Star.md` and `Keel/keel-backup.json` into any folder. Point it at Google Drive for desktop (`G:\My Drive`), OneDrive or Dropbox to have your plan on every device.

### Your own apps

Anything on this computer can use Keel's API at `http://localhost:5335/api`, no key needed:

```powershell
curl.exe -X POST http://localhost:5335/api/capture -H "Content-Type: application/json" -d '{\"text\": \"stretch 10m #health\"}'
```

| Endpoint | What it does |
| --- | --- |
| `GET /api/today` | Today's plan, North Star and unfinished tasks |
| `POST /api/capture` `{ text \| tasks[], date? }` | Add tasks written naturally |
| `POST /api/plan` `{ text, intention?, useAi? }` | Plan the day (same as the Today box) |
| `POST /api/pulls` `{ text, intensity?, prompt? }` | Log a short-term pull; `prompt: true` opens Keel's grounding screen |
| `GET /api/pulls/:id` | See what was chosen (`rode`, `break`, `allowed`) |
| `GET/POST/PATCH/DELETE /api/tasks`, `/api/goals`, `/api/pages` | Everything else |
| `GET /api/context` | The Markdown briefing for AI chats |
| `GET /api/events` | Live updates (Server-Sent Events) |

- **Python:** `examples/keel_hook.py` wraps this. For a game timer: call `keel_pull("Opened <game>")` when a game starts, and optionally `keel_wait_for_choice(...)` to act on what you chose.
- **Terminal:** `npm link` once, then `keel`, `keel add "call mom 15m"`, `keel done 2`, `keel pull "scrolling"`, `keel week`, `keel context | clip`.
- **Webhooks:** Keel POSTs `{ event, at, data }` to your apps on `task.completed`, `day.planned`, `pull.created` and more. Add a secret and each message is signed (`X-Keel-Signature: sha256=<HMAC of the body>`).
- **Web apps hosted elsewhere:** list their origin under *Your own apps* and send the API key as `Authorization: Bearer <key>`.

## Your data

- Everything lives in `data/keel.json` in this folder (set `KEEL_DATA_DIR` to move it). Keel keeps a backup per day for the last 14 days in `data/backups/`. Export and import from Settings.
- API keys and tokens are kept separately in `data/secrets.json` and are never exported or shown in full.
- Keel listens only on this computer (`localhost`) and refuses requests from other websites, so a page you visit can't read or change your list.

## Developing

```powershell
npm run dev    # server with auto-restart + hot-reloading UI at http://localhost:5173
npm test       # parser, Obsidian two-way sync, Notion sync and OpenAI-compatible providers (against local stand-ins)
```

| Folder | Contents |
| --- | --- |
| `server/` | Data store, API, natural-language parser, AI providers (`ai/`, OpenAI-compatible ones in `ai/compat.js`), integrations (`integrations/`), MCP server (`mcp.js`) |
| `web/src/` | React UI: views (Today, Thinking Corner, North Star, All tasks, Journal, Pages, Connections, Settings); colour palettes in `palettes.css` and components |
| `bin/keel.js` | Command-line tool |
| `examples/` | Python hook for your own tools |

Set `KEEL_PORT` to use a port other than 5335.

## Troubleshooting

- **"Port 5335 is already in use"**: Keel is probably already running (perhaps started by Claude Desktop). Open <http://localhost:5335>.
- **Claude Desktop doesn't show Keel**: quit Claude completely from the tray icon and reopen it.
- **Notion says it can't see a page**: share that page with your integration (⋯ > Connections).
- **Obsidian changes don't come back**: check that *Read changes I make in Obsidian* is on and that you edited inside the Keel section of today's note.
- **Everything else**: the *Activity* panel on the Connections page lists recent syncs and errors.
