# Emuera.ts

A TypeScript/Node.js interpreter for Emuera/eramaker ERB, with a browser terminal.

## Agent QA MCP

### Built-in live access

Ordinary browser and desktop servers expose Streamable HTTP MCP at `/mcp` on
their existing loopback port. There is no second listener or standalone process
to start. **Settings > Agent access** displays the full endpoint, including the
desktop app's dynamically assigned port.

```sh
claude mcp add --transport http era-live http://127.0.0.1:3003/mcp
```

Local HTTP clients such as VS Code can connect directly. For local stdio
integrations, launch the adapter:

```sh
node /absolute/path/to/era/dist/mcp.js --connect http://127.0.0.1:3003/mcp
```

The workspace `.mcp.json` registers `era-live` as a persistent HTTP connection
to the default port, alongside the isolated `era-qa` server. Enable `era-live`
in the MCP client while the game is running. Retain the same MCP session across
user requests: one approval allows repeated reads/actions/mutations.
Do not create a new client or call `qa_finish`/HTTP DELETE after every tool call.
Those explicitly end approval and force a new pairing. A one-off connection
check is not a replacement for registering the live endpoint with the client.
Do not automatically approve a new connection just because its self-reported
name matches a previously approved agent.

For example, Claude Desktop's local configuration can use:

```json
{
  "mcpServers": {
    "era-live": {
      "command": "node",
      "args": ["/absolute/path/to/era/dist/mcp.js", "--connect", "http://127.0.0.1:3003/mcp"]
    }
  }
}
```

Use the port displayed by the running game. Cloud remote connectors cannot
reach localhost; do not expose this debugger through a public listener/tunnel.
The adapter never starts another game and never launches a browser.

Initialization/tool discovery can happen before approval, but game reads and
actions are locked until the player allows access in the open game. Start a game
first; the library alone cannot approve access. The displayed client name is
self-reported, not a verified identity. Approval is bound to that browser's
unguessable game session. Debug requests additionally require a random scoped
capability. MCP requests use a random transport session ID; foreign HTTP origins
and non-loopback Host headers are refused. Keep session IDs and tokens private.

The popup's **Always approve any local agent** checkbox is applied when **Allow**
is clicked, storing `era-typescript.agent-auto-approve` in browser localStorage.
Checking it alone does not grant access or save the preference. With this enabled,
that browser approves any local agent's pending pairing request for its current
game without opening the popup, including after reloads or new game sessions.
It is not trust in a client name. The preference is scoped to the browser
profile and origin (including port), not saved in native game saves.
**Always approve any local agent** in Agent access can turn this off without
ending current access; **Disconnect** both revokes access and clears the
preference. Automatic approval still follows the normal session-bound server
approval flow, one-client limit and pairing cooldown.

Only one live client is allowed per application server. Pairing prompts are
rate-limited to one per minute; pending approval requests have no timeout and
remain available until approved, denied, explicitly disconnected, or the server
shuts down. The cooldown limits new requests, not time allowed to answer a popup.
The browser polls for commands and maintains an approval heartbeat; access
expires after a minute without it. **Disconnect**, denial, HTTP session deletion,
and `qa_finish` revoke access. A changed/restarted game needs fresh approval.
`qa_finish` does not stop the player's game. Switching games invalidates the old
binding; active sessions and local agent clients are trusted on this machine,
not protected from a malicious process already able to read browser memory.

Live mode uses the actual player's runtime and normal stores, not memory
copies. Variables, expression evaluations and `#FUNCTION(S)` calls immediately
change that runtime and can be saved by normal gameplay, without changing native
`.sav` layout. Display history is resynchronized after a debugging mutation;
this is not a rerun of the game's display routine. An already-prefetched wait
must be consumed before debugging; it is never silently advanced or discarded.
Automatic advancement, wait timers, prefetch and background encounter AI are
disabled while connected; auto-advance stays off after disconnect.

Live observations and actions go through the open tab. Click/fill/select/scroll
are DOM operations with stale-reference, enabled-state and hit checks, not
trusted OS input. Live keyboard actions support Enter/Space activation only;
real hover and full keyboard testing require isolated graphical mode.
`qa_screenshot` captures the actual Electron window in the desktop app; it
explicitly errors in an ordinary browser. Use isolated graphical mode or your
client's browser tools for browser-hosted screenshots. Live `qa_report` writes
an observation JSON file, without a screenshot or isolated-driver action log.
`qa_start` and `qa_load_save` are isolated-only; use normal game controls to
restart/load a live run. Commands time out after 30 seconds; if an outcome is
unknown, observe before retrying a mutation.

`qa_context` returns the approved game's identity, absolute game/ERB/CSV/hotpatch
paths, loaded routine source filenames, and debug/isolation mode. No paths or
game state are exposed through this tool before approval. Agents use their own
file tools to edit these sources; this MCP server has no source editor. Game logic
belongs in upstream ERB files, hotpatches only in browser GUI changes.

### Script hot reload

After a game starts, browser/desktop and isolated servers watch its ERB directory
and configured GUI hotpatch directory recursively for ERB/ERH changes. Saves are
debounced for 250 ms. A content-hash scan detects edits, additions, atomic renames,
and deletions, then loads and checks fresh script definitions before swapping.
Both normal and active debug-mode games are updated. Reload is independent of
MCP and never writes scripts or saves.

`qa_reload` returns `revision`, `watching`, `roots`, `events`, `last`, `truncated`,
and `runtimeError`. Each event has a revision, timestamp, status (`reloaded` or
`error`), absolute changed file paths, changed routine names, and diagnostics with
file/line/message. Events are incremental since that MCP client's previous call;
`last` retains the latest outcome even when there are no new events. The last
100 events are retained; `truncated` reports a gap. Each event's `durationMs`
measures scan/load/check time, excluding the debounce; successful server log
messages include this timing too. `runtimeError` is the current
runtime snapshot's error, if any. Watch, scan, load and syntax-check failures are
logged to the server and included as error events, not success-shaped reloads.
An error event is a successfully retrieved report, not an MCP transport error.
The game's colored top-bar animation runs while scripts reload. Its status line
shows completion or errors once per reload; the next normal status message
replaces the notice.
After a successful reload, an idle main command screen or SHOP prompt (eraTW's
pre-wakeup screen) redraws automatically using the new routines. Other dialogs
and in-progress input/render operations are left alone. Redraw runs the game's
normal display routines, not a player command; it is not a side-effect-free
replay. At the main command screen, queued character actions run as on a normal
screen refresh.
`qa_reload({scan: true})` scans immediately and waits for any pending scan/reload.
Unchanged files aren't reloaded; after a failed reload, fix/save the source and
scan again. Tool calls remain subject to ordinary live-game approval.

Existing variables and suspended execution frames are retained. Active routines
finish their old instructions; future calls resolve new routine definitions.
Unchanged routines retain their static variables; changed routines start new
static scopes. JIT/native intrinsic optimizations are disabled on reloaded
runtimes to avoid executing stale optimized code. Ordinary edits syntax-check
only changed routines, using the full game's symbols for lookups. Header/macro
changes check all routines because they can affect otherwise unchanged code.
Pre-existing syntax diagnostics are tolerated; newly introduced syntax diagnostics
reject the replacement set.
This is deliberately best-effort: no execution-position migration, state rollback,
or structural variable migration. ERH macros reload, but global declarations and
array sizes are not reapplied to existing variables. Restart for declaration,
CSV/ERD, configuration or resource changes and whenever mixed old/new code causes
trouble. Reload never advances input, discards prefetch, or reruns display routines.
New output appears when gameplay next calls the edited routine. Native `.sav`
layout and serialization are unchanged.

### MCP setup

`era-qa` speaks standard MCP over stdio, without any VS Code APIs or dependency
on the built-in character AI. It works with Claude Code, Claude Desktop,
VS Code/Copilot, and other clients supporting local stdio MCP servers.
Start with `qa_games` and `qa_start`.

Build with `npm install` and `npm run build`, then add it to Claude Code:

```sh
claude mcp add --transport stdio era-qa -- node /absolute/path/to/era/dist/mcp.js
```

For Claude Desktop, merge this into its `claude_desktop_config.json` and restart
the client. Other clients using `mcpServers` can use the same configuration:

```json
{
  "mcpServers": {
    "era-qa": {
      "command": "node",
      "args": ["/absolute/path/to/era/dist/mcp.js"]
    }
  }
}
```

Replace paths with your installation, and use an absolute Node executable path
if a desktop client's PATH does not include Node. On Windows, use forward
slashes or escape backslashes in JSON paths. No working-directory setting is
required when using an absolute script path. This repository's workspace-root
`.mcp.json` uses the portable `mcpServers` format and launches `node dist/mcp.js`
from the workspace root. Run `npm run build` before connecting and after source
changes. Open the repository itself as the workspace root. This replaces the
legacy `.vscode/mcp.json`: no `cwd` or VS Code-only `${workspaceFolder}` variable
is needed. If VS Code still shows the old entry, reload the window and enable
the workspace-root server in MCP settings; remove any separately copied legacy
`era-qa` entry from your personal configuration. Other clients launching from
another directory should use the absolute-path configuration above.

For source development,
use `node --import tsx src/mcp.ts` from the repository root. npm scripts are also
available as `npm run --silent mcp` and `npm run --silent mcp:prod`; the `--silent`
is important because stdout must contain only MCP JSON-RPC. Game/loader logs go
to stderr. No ordinary application server needs to be running.

The MCP process owns a separate loopback HTTP server, random debugger token,
browser context, and in-memory save/global/voice stores. It never attaches to the
player's server or modifies their saves. Scripts/resources come from the normal
library: by default `GAMES/` beside this installation's source/build directories,
not the client's working directory. Set `ERA_QA_GAMES_DIR` (or `ERA_GAMES_DIR`)
to override it; generic MCP configurations accept an `env` object alongside
`command`/`args`. There are no source-editing tools, and library installation is
disabled in this QA instance. Use the agent client's own coding tools to change
source and `qa_reload` to inspect automatic reloads or trigger a scan. Closing the MCP connection
disposes the browser and server.

Graphical mode uses a detected Chrome/Chromium installation or Playwright's
Chromium. Set `ERA_QA_BROWSER` to an executable path, or install the bundled
browser with `npx playwright install chromium`. `headed: true` shows the QA
window. External browser requests are blocked; QA does not invoke external LLM
services. Normal application LLM settings are not copied.

| Tool | Purpose |
| --- | --- |
| `qa_games` | Installed game IDs and component fixture names. |
| `qa_context` | Running game identity, game/ERB/CSV/hotpatch paths and loaded routine source filenames. |
| `qa_reload` | `{scan?: boolean}`; incremental script reload/error feedback, latest outcome and current runtime error. A manual scan waits for reload without advancing gameplay. |
| `qa_start` | `{game?, fixture?, graphical: true, headed: false, viewport: {width: 1440, height: 900}}`; replaces the driver's previous run. |
| `qa_observe` | Rendered controls with refs, names, values, availability, geometry and hit testing; text, runtime status, layout/browser/network errors. Headless mode returns runtime state and candidate command values instead of DOM controls. |
| `qa_act` | `{action: {kind: "click" \| "hover" \| "fill" \| "select" \| "press" \| "scroll", ...}}`; real Playwright interactions. Ref-based actions use the latest observation. |
| `qa_input` | `{value: "7"}` sends direct Emuera input; empty input continues a wait; `{timeout: true}` explicitly expires a timed wait. This bypasses browser event handlers. |
| `qa_debug` | `{command: ...}` using the shared debugger commands below. |
| `qa_load_save` | `{file: "/absolute/path/save01.sav"}` imports a native save into memory and runs normal native-load hooks/compatibility checks. The source bytes are unchanged. |
| `qa_screenshot` | Actual browser viewport as a PNG MCP image. |
| `qa_report` | Persistent local JSON observation/action/error report plus screenshot; returns paths under a new temporary directory. Capture before finishing. |
| `qa_finish` | Disposes the driver's browser and session. Memory saves last only for this MCP process. |

Graphical actions wait for the application's busy/rendering state, font/image
readiness and two animation frames, not a fixed sleep or network-idle heuristic.
Control refs are invalidated by a new observation, session, step or renderer
pass. Hidden/history controls are excluded; off-viewport controls remain listed
so Playwright can scroll to them. Disabled controls and obstructed clicks are not
force-activated. Browser timers, runtime prefetch and background encounter LLM
reactions are disabled in QA; use explicit timeout input. Sprite animation still
runs, so this is not a deterministic execution checkpoint or pixel-baseline
system. RNG seeding controls the game's random stream, not its wall clock.

### Shared runtime debugger

The authenticated `/api/debug` endpoint accepts `{session, step, command}`.
Ordinary application instances always return 404; only opt-in QA instances
expose the authenticated debugger. Stale steps are rejected. Debugger mutations,
including failed function calls that may have partial side effects, advance the
step and are replayed through the existing renderer history.

Examples of `command`:

```json
{"action":"state","expressions":["DAY","TIME","FLAG:0"]}
{"action":"variables","search":"CFLAG","offset":0,"limit":100}
{"action":"functions","search":"HOTPATCH_","offset":0,"limit":100}
{"action":"read","expressions":["FLAG:(1+1)","CFLAG:TARGET:7398"]}
{"action":"write","target":"FLAG:0","value":{"type":"integer","value":"42"}}
{"action":"write","target":"STR:0","value":{"type":"string","value":"Example"}}
{"action":"evaluate","expression":"MAX(FLAG:0, 10)"}
{"action":"call","name":"MY_FUNCTION","arguments":["42","\"text\""]}
{"action":"seed","value":"1234"}
```

Integers use decimal strings to preserve all signed 64 bits. Reads reject
function calls, increments and RAND; evaluate/call explicitly allow side effects.
Assignments use normal variable type, constant, dimension and named-index
validation. Global and character variables are accessible, not suspended
routine-local frames. Routine discovery includes source locations, parameters
and function type. Calls must obey normal `#FUNCTION(S)` restrictions; they cannot
replace arbitrary suspended game routines. Evaluation temporarily disables JIT,
uses at most one million interpreted instructions, and restores the paused
instruction budget/source afterward. Mutations do not automatically rerun game
display routines. A prefetched continuation must be consumed before debugging.

### End-of-command acknowledgement

The browser runtime adds a fallback Continue wait after TRAIN's `EVENTCOMEND`
only when no input occurred during that event and visible output remains since
the last input. Blank/whitespace-only lines, input echoes and output removed by
`CLEARLINE` do not require acknowledgement. Text, HTML content and pictures still
do. Explicit ERB waits (`WAIT`, `PRINTW`, timed waits and others) are preserved,
even when they print no text. This is a deliberate browser UX difference from
Emuera's unconditional fallback wait.

### TW midday quick saves

The quick/controller menu exposes **Quicksave** at TW's system TRAIN
command prompt, and **Quickload** throughout the running game, including its
title screen. Quicksave is also below Config on the main screen; neither action
appears in the burger menu. Saving replaces the slot without confirmation;
loading confirms loss of unsaved progress. `/api/midday/save` and `/api/midday/load` require the current
session and step; demos and other games are rejected. The single
`midday.erasuspend` slot is written atomically through the existing save store.
It contains normal `Variables.exportSave` game data, declared SAVE containers
(MAPs, XML documents and DataTables), and interaction history. The game data
already includes temporary built-ins such as TFLAG, TCVAR, TEQUIP and PALAM;
midday loading skips TRAIN's reset of these arrays. It does not capture
declarations, routine statics, random sequence, graphics or renderer history.
Earlier immutable interaction events remain in the game's `era-history.json` archive.
Native `.sav` files and layouts are not changed.

After recording a delivered snapshot at a safe TRAIN prompt, the server uses the
an automatic quicksave when at least 240,000 ms have elapsed since
the latest native or quicksave write. Runs without saves start timing at their
first delivered snapshot. Returning from events or refreshing the main menu
checks the deadline; replaying a saved view does not. There is no idle timer
or tab-switch/blur trigger. Capture clones the game data at
that prompt, then a one-shot worker encodes both
suspend layers and writes an atomic temporary file while the response returns.
Only the final rename runs on the server thread. At most one automatic save per
game is in flight. A newer native/quicksave write makes the older job discard
its temporary file; manual quicksave, quickload and Continue wait for an in-flight
job and recheck the request's session/step before proceeding.
File and memory stores track game-save write generations as well as timestamps,
so same-millisecond writes are detected; unrelated history writes do not cancel
an autosave.
Failed writes are logged and do not reset the deadline. A `quicksavePending`
snapshot starts a single `/api/quicksave/status` wait (not polling), so failures
appear in the browser even while the player reads. Errors can also be returned
as `quicksaveError` on the next snapshot. Manual quicksave remains synchronous.

The server console logs `[era quicksave]` start/completion messages for automatic
and manual quicksaves, including game, step, file size and capture/encoding/write
times in milliseconds. `[era autosave]` logs native autosave start and
completion/interruption with total elapsed time and whether `SYSTEM_AUTOSAVE`
handled it. These are backend logs (the terminal running the server), not browser
DevTools logs. Automatic `captureMs` includes the worker-message clone;
`encodeMs` covers encoding, and `totalMs` includes worker startup.
Native autosave scheduling and its save format are unchanged.

The TW title's **Continue** button calls `/api/continue`. `latestGameSave`
compares save-store modification times for `save<number>.sav` (case-insensitive,
including autosaves) and `midday.erasuspend`. Midday wins only with a strictly
newer timestamp; native wins ties. Global/character saves and unrelated files
are excluded. Selection is repeated on click so newly written saves are included.
Native Continue uses the same restore helper and EVENTLOAD/SHOP flow as LOADDATA;
midday loads game data into a new runtime and rebuilds the main screen. Missing, corrupt or incompatible selected
saves produce explicit errors rather than falling back to older progress.

Loading uses native game-code/version compatibility and variable-import rules:
current declarations and dimensions are authoritative. `HOTPATCH_MIDDAY_LOAD`
rebuilds TW's title-initialized talent maps and loads global preferences.
SYSTEM_LOADEND and EVENTLOAD then run normally, followed directly by TRAIN.
It skips SHOP, EVENTTRAIN and TRAIN's start-of-day variable/stain resets.
SHOW_STATUS and SHOW_USERCOM rerun, and available commands are recomputed.
Load/display hooks may rebuild or migrate data; the engine does not start
another day. Arbitrary event stacks, CALLTRAIN,
and prefetched waits cannot be saved. This is deliberately TW-only until other
games' safe continuation points are verified.

The internal V8 format in `src/suspend-format.ts` has a versioned header and
SHA-256 integrity check. Version 2 stores game data without a script fingerprint.
Version 1 frozen quicksaves can also be read: their variables and SAVE containers
are converted to game data, discarding execution state and old declarations.
The outer game ID and normal game-version rules still reject other games or
unsupported versions. Loads use the current session's debug mode.
Suspend files are not editable/native saves; keep regular saves for
cross-engine transfers.

Games live under `GAMES/`: eraToho The World (`GAMES/anon-tw-anon-tw_eng-modding`,
the default), eraTohoK (`GAMES/eraTohoK/eraTohoK-master`) and eraRanceK
(`GAMES/eraRanceK`). `KNOWN_GAMES` in `src/loader.ts` fixes their ids, titles
and hotpatches; the server offers each one whose directory exists. At startup it
also offers any other folder in `GAMES/` that holds `ERB/` and `CSV/`, directly
or one level down (e.g. an unzipped `name/name-master`), titled and identified
by the folder name. Use **Refresh library** after adding a game; a restart is not required.
eraToho The World is also recognized under any folder name (for example a
`git clone` into `GAMES/anon-tw`): first by a Git `origin` of
`Legis1998/anon-tw`, otherwise by `CSV/GAMEBASE.CSV` code `7153` and title
`eraThe World AnonTW`. eraNAS shares that GAMEBASE, so a folder or origin
repository named `pops-tw…` is never treated as eraTW (`identity` in
`KNOWN_GAMES`). The standard folder keeps the `tw` id if several copies exist;
other copies get folder-based ids but still receive the hotpatches.
Folders that are renamed or removed drop out of the library when it is listed or
refreshed. Starting such a game returns a 404 that asks the player to refresh.
Startup and library refresh only discover game folders. Scripts, CSV tables,
resources and hotpatches load on first access to that game (play, demo,
compatibility checks or sprite lookup). Starting play enables script hot reload;
other loaded data remains cached for the server's lifetime.
Concurrent requests share one load; a failed load affects only that
game and can be retried after repairing its files. Debug games are separately
loaded and cached when requested. The runtime listing reads only configuration
files to preserve each game's display defaults, without loading its scripts or
CSV tables. Raw resource requests serve files directly without loading the game.
Standard folder names are matched case-insensitively, including `erb/`, `csv/`,
`Resources/` and `Sound/`, on Linux as well as macOS/Windows. Files are not renamed.
ERB files normally load in each directory before its subdirectories.
`SearchSubdirectory` (Japanese:
`サブディレクトリを検索する`) controls recursion and defaults to off; config layers
apply before discovery. Filenames currently use deterministic case-insensitive
code-unit order, not full .NET culture collation or EE's `#`-folder priority.
An EEv56 Wine probe confirmed that scripts under `#` folders can run before
root scripts. The AnonTW installation checked here has no such ERB folders.
Script and data CSV reads use batches of up to 16 files, with indexing and errors
still processed in discovery order. Headers are indexed before scripts, and
duplicate-function/character precedence is unchanged. Read-ahead source text is
limited to one batch rather than retaining every file. Text decoders are reused
without streaming state; UTF-8, UTF-16LE and Shift-JIS detection is unchanged.
Character templates (`Chara*.csv`, including subdirectories) follow native
Emuera's literal comma splitting: quotes and inline semicolons are retained as
text, and an unmatched quote does not prevent loading. Full-line semicolon
comments are ignored. Other data CSVs retain quoted-field parsing, including
escaped quotes and quoted commas or semicolons.
As in Emuera, a non-event function defined
twice keeps its first definition and the later one is reported in the
loader diagnostics; only the system `EVENT*` functions may have several.
Game scripts, data, and images are read in place and are not bundled or copied.
Bugs in the game itself (reproducible in real Emuera) are fixed in the game
files and recorded, with a reapplicable patch, in
[game-patches.md](game-patches.md). Presentation improvements, such
as a browser-friendly Palam grid and a paneled main screen, are ERB hotpatches loaded from `hotpatch/`
that leave the game files untouched; see [hotpatches.md](hotpatches.md).

**The real title and custom-character creation work. Full gameplay is not yet
supported.** The unmodified `@SYSTEM_TITLE` executes its startup calls, builds
the talent maps, renders all 35 title-image strips, displays version information
and a random tip, and reaches `INPUT`. Start Game now performs a real reset,
loads the character templates, dispatches `EVENTFIRST`, initializes the full cast,
and reaches mode selection. Choose Custom Character, press Enter at the intro,
and use the actual character editor (including renaming the player). Finishing
and confirming reaches dialogue selection and then map preference. Achievement
initialization now completes with real tables and legacy-achievement checks.
The verified path continues through housing setup: the colored map renders,
a location and room can be chosen, and the run reaches the pre-game settings
menu ("Re-customize yourself") before the day-to-day game loop. Pre-defined-character
selection is not yet supported end to end. Native binary saves can be loaded;
the bundled slot-0 regression reaches the game's `EVENTLOAD` and gameplay input.
Unsupported operations stop with their source filename and line.

Runtime errors also include a **Copy debug report** button. Reports contain the game folder/version,
debug/JIT settings, triggering action and input kind (not the submitted value), current instruction
(truncated to 500 characters), up to 16 active routines, instruction/output budget counters,
deferred-output count, and last loaded save slot. HTTP reports also identify the registered game,
session, and response step. Output sizes count serialized characters, not
UTF-8 bytes. The context is captured before routine unwinding, including errors inside expression
functions and compiled calls.
In development mode, the server synchronously writes an `[era execution]` breadcrumb before
start, input, timeout, and prefetch requests. It includes the PID, game/session/step, action,
debug setting, and heap/RSS measurements, but no submitted text or save contents. These
breadcrumbs can survive a fatal Node out-of-memory crash that cannot produce an ERB error report;
they identify the request being executed, not its final failing instruction.

**eraToho Reverse:** the installed `GAMES/eratohoreverse` is tested through its
title, Normal-mode character creation, character-template and game saving, trainer selection,
the shop, and several initial training turns. ARG/ARGS arrays grow to fit each routine's declared
parameter indices without enlarging other routines or changing `VariableSize.csv`.
Spaced array references, prefix increments, comma-style `CALLF`, empty optional
`TRYCALLFORM` hooks, `CURRENTALIGN()` and integer-times-string repetition work in
both interpreted and JIT execution. Games containing `Emuera-Anchor.exe` default
to automatic integer-to-string conversion for user-function string arguments;
an explicit `emuera.config` setting overrides this, and other games keep their
existing defaults. No game scripts or data are patched for these fixes.
`STR` and its default name-table capacity follow Emuera's 20,000-element default,
so Reverse's training-message scratch ranges above index 1,000 are valid.
Explicit variable sizes still take precedence, and out-of-range accesses still fail.

**eraOCG2:** the installed `GAMES/eraocg2` is regression-tested through the
title animation, new-game confirmation, Story-mode selection, and player-name
entry. Its lexical compatibility report now has no gaps. No game scripts or data are patched.
`ADDDEFCHARA`, restricted to `@SYSTEM_TITLE`, adds character template 0 and
the optional positive `最初からいるキャラ` number from `GameBase.csv`, using
the same CSV initialization as `ADDCHARA`. `PRINT_MARK` prints named, nonzero
marks as `nameLVlevel ` in index order and ends the line.
`SKIPLOG` controls message skipping: output remains visible, `MESSKIP()`
reports the mode, ordinary message waits are skipped, and `FORCEWAIT` or
value input still requires interaction. It does not suppress console logging.
`QUIT_AND_RESTART` unwinds all callers and returns to a freshly initialized
title state, clearing variables, characters, runtime containers, graphics,
and console history while retaining saved files and the current browser
display settings. Interpreter and JIT paths are covered by command regressions.

Graphics pixel scans reuse a runtime-local, size-bounded decoded-image cache.
Consecutive `GSETCOLOR` writes form one sparse `pixels` operation; snapshots copy
the pixel batch so later writes cannot change earlier `GDRAWG` sources. Server
and browser rasterizers replay that operation as absolute replacement pixels,
preserving straight ARGB readback, including transparent colors. Readback of
transformed pictures caches the rasterized base between writes. AnonTW's original
image-border routine is regression-tested at 256x256 with a five-second limit.

**eraNAS:** the installed `GAMES/pops-tw` has no lexical compatibility gaps or
loader diagnostics.
`FORCE_QUIT_AND_RESTART` uses the same full runtime reset as
`QUIT_AND_RESTART`, including unwinding nested calls and clearing `SKIPDISP`.
`UPDATECHECK` takes no arguments and sets `RESULT:0` to **4** (disabled).
Other result slots are unchanged.
`STRFINDU` returns `-1` for negative starts and starts at or beyond the string's
UTF-16 length, rather than throwing. `STRFIND` clamps negative starts to zero
and returns `-1` at or beyond the display-width length. Both first narrow the
start to signed 32 bits, matching EE even for large Int64 values; an empty search
term does not match at the end of the string. These native-verified rules let the
settings-column renderer stop scanning when a closing bracket is absent.
`CLEARLINE` follows native signed 32-bit count conversion; zero or negative counts
leave output unchanged. This allows loading screens to compare saved line numbers
after other code has cleared the console without aborting on a negative difference.

**eraFL:** startup is regression-tested through initialization, companion-mode
selection, and the unique-companion list with portraits. The engine loads
`CSV/_default.config` (or `default.config`), then `emuera.config`, then
`CSV/_fixed.config` (or `fixed.config`), with later layers taking precedence.
This enables the game's configured XML file reads; `LOADTEXT` resolves
game-relative filenames case-insensitively, including `GLOBAL_GOAL_schema.xml`
whose on-disk name is lowercase. The real schema populates the `GLOBAL_GOAL`
table, and skill XML documents are loaded, rather than bypassing initialization.
`TOOLTIP_FORMAT` supports the native left (0), center (1), and right (2)
alignments and sends changes to the browser tooltip. Other text-format flags
fail explicitly. `HTML_PRINT html, 1` appends to the current print buffer;
the omitted/zero flag retains standalone HTML printing.
`HTML_PRINT_ISLAND html[, layer]` appends persistent HTML overlays outside
scrollback without flushing the print buffer or changing `LINECOUNT`. Layers
default to zero and paint from lowest to highest; prints on the same layer
accumulate. `HTML_PRINT_ISLAND_CLEAR [layer]` removes one layer, or all overlays
when omitted. Overlay buttons participate in button-only input; overlays survive
normal input and `CLEARLINE`, and are cleared on restart.
`MATCHALL array, value[, start[, end]]` writes the exact-match count to
`RESULT:0` and ascending indices to `RESULT:1` onward, clipping stored indices
to RESULT's capacity while counting every match. The range is end-exclusive;
unused result slots are unchanged. For character arrays, use
`MATCHALL array, constantElementIndex, value[, start[, end]]` to scan characters;
character scalars such as `NAME` omit the element index.
`VARI` and `VARS` declare per-call numeric/string locals, including
arrays. Storage is available throughout the routine, while executing each
declaration resets its contents and evaluates scalar initializers at that point.
Repeated declarations reuse the first declaration's storage, and existing
`#DIM`/`#DIMS` locals remain usable with these reset instructions. Recursive
calls have independent inline locals; both interpreter and JIT paths are tested.
`LASTLOAD_VERSION`, `LASTLOAD_NO`, and `LASTLOAD_TEXT` report the most recently
loaded game save, defaulting to `-1`, `-1`, and an empty string. `RESETDATA`
and `QUIT_AND_RESTART` reset that metadata; checking or saving a slot does not
change it. The installed game's new-game path completes `UPDATE` without
the `CSV_NO` declaration failure. Its remaining local compatibility gaps are
implemented: `MAP_CLEAR`, `MAP_FROMXML`, `XML_SET`, `XML_REPLACE`,
`XML_ADDATTRIBUTE`, `XML_REMOVEATTRIBUTE`, `GDRAWGWITHROTATE`,
`SETBGMVOLUME`, and `SETSOUNDVOLUME`. XML mutations support string-variable
writeback, stored documents and `_BYNAME` forms. Map imports merge `/map/p`
entries (key inner text, value inner XML), skipping malformed pairs; clear
preserves the map itself. Rotation persists for subsequent drawing, including
across a full `GCLEAR`, matching the native graphics transform.

Indexed child lookups such as `/sprites/*[42]` and `*/f[1]` traverse XML
siblings directly. This keeps AiSekai's startup resource scan from evaluating
a full XPath predicate for each entry in its large sprite manifests.
The installed report now has only three unsupported `CALLSHARP` occurrences:
the optional Gemini, Ollama and generic LLM API plugins. They remain explicit
errors, not fake successful responses; no provider requests are made.
Full gameplay is not verified. No eraFL scripts or data are patched.
Shop money formatting supports literal currency prefixes/suffixes in `TOSTR`
custom numeric patterns, including `$#,###`, without losing Int64 precision.
The `VARSIZE arrayName` statement inspects an array without reading an element
and writes its dimension lengths to `RESULT:0`, `RESULT:1`, and `RESULT:2`
as applicable, preserving unused result slots. This supports WindowDrawer's
two-dimensional text/property buffers. The expression `VARSIZE("name", dimension)`
continues to return a single dimension length.
Browser HTML `pos` anchors are recalculated after text/wrapper changes, including
asynchronous on-device and browser-page translation, so translated menu labels
do not push WindowDrawer's borders out of alignment.
Routine declarations accept a trailing comma without adding a phantom parameter.
This covers `HAS_CLOTH_TAG`, called by the game's condition-map checks; omitted
call arguments still use the corresponding declared defaults.

**Blue Resort:** the installed `GAMES/erablue_resort` is supported through
its title menu, Normal-mode selection, and full gameplay. Its
original 20 missing instruction types now have implementations, including
targeted TypeScript replacements for its three `CALLSHARP` sites:
`LAUNCH_BROWSER(url)` asks the web UI to open an HTTP(S) URL in a new tab,
with a clickable fallback when browser popup policy blocks it. Unique event IDs
prevent repeated launches when output is replayed or the page is reloaded in the
same tab. A browser-presentation hotpatch turns Blue Resort's Discord title-menu
button into a direct new-tab link, avoiding the extra click and popup restrictions.
No native browser process is launched by the server.
`FixHTML(input, output)` repairs known malformed font tags in
history, and `TranslateDate(input, output)` converts history dates to English
season/day labels. Both history methods clear the writable string output when
no repair applies, preventing a previous result from overwriting unrelated notes.
`FixHTML` preserves already-valid closing tags and does not write the native
plugin's debug log. It is not a general HTML sanitizer. No DLLs are loaded,
other `CALLSHARP` methods still fail explicitly, and the lexical compatibility
report recognizes only these three method names (not arbitrary native plugins).
`ENUMFUNCBEGINSWITH`, `ENUMFUNCENDSWITH`, and `ENUMFUNCWITH` work as both
instructions and expressions, with case-insensitive matching and optional
string-array destinations. `ERDNAME` preserves the original ERD label spelling,
including dimension-specific tables, and `GETNUMB` resolves names dynamically.
Array accesses also resolve bare and string index names against the matching
`Variable@1.ERD`, `Variable@2.ERD`, or `Variable@3.ERD` table, falling back to the
base name table when no dimension-specific table exists, in both interpreted
and JIT execution. The game's party lookup through `BATTLE_STATE@2.ERD` is
regression-tested separately from the new-game menu path.
Brace-delimited multiline CSV records are joined with spaces before parsing,
so character settings spread over several lines remain a single `CSTR` value
instead of producing unknown-field warnings. Template lookups and `ADDCHARA`
are regression-tested against Blue Resort's character 2075.
`UPCHECK` applies the current target's `UP`/`DOWN` deltas and clears those arrays.
`OUTPUTLOG` writes the retained console text (up to 4,096 completed lines plus
pending text) as plain text to the game's
save directory as `emuera.log`, replacing the previous log and reporting the
write. Write failures stop execution rather than pretending the export succeeded.

The separate conformance demo is an original ERB program exercising the supported
subset; it is not the game's title screen. Its character-portraits page composites the
game's highres sprites, swaps to a smile on hover (`srcb`), toggles face close-ups when the current
target is clicked again, and redraws in place with `CLEARLINE`, the way the game's own menus do.
Other pages cover click-to-continue dialogue and a `PRINTC` command grid. Item 8 runs the bundled game
itself straight into its main screen in prepared situations (alone, one person, two, a crowd, time stopped with
and without company, a sleeping partner, exhaustion), for iterating on the main-screen hotpatches.

The eraTW GUI shows a clock-lock and expanding icy shockwave when time freezes,
and a warm clock-release burst when it resumes. A header badge and cool rim remain
while time is frozen. These nonblocking effects follow the runtime snapshot's
`timeStopped` flag, not button clicks, so automatic resumption works too.
Restoring a run shows only its final state without replaying old bursts; starting
another run clears the effects. Reduced-motion mode uses a static announcement
instead of the animated burst. The `TIME_EFFECTS.ERB` hotpatch omits the generic
freeze/resume narration and its click-to-continue wait, so these transitions
return directly to gameplay. Other command messages, warnings, character
reactions and their waits are preserved, and native saves are unchanged.
The icy tint, frost overlay, clock filter and portrait fading interpolate over
900 ms in both directions using an inherited `--era-freeze` CSS property on the
terminal, so replacing rendered scene nodes does not restart the transition.
Restore/reset and reduced-motion mode apply the state immediately.
The formatted last command is delivered as `lastCommand` only at the eraTW
command prompt and appears in the command input's placeholder instead hmof a
terminal line. It disappears while typing; input defaults take precedence, and
dialogue waits and unrelated screens clear the hint.

## Run

Requires Node.js 22.6+ and npm. Run from the repository root:

```sh
npm install
npm start
```

Open **http://127.0.0.1:3003**. Set `PORT` to choose another port.

During development, open **http://127.0.0.1:3003/components** (also linked from
the app menu) for the **UI Components** workbench. **App buttons** shows the
library, settings, menu, dialog, and history controls. **Button variants** shows
the production `HOTPATCH_BUTTON` ERB helper variants plus the game's explicit
button variants and states. Game previews require a local eraTW installation
with the GUI hotpatches. Main-screen, empty-room,
time-stop, sleep, inventory, character-sheet, calendar, map, and relationship examples
run the real game through the existing demo setup. The main screen includes the
actual cards, meters, category-tinted actions, chips, toggles, and sidebar controls.
Relationship preview controls exercise the existing relationship demo states.
The Map / Places preview includes the real movement screen and its location,
return, exit, nearby, and other-room controls. Places buttons are left-aligned;
the sidebar sizes to its content (up to 40% of the wide layout), leaving the
remaining space for the map. Narrow layouts still stack the two panels.
The map fixture prepares a known room and random seed so incidental game events
do not change the preview between visits; ordinary gameplay is unaffected.

Every preview embeds the same `web/index.html`, `web/app.js`, and compiled
Sass as gameplay, including the game's monospace font, colors, and saved display
preferences. Desktop, Steam Deck-sized, and narrow views are available.
The preview API is development-only and uses memory-only saves, globals, and
voices; it does not replace the tab's saved gameplay session or run automatic
LLM reactions/output forwarding. Navigating away releases its server session.

Game button appearance lives in `styles/game/_button-variants.scss`; app button
appearance lives in `styles/shared/_chrome-buttons.scss`. Apply explicit variant
classes to each control. Parents may arrange controls, but must not change their
typography, padding, borders, colors, alignment, or interaction styling.
Add game button fixtures to `src/button-samples.ts` and app button fixtures to
`web/chrome-button-samples.js`. Add full-screen fixtures in `src/component-demo.ts`,
calling production ERB routines or using an actual game scene. Change production
markup in `hotpatch/` or the app's producer, never in the workbench stylesheet.
`styles/app/_components.scss` styles only the catalog shell and embedded-app
visibility. The catalog currently covers the listed eraTW surfaces, not every
screen in every supported game; new production components still need explicit
catalog coverage. App/library chrome remains a separate sans-serif visual system;
game controls retain the terminal's monospace font. Both are catalogued.
Map tabs reuse the sheet-page appearance; map-specific classes are navigation
hooks, not separate styles. Relationship demo state controls reuse pressed chips.
Action hover/focus colors derive from each button's category tone.
The button catalog shows Continue's available appearance independently of save
availability; actual title screens still require a save. Compatibility examples
cover unpatched games' PRINTC renderer path, not additional hotpatch variants.
Examples show their actual class hierarchy without repeated state labels.
A sticky control bar switches all examples to Disabled or Controller mode,
without duplicating controls. Controller mode hides the command line and
controller hints hide command numbers in gameplay and previews alike; viewport
size alone no longer hides them. Preview toggles do not change saved gameplay
preferences. The shared game
helper has four variants: standard (`default`), full-width (`block`), `primary`,
and `list`. Action and sidebar padding are identical; Inventory adds metadata
for its trailing arrow rather than defining another button style.
Command numbers and suffixes are frontend decorations derived from
`data-command-number` and `data-suffix`, not nested backend label markup.
Coverage guards require fixtures for explicit variants, and browser tests compare
their appearance inside and outside representative parent panels. Browser tests
also exercise every catalogued disabled control, checking native inertness,
muted appearance, and unchanged hover/focus styling. The route is
unavailable in production builds.

Fresh visits open the **game library**, with **Installed** and **Not installed**
tabs, short game descriptions, and a Play button for each local game. The library
shows a loading status until its game list is ready; startup uses a neutral loading
message while deciding whether to show the library or restore a run. The library
also works with an empty `GAMES/` folder: TW, K, and Rance are catalog entries,
not required bundled games, and appear under Not installed when absent. Their
monograms include **TW** for The World and **K** for eraTohoK.

The catalog contains nine of the highest-starred public era-game repositories found
through [GitGud's era search](https://gitgud.io/explore/projects?name=era&sort=stars_desc),
excluding tools and unrelated projects, plus TW, K, and Rance. The star counts
are a **2026-10-27 snapshot**, not a live ranking or a compatibility rating.
The nine are EraUma, eraNAS, eraTW Sub-modding, eraToho Reverse, eraAS,
erablue_resort, eraOCG2, eraSQN, and eraMegaten. Descriptions are short
summaries, except eraAS and erablue_resort, which use the era-games group's
published blurbs. Blue Resort is supported for full gameplay. EraUma can be
downloaded with its Git submodules into `GAMES/.downloads/erauma` for source inspection, but it requires its own
era-electron engine and is not added as a playable game. Other known engine
requirements are noted on the cards. The catalog is bundled locally; browsing
it makes no requests to GitGud.
EraUma, eraTW Sub-modding, and eraMegaten are hidden from **Not installed**,
including its count. Their metadata remains available for existing installations
and downloads; local game discovery and the **Installed** tab are unchanged.

When TW is absent, **Install TW** is available directly on the home screen.
One click downloads the
[English modding-branch ZIP](https://gitgud.io/Legis1998/anon-tw/-/archive/anon-tw_eng-modding/anon-tw-anon-tw_eng-modding.zip)
and installs it into `GAMES/anon-tw-anon-tw_eng-modding`, with no Git executable
or account setup in the app. The archive wrapper folder is removed automatically.
This is a large download (about 250 MB at the snapshot date), so allow a few
minutes. ZIP extraction is handled in Node.js, without external unzip tools,
and rejects unsafe paths, links, special files, and oversized archives (512 MiB
download / 1 GiB extracted / 100,000 entries). Network errors are reported with
a manual ZIP-download alternative; existing folders are never overwritten.

eraNAS also uses **Install ZIP**, downloading its `dev/omogatari-kai` branch
with Git LFS assets included. It installs into `GAMES/pops-tw` without Git or
Git LFS; existing Pops TW installations keep the same folder.

**Install with Git** asks before cloning a catalog repository into `GAMES/`.
It requires Git and an internet connection, uses a shallow clone (the repository's
default branch), and may take several minutes. Failed downloads/clones are cleaned
up. Only catalog sources can be installed, not arbitrary URLs. For manual installs,
follow **Project page** or **Find downloads**, download an archive, and extract
the game under `GAMES/`, keeping `ERB/` and `CSV/` together directly or one folder
down. Then use **Refresh library**.

ERD name-index tables may contain numeric rows with an empty name (for example
`1,` in Blue Resort). These reserve unnamed indices and do not create name
lookups; malformed numeric indices still fail loading. If a download completed
but loading failed, the game folder is retained. After updating the loader,
use **Refresh library** rather than downloading the game again.

The **Game library** button returns from a game to the home screen, asking first
before discarding unsaved progress. Direct `?game=...` / `?demo` links and page
reloads still open or restore the requested run rather than the library.

`npm start` (or its equivalent `npm run dev`) watches imported TypeScript modules,
`web/`, `hotpatch/`, and game `ERB/`, `CSV/`, and `resources/` directories.
Changes to these files restart the backend and
automatically refresh connected browser tabs once the backend is ready again.
**Reloads reset active interpreter sessions and browser scrollback**; they do
not preserve live game state. The UI shows a reload notice. A disconnected
server is reported while the browser waits for reconnection.
Use `npm run start:hotreload` for live game-script development instead.
It keeps TypeScript/web restart watching and the CSS watcher, but explicitly
excludes `GAMES/**` and `hotpatch/**` from backend restarts. Game ERB/ERH and GUI
hotpatch edits then use in-process script hot reload, preserving active sessions.
CSV/config/resource changes require a manual restart in this mode.

Styles are authored in `styles/` as Sass and compiled to `web/generated/`.
Both development start commands build them before starting the server and watch for changes;
the generated CSS triggers the usual browser reload. `npm run build` and
`npm test` also compile styles. For direct test-runner invocations, first run
`npm run build:css`. Generated CSS is not checked in.

`styles/style.scss` defines the cascade order. Its partials separate shared
terminal and application styles from `styles/game/` screen and game UI styles.
The existing global class names remain available to game output. Responsive
overrides live in `styles/responsive/`, ordered by `styles/responsive.scss`;
library and art-demo styles have their own entry points. Keep rule order intact
when moving styles: game markup and renderer rules share the global cascade.

`npm run start:prod` runs the compiled production build without backend restart
watching or automatic browser refresh; script hot reload still runs after play starts.
If switching from the old, already-running
non-watching server, stop that process once, then use `npm start` instead.

Static files (including game images/audio and bundled fonts) use HTTP ETags and
Last-Modified validators. Unversioned URLs revalidate before reuse; production
artwork URLs whose `v` matches the file's modification time can stay cached for
one year. Development always revalidates. API responses remain `no-store`.
The renderer reuses loaded source images across panorama, sprite and map redraws.
Its LRU caches retain up to 64 MiB of estimated source-image pixels (256 entries),
32 MiB of painted-canvas pixels (128 entries), and 2 MiB of sprite metadata (512
entries). Keys count toward the budgets, oversized values are used without being
cached, and pending loads also count toward the entry caps. These run-specific
caches clear on a new/resumed run. Translation results have a separate 2 MiB /
2,000-entry LRU cache. These are retained-cache budgets, not total browser/GPU
memory limits: active output, in-flight work and browser-managed decoding can
consume additional memory.

Save-file lookup checks the exact path before scanning for a case-insensitive
match, so reading interaction events does not repeatedly enumerate growing save
directories. Native save formats, filename casing compatibility and atomic writes
are unchanged.

For performance diagnostics, add `&profile` to a game/demo URL (for example
`/?demo&profile`). This opt-in records up to 2,000 timing samples, without game
text, input values or credentials. In the page's developer console, run:

```js
const diagnostics = await import("/performance.js");
console.table(diagnostics.profileReport());
diagnostics.clearProfile();
```

Request samples include server execution (interpreter plus snapshot generation),
replay preparation and JSON serialization timings, along with a server heap
sample. Response decoding is measured separately. Render samples separate staging
(including the visual clone), snapshot construction, image waiting, DOM commit,
layout, translation scheduling, controls and total time. Total render samples
also record terminal element/scrollback counts and retained image/canvas/metadata
cache estimates. Timings are wall-clock measurements, not GPU paint durations;
phase timings can include asynchronous waits. Translation measures scheduling,
not the background model's eventual completion. Heap samples without forced GC
include transient allocations and should not be interpreted as retained memory.
Reload without `profile` to disable collection.

The header shows the app name, the current run mode (Game or Demo) and the
interpreter status. While a step runs, the clicked (or typed) choice is
highlighted and the cursor changes immediately; if the step takes more than
~0.1s, a progress bar under the header and a spinner with a live timer slowly
fade in (so very short steps barely register). When
it finishes, the timer stays as the last step's duration (amber when 1s or
longer); hover it for the split between script time (server) and render time
(browser). Every control is in the **☰ menu** at the top right
(keyboard: arrow keys move between items, Escape closes it):

- **Conformance demo**: execute a small ERB program with loops, calls,
  arithmetic, text input, single-character input (menu option 3), HTML choices, an external documentation link, a
  real cropped title-image resource from the local game, and animated sprites (menu option 4: a script-built
  `SPRITEANIMECREATE` animation and the game's CSV `ANIME` halo `30_BG1`).
- **eraToho The World**: execute the real `SYSTEM_TITLE` and display its menu.
  This is the default for a direct game launch; fresh visits show the library.
  Invalid menu choices return to the menu; Start Game reaches custom-character
  creation, but later setup and Continue are not yet supported end to end.
- **eraTohoK**: run eraTohoK's title. It reaches its new-game scenario selection;
  much of the rest is untested. The hotpatches and map/area pictures are
  eraToho The World's only.
- **eraRanceK**, and any discovered game: run its title. Untested beyond that.
- **Restart game…** (or **Restart demo…**): start the current run afresh.
- **Debug mode**: restart the run in Emuera's debug mode (asks first when a run
  is in progress; the choice is remembered). The game is loaded with
  `[IF_DEBUG]` code instead of `[IF_NDEBUG]`, `ASSERT` stops the run with an
  error when its argument is 0, `__FILE__`/`__FUNCTION__`/`__LINE__` are filled
  in, and `DEBUGPRINT*` output appears in a **Debug output** panel under the
  terminal (`DEBUGCLEAR` empties it). Minimize/Expand collapses the output without
  disabling debug mode or discarding logs. Outside debug mode these instructions are
  skipped, as in Emuera. The status shows "Game · Debug" while it is on.
- **Compatibility report**: for the current game, inspect unsupported instruction names, directives,
  and loader diagnostics (such as ignored duplicate functions). It also lists
  instructions that are supported as statements but are called as expression
  functions (for example `IF CHKDATA(0) == 0`) without an expression form, as
  `Expression function (instruction only): NAME`. Literal PRINT/DATA text is
  ignored, and for FORM text only the `{…}`/`%…%` parts are checked.

The selected run is marked in the menu. Choosing another run item switches to
it; switching and restarting ask for confirmation first while a run is in
progress. While the compatibility panel is open, only its item is marked;
choosing the current run item, or closing the panel, returns to the run.

**Reloading the page continues the current run.** The run lives on the server;
the tab remembers its session in `sessionStorage`, and on reload asks
`/api/resume` for the steps shown so far (up to the most recent 8 MB per run)
and replays them, restoring the screen and the pending input without advancing
the game. A run is lost, and a fresh one starts, when it has finished, has been
idle for 30 minutes and been expired, or the server has restarted (including
development reloads). Each response carries a step count that input requests
echo back; if a duplicated tab has moved the same run on, the stale tab is
refused (HTTP 409) and catches up by resuming.

The address names the current game (`?game=tw`, `?game=k`, `?game=rancek`, or `?demo`), so a
fresh run after a server or development reload starts the same game, and a link
opens a particular game. Opening an address for a different game than the tab's
run starts that game; an unknown id falls back to the first game.

Each game keeps its own global data and saves in Emuera's save directory,
and its colors, font and window width from its `emuera.config`. Runs start with
`POST /api/start {mode: "game", game: "<id>"}` (the id defaults to the first game;
add `debug: true` for debug mode, whose snapshots carry `debug` text and
`debugClear`); `/api/runtime` lists the games, and the default game's images are served from
`/resources/`, others' from `/games/<id>/resources/`.

The interface uses the game's configured colors and font, scrollback, keyboard
input and clickable choices. Use browser zoom to change the interface size.
**Settings** edits the text,
background and selected-text colors and the font name. Defaults come from the
game's `emuera.config` (`文字色`, `背景色`, `選択中文字色`, `フォント名`); only
your font-name and color overrides are stored in this browser's localStorage,
so each browser or user keeps its own preferences. Overrides are sent to the
runtime with every request, so `GETDEFCOLOR`, `GETDEFBGCOLOR`, `GETFONT`,
`RESETCOLOR` and `PRINTD` follow them. Color changes apply immediately; the
runtime picks them up on the next input. Each browser run has its own
runtime. Restarting a run resets its ordinary variables. `SAVEGLOBAL` persists
`GLOBAL`, `GLOBALS`, and header variables declared with the `GLOBAL` modifier
to Emuera's native `global.sav`. `SAVEDATA`, `CHKDATA`, `LOADDATA` and `DELDATA`
use native `save00.sav`, `save01.sav`, etc. Files are stored in the game's `sav/`
directory when `UseSaveFolder` (`セーブデータをSAVフォルダ内に作成する`) is enabled,
otherwise in the game root. Config keys and save filenames are matched
case-insensitively. `SAVECHARA`/`LOADCHARA` use `dat/chara_<name>.dat`.
The 1808 binary format supports sparse integer/string arrays through three
dimensions, character variables and declared saved variables, and the EM
MAP/XML/data-table tail. Gzip-compressed native saves are readable, and
`ZipSaveData` controls compression on writes. Older text-format saves and the
previous `.era-typescript/` JSON format are not supported.
These are shared files, not imported copies: saving or deleting a slot affects
Emuera's saves too. Back up saves before switching engines and avoid running
both engines against the same save directory at once.
Writes use atomic replacement, and corrupt files or I/O failures stop execution
with a diagnostic. The demo uses isolated in-memory globals instead.

### eraTW character interaction history

The selected character's card has adjacent **Character Info** and
**Interaction History** tabs. The history tab shows recent interactions and an
right-aligned **more...** button opens a read-only dialog containing the character's
entire saved timeline (loaded on demand, without advancing the game).
Character Info also shows up to ten recent lines across recent interactions
beneath clothing, with a subtle lighter background, 4px padding and a 4px gap above.
The preview fills only remaining
panel space and clips overflow without contributing to the card's height.
The preview is bottom-aligned: the newest line stays visible and older text
is clipped at the top. Its height rounds down to complete rendered lines where
CSS `round()` is supported, including when text wraps or the panel is resized.
The history tab scrolls within the same panel dimensions.
History opens at the bottom and scrolls to the newest text when refreshed.
Collapsed entries use closely spaced headings without divider lines.
Clicking the preview switches to Interaction History.

The **more...** dialog also lets the player talk to the character through an
LLM, configured from the menu's **LLM…** item (OpenAI, OpenRouter, or any local
OpenAI-compatible server such as Ollama, LM Studio or llama.cpp). Settings and
API keys live only in the browser's `localStorage` (`era-typescript.llm`).
The conversation has no separate transcript: everything said and done goes
straight into the interaction history as a "Conversation" event
(`POST /api/character-chat` records the player's message, character tool calls
record themselves). The player's words are in "quotes" with `*actions*` kept as
written, the character's speech is in 「」 in its eraTW dialogue colour
(`SET_KOJO_COLOR`), its actions are explicitly actor-prefixed (`Reimu: She waves.`)
in both her own history and the copies witnesses hear, and any other tool call is a
line summarising it (`toolCallSummary` in `src/character-tools.ts`): the call
in dim grey, the outcome in lighter grey, such as
`change_feelings(favor +10) (gift) → favor 3 → 13` or
`check_consent(kiss) → −50 (trust) − 200 (base) − 30 (reserved) − 20 (never kissed) = −300 (Reimu firmly refuses). Will also firmly refuse: sex or becoming lovers`
(the character is named, never "you").
A consent answer is green (willing), amber (gives in) or red (refuses), as are
failures and hate marks. Displayed speech normalizes straight/curly quotation
marks to 「」; speaker labels are neutral and player lines are lavender.
This also applies after on-device history translation, without changing saved text.
`check_consent`'s `why` is that same sum (feelings'
parts less what it takes, equal to the margin), prefixed for the model with
"Reimu's feelings, less what it takes:". Like any
history line, each has text runs with a colour (hex or a colour name) taken when
it is written. The conversation is one event that grows line by line; the next
command (including the redraw after closing the dialog) ends it. A message is sent
with a role-play system prompt, the character's history (newest interactions kept
within the configured character budget, so earlier chat is included) and then the
new message as the user turn. The model is asked for `{"speech": ..., "actions": [...]}`; replies are
parsed leniently (code fences, `<think>` blocks and plain text are tolerated)
and recorded through `say` and `act`. With **Allow tool calls** enabled
(per provider, on by default) the model can also call game tools defined in
`web/llm.js` and executed by `src/character-tools.ts` through
`POST /api/character-tool`. Replies are limited to four tool rounds and two
calls each to say/act (background encounters may impose a lower limit).
Each reply allows only one successful call each to change_feelings, change_mood,
change_mark and think; attempts to repeat one return an explicit tool error and
end the turn after the current batch. A successful move_to, push_down_player,
player_attempts, scene_action or end_scene stops immediately, skipping any later
calls in the batch. Failed calls do not trigger this handover.
Prompts ask for one brief moment, no romantic escalation from ordinary politeness,
usually no stat changes for small talk, and only tiny changes for a genuinely
thoughtful gesture. Significant events can still justify larger changes.
Before each message the client fetches
`describe_scene` (the time, the character, the player, who else is in the room
with this character's feelings toward them, and the places on the map) and sends
it as context. The scene also carries the character's `voice` (`src/character-voice.ts`): her kojo's introduction
(`CHARA_INFO_KOJO…`, as the status screen prints it) and twelve 「」 lines from her kojo folder. The kojo is scanned
rather than run: `IF`/`SELECTCASE`/`SIF` conditions are evaluated in the current state with `TARGET` set to her (so
lines for another route or relationship are left out), conditions that only make sense mid-command (`RAND`, `LOCAL`,
`ARG`, `TFLAG`, `TCVAR` and so on) count as possible, and every variable is restored afterwards because kojo
functions such as `FIRSTTIME` have side effects. Lines from intimate routines (sexual command files, counters,
arousal or orgasm routines, and commands below 300 or groping ones, by the command number in the routine name) or
about sex are used only in intimate scenes. The lines are picked one per routine in a seed-by-character order, so they stay the same between
messages. The prompt lists them as plain text after the scene and asks the model to match her pronouns (e.g.
YuugenMagan's royal "We"), formality and verbal tics without copying them.
Chat and background gossip share this voice guidance. When multiple example
lines use royal self-reference and none use singular first-person forms, the
prompt explicitly requires royal forms in every sentence, including greetings;
mixed examples are not forced into that pattern. Outgoing requests combine
instructions, history and scene into one leading system message for strict
chat templates, followed by the player's turn and any tool rounds.
The interaction history dialog's
**Character card** tab opens the "Character voice" editor directly, with its three text areas sharing the available
height: it shows the generated description and lines
(`POST /api/character-voice`, only at a command screen)
and saves an edited version (`POST /api/character-voice/save`; `voice: null` reverts). An edited voice is keyed by
character `NO` in `character-cards/<game id>/<NO>.png`, beside `GAMES` rather than inside it, so custom cards can be
tracked in git. The PNG uses the game's normal portrait and Character Card V2's base64 `chara` tEXt chunk,
compatible with SillyTavern: description and everyday dialogue examples use standard fields; the
`data.extensions["emuera.ts"]` object preserves the description, everyday examples, intimate examples and character
number for lossless round trips. Editing preserves the image and unrelated card fields/extensions.
Existing `llm-voices.json` entries migrate to PNG on first use, removing only the migrated JSON entry after the PNG
is saved. Revert removes the custom card and any legacy entry. The editor's **Download PNG card** button downloads
the saved card (`GET /api/character-card?session=…&character=…`).
The edited voice replaces the generated one, with its intimate lines used in intimate scenes.
Generated descriptions include name, full name, race, sex, traits, home, workplace, schedule and profile when known,
using the same character-info lookup as the live prompt, followed by the kojo introduction. Transient information
(location, clothing, feelings, marks and gauges) remains in the live scene rather than being frozen into the card.
Existing custom descriptions are not overwritten.
Desktop builds store cards beside the user-data `GAMES` folder, in a writable `character-cards` directory.
If a character has no supported normal portrait, saving reports an error instead of producing an empty card.
The conformance demo's scenario 12
(first meeting with YuugenMagan) exercises this, and a live test in `test/interaction-history.test.ts` checks it
against Ollama `qwen-rp:latest` when that is running on port 11434 (it is skipped otherwise). With tools the model replies only through `say` (speech) and
`act` (third-person actions), recorded in order and printed in the room;
the prompt says other text is ignored, but a plain-text reply is still used (see below). The prompt asks for about
six seconds of time per reply and to verify people and places before mentioning
them, then gives a decision flow taking the first match: an actual attempt at sex,
a kiss or a confession goes to `player_attempts`; only asking or wanting goes to
`check_consent`, answered by its band; rudeness or kindness changes feelings; a
sincere apology goes to `player_attempts("apologize")` (a sarcastic or grudging one counts as rudeness); anything else is
conversation, looking people up first. A fourth `say` (or `act`) in one reply is dropped and ends the reply.
Calls a model writes out as text, such as `say(text: "...")`,
are run as calls. Any other text reply is taken as the whole reply and goes into the history: speech in 「」, "" or
“” is said and the narration around it acted (a `{"speech", "actions"}` object is read as such). Its other tools are
`get_character_info` (anyone by name, including home and mutual affinity),
`find_characters` (a `|`-separated case-insensitive search over names, races,
traits, homes and locations), changing its favor (±50 per call), trust (±10),
affinity toward another character (±10%), romantic mood or anger (±300) and
pain/pleasure/lewd/hate
marks (±1 level; a hate mark can only be gained, as removing one is Apologize's
job); `check_consent` (kiss, sex or become_lovers, decided by eraTW's
own checks after recomputing `CHARA_ATTITUDE`: `REJECT_CHECK` for a kiss, the
`抱き寄せ必要値` push-down tiers for sex, and the confession threshold for lovers;
command availability, random failures and rejection penalties are not applied;
the result's `margin` is the consent value less what is needed, banded as eager
(≥100), willing (≥30), hesitantly willing, or below zero tempted but not ready
(down to −50), refuses (−150) and firmly refuses, the last two being the
push-down refusal's own tiers; for sex, "gives in" marks the push-down outcomes
that are not wanting it (a timid character within 50 giving in from fear, or one
who lost to the player submitting); `why` is the margin written as a sum: the consent value's parts as
`CHARA_ATTITUDE` adds them (favor and trust tiers, love talents, intimacy,
mood, marks and so on) less the threshold's parts, each with an "other effects"
remainder so they add up to the game's figures. Each hate mark lowers the consent
value by 30 once [game patch 4](game-patches.md) is applied; a refusal also lists the other activities'
answers as `otherActivities`);
`player_attempts` (kiss, sex, become_lovers or apologize: queues the real command,
312 Kiss, 350 Push Down, 352 Confess or 303 Apologize, which calms anger by a
speech-skill roll and removes a first hate mark only with a gift box; the game offers it only while the character is furious, which a hate mark keeps her once [game patch 5](game-patches.md) is applied; after recomputing `CHARA_ATTITUDE` (the commands read its cached consent, so feelings changed in the chat count) and checking it is available via `COM_ABLE{n}`;
the conversation ends, the dialog closes, and on refresh the game runs it as if
the player typed the number, so its own consent check and penalties apply; see
`hotpatch/INTIMACY_COMMANDS.ERB`);
and `move_to` (same map only) or `push_down_player`
(only as the current companion, both awake, in the same room, via eraTW's
`nForcePushDown`). During an intimate scene (`CFLAG:うふふ`, entered by Push
Down) the scene also has `intimateScene`: both characters' stamina (体力) and
energy (気力), the player's vigor (精力, his sexual reserve), erection and
ejaculation gauge, the character's PALAM levels and orgasm counts, what touches
what (TEQUIP 101–108), the last command, the limits (the scene ends at once when the
player's stamina reaches 500 or hers drops below it), and `availableCommands`,
the TRAIN commands under 200 whose `COM_ABLE{n}` passes, by `TRAINNAME_TR` name.
The prompt then switches to a scene flow (the player's physical request → that
command; the player or the character wants to stop → `end_scene`; she wants
something that fits → take the lead with a command; otherwise react in the moment),
and the tools change to the lookups, feelings, `say`/`act`, `scene_action`
(queues a command by name, like `player_attempts`) and `end_scene` (queues 999,
eraTW's end-the-affair input); either ends the conversation and closes the dialog.
Tools only run while the game is waiting for a command.
Numeric changes apply immediately; speech, actions and moves are queued and, together
with a forced pushdown, take effect when the dialog closes and the client calls
`POST /api/refresh` to redraw the command screen (`Runtime.refresh`). While the
conversation is open, each of your messages in it has **Edit** and **Retry**,
shown when you hover over the line, which delete it and every line after it from the end of the history
(`POST /api/character-chat/undo`), then put it back in the composer or send it
again (for iterating on prompts; game changes the removed calls made are not
undone). The
**LLM debug** tab shows each request's messages and the raw response; the key
is never displayed. The page's CSP only allows same-origin requests, so the
browser calls `POST /api/llm`, which forwards `chat/completions` or `models`
to the configured base URL (`src/llm.ts`).
Leading system instructions, interaction history and scene context are combined
into one system message before sending, including encounter and gossip requests,
so strict chat templates retain user/assistant alternation. Tool calls and their
result messages remain in the provider's standard format.

**Encounters.** At each command prompt `TwInteractionHistory.encounters()` compares the awake characters in the
player's room with the previous prompt's; anyone new is an encounter (`arrived: "player"` when the player moved,
otherwise `"character"`), with the text of this turn's script events that include her (her kojo greeting, the daily
greeting, EVENT 4's "Stopped to talk") as `intro`. Starting or loading a game only sets the baseline. The snapshot
carries no encounters during stopped time, and frozen movement does not update the encounter baseline: when time
resumes, newly met awake occupants can react normally, including in crowded rooms without sudden-presence notes.
The snapshot
carries them as `encounters`, and while they are current the character endpoints accept those characters, not
only the selected one. With **Characters you run into may speak up** on (LLM settings, on by default, needs tools),
`web/encounters.js` asks the LLM for each in turn after the screen is shown, using the encounter flow in
`systemPrompt` (the intro already happened, so a distinct follow-up or a remark to another NPC is allowed, never a
repeat/rephrase; hate or anger → cold or leave; the player's
nakedness, odd outfit, odd hour or intrusion → react; a special day or weather → a fitting greeting; otherwise by
relationship, often nothing) and `ENCOUNTER_TOOLS` (lookups, feelings, `say`/`act`, `move_to`), with one `say`
at most. She may speak to anyone in the room: `othersHere` gives each person's mutual affinity as a word and
whether they are the player's lover, and later characters hear what earlier ones said through their own history (below). The scene for every
prompt includes the weekday, the special day (`FESTIVAL_TR`), the weather (`GET_WEATHER_TR`) and, for her and
for the player in the same room, what is visibly worn (`GET_CURRENT_CLOTHES`, with covered underwear left out).
Exchanges go into that character's LLM debug log; if anything changed, the room is redrawn once at the end.
Sending input cancels a run in progress.

**Speech attribution and overhearing.** Speech is prefixed with the speaker's name, including a character's own
lines, in the history and LLM room output. Player chat uses the actual player's name, records their history ID, and
is copied to other awake characters in the room, just like audible character speech. The latest user message sent
to the LLM is also prefixed with the player's name; encounter instructions are not player dialogue.
Older quoted history lines with a known speaker get a prefix at rendering/prompt time without rewriting saves.
Character lookups and search results describe off-room whereabouts as "probably near"; across regions they reveal
only the region, not the room. Self and people in the observer's room keep exact locations. These are estimates,
not evidence of someone's current activity. Significant relationships summarize lovers/in-love/attachment talents,
lasting resentment (hate marks) toward the player, and strong mutual NPC affinity (close above 150%, dislike below
60%). Ordinary affinity does not imply lovers, and dislike is not labelled hatred.
Narrative lines (including bullet-prefixed messages) are labelled `Narration to <player name>:` in history,
previews and prompt context. This identifies whose perspective it describes without pretending the player spoke
it. Prompt instructions distinguish "you/your" in player narration from "I/my" in the named speaker's dialogue.
Formatted tool calls remain unprefixed in history, previews and prompts.
Dialogue colors come from `SET_KOJO_COLOR` evaluated for the speaker with game variables restored afterwards.
When dialogue coloring is enabled but a character has no distinct game-defined color, LLM speech uses a
deterministic fallback palette keyed by `NO`; turning dialogue coloring off still uses the normal text color.
What a character says (`say`), does (`act`) or where she goes (`move_to`) also goes into the
history of everyone else awake in her room, prefixed with her name (`Reimu: 「…」`, `Reimu leaves for the Shrine.`),
so the others can react to it. Each character has her own open conversation event until the next command; taking a
line back (Edit/Retry) takes back the copies too. `historyContext` explains speaker attribution, and the character
prompt tells the model not to repeat overheard greetings, wording or gestures, and to react to each player message
only once rather than treating its own tool calls as new requests.

**Sudden presence changes.** When `FLAG:70` enters stopped time, the history adapter remembers whether each awake,
frozen character shared the player's room. When time resumes, a changed presence creates a state-sourced
`reaction` event with a random phrase ranging from noticing an arrival/departure without seeing the transition to
"just appeared out of nowhere" / "just vanished into thin air". The phrase is chosen once at event creation,
stored with the event, and does not consume the game's random-number sequence.
It uses the character's location even if the player is now elsewhere, and does not tell the character the hidden
cause. State-sourced reaction notices use `Narration to <observer name>:` in history, previews and LLM context,
identifying the character who perceived the change rather than the player, with a distinct lavender color (including
older notices). Sleeping characters and those able to
move during stopped time (`CFLAG:344`) are excluded. An observer with
another NPC in the room when time stops or resumes does not get this note; the player is excluded from that count.
No note is added
if the player leaves and returns within the same freeze. The baseline is saved in the history checkpoint so loading
a frozen save preserves the comparison without changing the native `.sav` layout.

**Private thoughts.** `think {text}` records a short first-person in-character note (up to 600 characters) as
`Name (thought): …` in the character's own conversation history, with a `thought: true` line marker. History and
preview rendering italicize it; subsequent prompts and memory summaries include it with an explicit private-thought
label. It never queues room output, changes feelings itself, or copies the line to witnesses, including during
gossip. The tool is available in chat, encounters, intimate scenes and gossip. It rejects empty input and sleeping
characters, and prompts distinguish a character's suspicion from knowledge of hidden causes. A thought-only reply
is allowed and does not count as spoken dialogue.

**Memories** (option "Characters keep a memory of you"). At the first command prompt of a new in-game day the
snapshot carries `memoriesDue`: characters whose history has moved on since their memory was written (most recent
first, at most 8). The client asks the LLM (`memoryMessages`, plain prose, first person, at most 200 words) to fold
the entries since the old memory into it and saves it with `POST /api/character-memory {session, character, text,
covers}`, where `covers` is the newest event it took in. A memory is kept per playthrough in the history checkpoint,
returned as `CharacterHistory.memory`, and put at the top of every prompt by `historyContext`. The debug tab's
"Character memory" section shows it and can edit, clear or rewrite it.

**Gossip** (option "Characters gossip about you"). When two awake characters newly end up together somewhere the
player is not, and the teller's history has moved on since she last had the chance to tell the listener, the
snapshot carries `gossip: [{teller, listener, place}]` (at most two, closest pairs first; the first prompt after a
start or load is only a baseline). The teller gets `gossipPrompt` with lookups and `tell`; if she tells, the listener
gets a turn with `change_feelings`, `change_mark` and `tell`. These calls go to `/api/character-tool` with
`aside: true`, which allows only `ASIDE_TOOLS`, and are recorded as one `gossip` event per pair ("A and B talked
about the player (the player was not there)") in both histories but not the player's. `tell` is rejected outside
asides.

The adapter records first meetings, daily greetings,
room encounters, conversation (300), serving tea (301), apologizing (303),
kissing (312), pushing down (350), confessing (352), and the custom **Play a game** action. Games are captured when an `ADD_GAME<n>`
routine actually runs, excluding setup menus and cancelled selections; the game's
participant list is included.
Time-resume cleanup also records state-derived English aftereffect summaries for
each affected character, including characters in other rooms, before
`TIMESTOP_RESET` clears the pending flags. These include missing underwear,
unexplained pleasure (with the game's intensity threshold), virginity loss or
restored-virginity loss, and the five ejaculation-related aftereffect markers.
General V/A/M penetration during frozen time is tracked separately in existing
per-character CFLAG slots 7395/7396/7397 (0 = absent, 1 = pending). These slots
are unused in the bundled eraTW scripts/CSV and fit the existing 10,000-element
array: no native save layout, version or dimensions change, and no sidecar is
needed for these flags. Standard eraTW loads the values without using them.
The adapter records confirmed penis-to-V/A/M contacts, in either touch-map
direction, when successful action processing reaches `SOURCE_EXP(character)`;
temporary previews and failed actions do not set them. This covers individual
and group recipients without depending on the selected target or virginity.
`TIMESTOP_RESET(character)` consumes all three flags after successful cleanup,
whether time resumes manually, through depletion, or for an off-screen character.
V/A markers share the existing discomfort branches with ejaculation markers;
oral penetration produces soreness, never an invented semen-taste reaction.
No new first-time-loss marker is introduced.
Multiple pending markers form one event per character. These events have `source: "state"`
and a neutral `reaction` action. Their English text describes perceived symptoms,
not the hidden cause or inferred virginity loss.
Recognition of unexpected substances follows eraTW's knowledge rule (not marked
ignorant, or at least 100 semen-experience points); previous oral experience also
allows oral recognition. Vaginal and anal recognition instead require conscious
experience (`EXP:character:1 > 0` and `EXP:character:2 > 0`, respectively);
general knowledge and unaware experience do not establish recognition of the cause.
Unaware-only vaginal/anal experience (`EXP:character:61` / `62`) instead produces
recurring unexplained-discomfort wording. First-time vaginal loss still takes
precedence; unaware non-virgin status prevents the conscious-recognition wording.
Wording stays non-graphic and is fixed at event time, not recomputed from later
experience. Older summaries stay conservative because
their original knowledge state was not captured.
This is not a general character-knowledge filter for arbitrary script text.
Events use that character's location. They summarize the game state rather than
inventing an off-screen dialogue transcript. “Unusual Sense of Liberation” is
a printed scene heading, not a persistent trait.
Meetings are captured through `AFFAIR_DISCLOSURE`, `SYOTAIMEN`, `FirstMeetToday`,
and `KOJO_MESSAGE_SEND("ENCOUNTER", ...)`, using their character argument rather
than the selected target. Command dialogue dispatched by `KOJO_MESSAGE_SEND`
or `COM_KOJO_CALL` during post-command processing is included in the active
interaction, not just text printed inside the command routine.
`SOURCE_CHECK`'s own remarks are included, and its parameter table is condensed
to one line per character (for example `Reimu: Fear +30, Hostility +1200`, with
zero changes, separators and stamina/energy lines dropped). `EVENTCOMEND`'s own
lines (such as "Reimu is angry...") are included, but not those of routines it calls.
Nested greeting hooks form one event; silent checks
do not create entries. Other commands, menus, maps, and status redraws are not
general-purpose transcript sources. History is stored locally and is only sent
to a service as context when you use the LLM chat.

Each structured event preserves the command id and translated label, participants,
script text, player inputs within the command, game day/time and location, and
before/after affection, trust and mark levels (pain, pleasure, lewd, hate; shown
as e.g. "Hate Mark 0→1", absent from events recorded before marks were tracked). `COM_KOJO_CALL` and `KOJO_MESSAGE_SEND` identify
a character's scene; they do not prove that every line is spoken by that character.
The panel does not guess individual speakers. Text and HTML
output are captured before browser translation. Text colors (including nested HTML
font colors) are retained as colored text runs, not executable markup. Older
plain-text history remains readable but cannot recover colors that were not saved.
Per-event text and inputs are limited to 16,000 characters, with an explicit
truncation indicator. The panel shows the most recent 20 interactions for that
character, oldest first with the newest at the bottom. Stat changes use compact
deltas such as `Favor+3` and `Trust-1`, without repeating the timestamp.
Older events are retained in the same archive.
The panel hides blank lines and hyphen-only dividers and shows the room and
participants separated by a center dot, without scene labels. Stored text remains unchanged.
Stock room-arrival and tea-serving intro lines are hidden in the panel, but
retained in stored history; dialogue and other narration remain visible.

The adapter activates only for the patched eraTW routine set. Other games keep
their existing output and save behavior. Instance UUIDs, rather than mutable roster
indices or shared CSV character numbers, follow character sorting, swapping and
deletion. Copies and imported character exports get new identities and do not
inherit the original's history.

One app-owned `era-history.json` file in the configured save directory stores all
events and save checkpoints for the game. Events retain links to their predecessors
and per-character indexes; checkpoints record the saved history heads, roster
identities, and SHA-256 of the native save. The archive is atomically rewritten
when an event or checkpoint changes, including edits to an open conversation.
On initialization, the eraTW adapter deletes the old per-event and native-save
checkpoint JSON sidecars without importing them. Previously recorded history is
discarded; native saves remain usable and start with empty history.
Native save bytes and
formats are unchanged. Loading a checkpoint restores only that timeline; subsequent
interactions branch from it, never from an abandoned future. Prefetched writes
use the existing staged stores and persist only when the player continues.
Only completed interactions are checkpointed.

Back up `era-history.json` along with native saves to retain history across
machines or installations. Old saves without a checkpoint start with empty
history. If a native save is replaced by another engine, a mismatching checkpoint
is not attached. The snapshot retains the reason as metadata; the panel's empty
state simply says *No interaction yet*.
Corrupt metadata and I/O errors are reported explicitly. Deleting a save removes
its checkpoint, not immutable events that another slot or branch may reference.
Unsaved/abandoned branches may therefore leave unreferenced events in the archive; automatic
garbage collection and cross-engine history synchronization are not implemented.

Typing anywhere in the game page goes to the input line while the interpreter
is waiting, without needing to click it first. Browser shortcuts, Tab navigation,
and other form controls retain their normal behavior. `INPUT` / `INPUTS` require
Enter (including this game's title menu); `ONEINPUT` / `ONEINPUTS` submit the first
digit / character automatically, including pasted text and completed IME input.
Single-character commands also support their optional default value on Enter.
Menu labels are not used to guess whether input should submit automatically.
The borderless input stays at the bottom of the window, with output bottom-aligned
above it and unused space at the top. Longer output scrolls independently.
Terminal output and input use the bundled **BIZ UD Gothic** Japanese fixed-pitch
font, redistributed under the SIL Open Font License in `web/fonts/OFL.txt`
(source: [Google Fonts](https://github.com/google/fonts/tree/main/ofl/bizudgothic)).
At 16px, ASCII characters measure 8px and full-width symbols such as `★` and `□`
measure 16px, matching the interpreter's two-cell layout assumptions. Widths follow
Emuera's Shift-JIS byte count: JIS characters (`×`, `─`, kana, kanji) are two cells,
and characters CP932 can't encode (such as the `▄` block in status bars) are one;
block elements are drawn clipped to one cell each so bars stay in their columns, and the
corner triangles `◢◣◤◥` (slider ends) are squeezed to one cell. Lines are spaced by the
game's configured line height (`一行の高さ` over `フォントサイズ`, at least 1),
including empty lines and HTML paragraphs, as in
Emuera, so pictures that span lines line up with the text beside them. This is not
MS Gothic or a pixel-identical recreation of native Emuera. The font is served
locally, with no external requests, and startup waits for it before measuring
terminal columns; font-load failure is reported rather than silently measuring a
fallback. Customize `--terminal-font` in `styles/shared/_base.scss` to change the font stack.
The game's configured window width (`ウィンドウ幅`, less Emuera's shape shift, in
half-width cells of `フォントサイズ`; 149 columns for this game) is the minimum
layout width: a narrower browser keeps that layout and scrolls the terminal
sideways instead of squeezing lines the game expects to fit. The terminal's
scrollbar sits in the page's right margin (`--scrollbar-width`, measured with the
columns), so the text has the same space on both sides.
With `ボタンの途中で行を折りかえさない` (ButtonWrap) on, a `PRINTC` item holding a
numeric `[n]` button is laid out as one unbreakable fixed-width cell, so a row of
them (like the game's command menu) wraps between items as Emuera does and lines
up in columns: 5 per line at 149 columns with `PRINTCの文字数` 29. Wrapped rows are
still one logical line for `LINECOUNT`.
A line ending in a run of one rule character (`DRAWLINE`, or a heading padded with
dashes to `DRAWLINESTR`'s width) is clipped rather than wrapped when it is wider
than its box, e.g. after the window was made narrower or in a dialog. HTML keeps
its leading spaces, as in Emuera, so tables built from padded `HTML_PRINT` rows
line up.
Command-number labels preserve padding inside brackets (such as `[  0]`)
without wrapping; ordinary choice labels remain single-line.
An HTML `<div>` with EM+EE sub-area attributes (`width`, `height`, `xpos`, `ypos`,
`size`, `rect`, `depth`, `color`, `display`, `margin`, `padding`, `border`,
`bcolor`, `radius`) is a box placed at the print position plus its offset,
without taking room in the line, as in Emuera (the game prints blank lines
under it, as for images); `display='absolute'` places it against the window's
bottom-left. Games size these from the window width, so sub-areas and the
images in them are scaled to the text columns (149 columns are 1200 px wide)
rather than to the line height, keeping the Body page's layout within the
column width.
The .netEmuera aliases `background_color`, `border_width`, and `border_color`
are supported. Omitted dimensions size to the content. `absolute-lefttop`
uses the drawable client's top-left; `absolute-leftbottom` uses its bottom-left
with downward-positive `ypos` (negative values lift the box above the bottom).

Browser snapshots are buffered: the previous completed display remains visible
while clears, HTML and image decoding are prepared off-screen, then the finished
update is committed together. Existing output nodes and their event listeners
are retained during staging; unchanged images are not reconstructed. Scroll
position is preserved unless already following the bottom, submitting a choice,
or starting a new run.
Japanese text the game prints is translated in place by the browser's on-device
Translator API (Chrome/Edge 138 or later; `web/translate.js`). Nothing is sent
off the machine. It is on by default unless the browser's language is Japanese,
and **Menu → Translate Japanese** turns it off, restoring the original text.
The first use downloads the language model, which starts on your next click or
key press. Map art and box-drawing text art are left alone, and tooltips are
translated too, as is the interaction history each time it is drawn (its preview,
panel and dialog); the history itself is stored in the original language.
Model-readiness and enable passes iterate a snapshot of pending translation roots:
staged panels may be detached, and translating them can remove and re-add them to
the pending set. Iterating that set directly can loop indefinitely.
Chrome's own Translate button only translates a page once, so it
misses lines printed later. While it is on (Chrome/Edge's `translated-ltr` class
or its `<font>` wrappers), updates are rendered straight into the live page
(marked `lang="ja"`), but the built-in translator above is the reliable option.
Busy controls do not dim the current screen. Run buttons expose `aria-disabled`
while busy and ignore repeat activation without flashing disabled colors or
losing their hover/focus appearance. This batches each HTTP snapshot,
not every native `REDRAW` boundary; streaming and full native repaint timing are
not yet implemented.
Accepted input is echoed as plain text before the game's response (including
clicked choices and single-character input); rejected input stays editable and
does not enter the scrollback. Echoed input counts as a logical line for
`LINECOUNT` and `CLEARLINE`. `WAIT` continues without adding an input echo.
As in Emuera (which `PrintFlush`es whenever the script stops to wait), a line
left open when input is requested (`PRINT [0] - Return` then `INPUT`) is ended
there, so the echo is a line of its own and `CLEARLINE 1` removes only the echo.
`PRINTN`, `PRINTFORMN`, `PRINTFORMSN`, `PRINTVN`, and `PRINTSN` are exceptions:
they wait for a click/key without ending the current line, so subsequent output
continues on that line. Unlike the L/W suffixes, N cannot be combined with K/D,
PRINTC/PRINTLC, or PRINTSINGLE.
These suffix rules and the distinction between W and N follow the
[PRINT reference](https://evilmask.gitlab.io/emuera.em.doc/Reference/PRINT.html);
the portable print fixture was also run unchanged under native Emuera.
Output continued past a click-to-continue wait stays bright, including when the
game reaches a menu or prompt. The dialogue and prompt grey out together only
after the player submits an integer or string, not when they continue a wait.
Choice buttons (including portrait images) are temporarily disabled during
Continue waits without fading or desaturating them. Explicitly unavailable and
stale choices retain their disabled styling.
Settings → Playback leaves **Auto-advance text** off by default. When enabled, it
uses a 0.5-second delay. The preference is saved in this browser. It submits Continue only for an untimed,
non-blocking click-to-continue wait, never a command choice or text input. It pauses
while the page is hidden or an app menu/dialog or active game dialog is open,
including "Gaze at the sky". Game dialogs require manual continuation; automatic
text playback resumes after they close, with a fresh 500 ms delay.
Script-controlled timeout behavior is unchanged.
When automatic playback (including timer-driven text such as the radio) reaches
a new game dialog or layout after narration, the client retains the last text
and shows "Click to continue". Continue reveals the buffered screen without
sending another game input. Text printed immediately before the transition is
retained too. Starting or restoring a run discards any buffered screen.
`web/auto-advance.js` owns the cancellable timer; a failed Continue is not retried
automatically at the same wait.
If an automatic Continue clears output (`CLEARLINE` or a full screen clear),
auto-continue pauses so the newly shown screen or GUI is not skipped. The next
Continue shows a light-grey italic "Click to continue" hint and requires a click
or Enter. The hint is client UI, not a game output line, so it does not affect
`CLEARLINE` counts or remain in scrollback. It pulses subtly unless reduced motion
is preferred. A successful manual input resumes normal
auto-continue; opening settings or toggling the preference does not dismiss this
pause. Starting or restoring a run resets it.

Two-state settings and game controls use native checkboxes with the shared
`.checkbox-control` styling. `web/controls.js` creates game checkboxes; their checked
state comes from the runtime snapshot, not an optimistic local toggle. Controller
hints and Auto-moan use three-state checkboxes (empty, checked, indeterminate dash)
with the mode name visible and their existing cycle order unchanged. Debug mode
is in Settings under Interpreter. Controller mode highlights its row only when
active: Auto (Off) keeps the dash without the active tint.
Game controller badges are limited to styled GUI controls and links; plain-text
game prompts retain normal keyboard focus without controller badges.
The controller-hint cycle does not cancel native checkbox clicks: cancelling
would roll back the checkmark after the mode and label have already updated.
Run/view/tab actions and the Stalk star remain
buttons.
Font selection remains independent of size. Browser zoom scales the interface;
responsive Settings layouts fit compact viewports without a separate device mode.
The large **Reset all** button beside Close restores the main Settings controls:
game-default font and colors,
Auto controller mode, auto-continue off, platform-default character history and
built-in translation, clipboard/local-model translation off, and debug mode off.
Translation-model provider, endpoint, API key, model and language, and LLM
configuration are preserved. Resetting an active debug run asks for confirmation
before restarting;
cancelling leaves all settings unchanged.
Shared directional navigation focuses editable controls without entering edit
mode. Enter/A activates them; a pointer click edits directly. Escape/B leaves
editing first, then dismisses the dialog on a second press. Single-line fields
also leave editing on Enter; textareas retain multiline Enter. Ordinary Tab focus
and the game command field keep native editing. Controller D-pad presses adjust
an activated range input and emit its normal input/change events. These behaviors
are shared by `web/controls.js` and `web/navigation.js`, not Settings-specific.
Shared button and checkbox hover styling is limited to `(hover: hover)` devices
to avoid sticky touch hover; keyboard focus and checked-state styling remain.

While waiting at `WAIT`, clicking the terminal also continues (in addition to
Enter or the Continue button). Links and drags that select text do not
advance; any other click does, clearing a leftover selection (for example a
word picked by a double click), and repeated clicks at one spot don't select
words while waiting.
Clicking a disabled choice (any choice while waiting, or one on an older
screen) counts as a terminal click: browsers send no click event for disabled
buttons, so the client detects the press and release itself.
A terminal click (or Enter) made while a step is still running is remembered:
if that step ends at a click-to-continue wait, it continues straight away.
Only one is kept, and it is discarded if the step ends at any other input.
When clicking through dialogue reaches a real input (a menu), mouse clicks on
its choices and a bare Enter are ignored for 400ms, so a click meant to continue
doesn't land on whichever choice is now under the pointer. Typed input and
keyboard-activated choices are accepted at once.
Once a click-to-continue screen is shown (and its images loaded), the browser
asks the server to run ahead (`POST /api/prefetch`, `Runtime.prefetch()`): the
next step runs while the player reads, so the click is answered at once. The
value given to a wait is ignored, so the click just takes that result. Save and
global writes made while running ahead are staged (`StagedStores` in
`src/storage.ts`) and only persisted when the player continues; abandoned runs
drop them. Timed and blocking waits (`TWAIT`, `TINPUT`) are not run ahead.
Clock functions read while running ahead see the earlier time, and text laid
out ahead uses the columns from the previous request.
Each accepted integer or string input retires its output screen and preceding
click-to-continue dialogue. Retired screens become lightweight,
dimmed text: dialogue/narration outside layout panels and echoed input are kept;
menus, artwork, status panels and other controls are omitted. Scrollback retains
at most 500 logical output lines (hidden GUI/marker lines count toward the budget
too). The active screen and dialogue still awaiting continuation are not trimmed.
Detached originals within that same budget support line clearing and menu revival;
they do not participate in layout or the visual copy made during each render.
This limit does not affect saved character interaction history or native saves.
Only the latest screen has active choices. Rejected input leaves the current
screen active. Line clearing and scrollback limits still operate on output lines
across screen boundaries, not on the screen wrappers. When `CLEARLINE` removes
output back into a retired screen (for example a "You simply can't enter." `WAIT`
message that is cleared before the script re-asks the same `INPUT`), that screen
becomes active again and its choices work. As in Emuera, those revived choices
stay valid only until the script prints new choices; after that they are disabled,
and the revived output (up to where the new output starts) moves back into a
history screen of its own, greyed like any older screen.
Config editors keep their dialog open across inputs, so answered output inside
the editor is instead dimmed and made inert in place. If `CLEARLINE` removes
the newer output back to an earlier prompt, that prompt becomes active again.
Game dialogs open at the top. Subsequent updates follow new output when already
at the bottom, but preserve scroll positions while reading older output.
Submitting a choice scrolls existing dialogs and main output to the bottom;
newly opened dialogs or pages still start at the top. This applies to all game
dialog scroll containers, not just Config.
Game HTML `title` descriptions (including trait `<nonbutton>` tags) appear in
immediate, multiline tooltips on hover or keyboard focus. Descriptions are plain
text, not executable HTML; as in Emuera.EM/EE, a literal lowercase `<br>` in
the description becomes a line break, and each line is translated separately.
Tooltip targets have a `has-tooltip` class and a subtle
dashed underline that brightens on hover or keyboard focus without moving.
Handheld layout and coarse-pointer touchscreens hide these tooltip underlines;
ordinary choice underlines and keyboard focus indicators remain available.
A subtle CSS text glow adds emphasis while preserving the game's text colors.
Tooltip text and bracketed choice labels are wrapped in `.interactive-label`
spans, leaving square brackets and surrounding whitespace undecorated. Unbracketed
choice labels (including clickable section headings) are not underlined.
Choice underlines use `slategray` and `from-font` thickness. Nested game HTML
styling is preserved, and the entire original target remains hoverable/clickable.
The transition respects reduced-motion preferences. Escape, scrolling, and advancing the screen dismiss
the tooltip; historical screens do not expose active tooltips.
Plain-text numeric menu markers, including padded forms such as `[  0]`, are
clickable choices; their original spacing is preserved. Each marker includes
the following label up to the next marker or end of that text fragment, excluding
trailing whitespace. Choices use yellow hover/focus for neutral text and amber
for chromatic text, including explicitly colored HTML children; only bracketed
label text is underlined. Applied text colors receive `has-text-color` and
`text-color-neutral` or `text-color-chromatic` classes. The heuristic treats
RGB channel spreads of 24 or less as neutral; it does not infer game state.
The CSS variable `--choice-hover-color` controls each category's hover color.
ERB-defined buttons, including section headings, retain their original input values.
UI buttons share a centered inline-flex foundation in `styles/shared/_terminal.scss`.
The `--button-background`, `--button-border`, `--button-color`,
`--button-hover-background`, `--button-hover-border`, `--button-radius`,
`--button-padding`, and `--button-gap` properties define intentional variants:
chips, transparent dialog close controls, tool buttons, library primary actions,
and destructive confirmation actions. Plain game-text choices opt out of this
chrome layout; specialized map, artwork, tab, and character controls retain
their own layouts. Controller badges share fixed geometry independent of the
label font size: Back and Close use centered inline B badges, while focused
actions and the time-stop watch retain their overlaid A and Y badges.
`PRINTPLAIN` and `PRINTPLAINFORM` suppress automatic choice recognition,
including for bracketed numbers. Both continue the current line; the latter
evaluates FORM interpolation and padding while the former prints literal text.

`DRAWLINE`, `CUSTOMDRAWLINE`, `DRAWLINESTR`, and `MAXWIDTH()` use the same
measured terminal column count rather than a fixed 80-character width. Custom
separators repeat whole patterns using half/fullwidth character widths.
Scrollbar space is reserved so scrolling does not shrink the measured width.
The browser sends an updated column count with each input, so newly generated
output follows window/zoom changes; existing scrollback is not regenerated.

Terminal presentation can be customized in `styles/shared/_base.scss` and
`styles/shared/_terminal.scss`: use
`--terminal-foreground` / `--terminal-background` for the default palette,
`.output-text` for output fragments, `.align-left` / `.align-center` /
`.align-right` for lines, and `.font-bold` / `.font-italic` / `.font-underline`
for ERB font styles. Plain text uses one span per fragment, without redundant
wrappers or inline default styles. Explicit non-default ERB colors use only
`--output-color` / `--output-background` inline variables, preserving mixed-color
lines; non-default whole-line backgrounds use `--line-background`.
Game HTML colors and dynamic image dimensions remain explicit.

```sh
npm test          # unit, loader, HTTP and optional local bundled-game integration
npm run check    # strict TypeScript checking
npm run build
npm run start:prod # compiled backend, no watch or automatic browser refresh
npm run compat   # JSON compatibility inventory on stdout
```

The browser layout test uses Chrome or Chromium when available; set `CHROME_PATH`
to its executable if it is installed elsewhere. It skips if no browser is found.
It measures room, actions, history and sidebar control layouts at comfortable and
constrained sizes, rather than only checking CSS declarations.
The local-game integration test skips when the ignored game directory is absent.
Keep `web/` alongside `dist/` when running the build. The server requires the
game's `ERB/`, `CSV/`, and `resources/` directories.

### Native compatibility checks

`test/native-compat.test.ts`, `test/history-compat.test.ts`,
`test/remaining-history.test.ts`, `test/core-conformance.test.ts`, and
`test/string-search.test.ts`, run the ERB fixtures
in `test/fixtures/` in interpreted and warmed JIT execution. The control-flow,
numeric, history (including `native-history-arrays.erb` and
`native-history-print.erb`, and `native-history-remaining.erb`), and string-builtin
fixtures were also run unchanged with **Emuera.NET 1.824+v24+EMv18+EEv56
NAudio** under Wine. To repeat the native check, make a throwaway game folder
with empty `CSV/` and an `ERB/` containing one fixture, copy a compatible
`Emuera.exe` there, enable `システム関数の上書きを許可する:YES` in
`emuera.config`, and run `wine ./Emuera.exe` from that folder. For
`native-history.erb`, also copy `native-history.erh` into `ERB/`. For
`native-history-remaining.erb`, copy its matching `.erh` and put
`CDFLAG,2,3` in `CSV/VariableSize.csv`. Each fixture
writes `emuera.log` with `OUTPUTLOG` and ends at `DONE`; compare its printed
lines with the expectations in the TypeScript test. Do not run these probes
inside an installed game's directory. The browser runtime additionally prints
its existing `Log written to emuera.log` notification.

The `native-global-reload.erb` fixture (with its matching `.erh` and binary
save mode enabled) checks that `LOADGLOBAL` restores built-in global data and
user declarations marked both `GLOBAL` and `SAVEDATA`, but leaves transient
`GLOBAL` declarations alone. AiSekai's title Options path relies on this:
reloading saved settings must not restore the empty startup name list.

EEv56 Wine probes confirm that `FORM中の三連記号を展開しない:YES` preserves
`***`, `+++`, `===`, `///`, and `$$$` literally, including in formatted string
literals, as this interpreter currently does. With that setting `NO`, native
Emuera expands them to character names; this mode is not yet implemented.

`native-string-escapes.erb` covers ordinary versus formatted string escapes,
eraTW's input-trim pattern, and regex operators that must stay literal.
Its escape and replacement expectations were checked by invoking the original
Emuera 1.824 assembly's `LexicalAnalyzer.ReadString` under Mono, then .NET
`Regex.Replace`, without launching the game UI. The escaping rules agree with
[Emuera-EM's lexer](https://github.com/ArtifactYu/era-for-Android/blob/fe54fae4693ab0f3d93bf38836f64d0fafbf6aa7/upstream/emuera.em/Emuera/Runtime/Script/Parser/LexicalAnalyzer.cs)
and the local tty parser independently corroborates `\s`, `\S`, and
unknown-escape handling.

`native-conformance-commas.erb` was run with the standalone Emuera.NET
1.824+v24+EMv18+EEv56 executable under Wine. Native control-flow statements and
`RETURNF` accept trailing empty comma arguments. A single comma before `=` is
also accepted for numeric and string assignments, including FORM text; a comma
on the right of a plain string assignment is literal text. Negative probes
confirmed that `VALUE ,= ,` succeeds with `#DIMS VALUE`, but fails for a missing
numeric value with `#DIM VALUE`, and
`VALUE ,,= 9` fails for an extra left-hand comma. Expression syntax remains
strict outside these statement argument forms.

The core conformance fixtures verify native shift-count masking (low six bits,
including negative counts), inclusive string `CASE ... TO ...` ranges, and
default built-in array dimensions. `CASE IS` deliberately retains the native
string `<=`/`>=` quirk; it is not used to implement range endpoints.
Character arrays normally default to 100 elements, except `TALENT`/`CFLAG`
(1000) and `JUEL`/`GOTJUEL` (200). `RESULTS`, `SAVESTR`, `GLOBALS`, `TSTR`,
`CUP`, and `CDOWN` default to 100. `DITEMTYPE` and `DA`-`DE` are 100-by-100
integer arrays; `TA`/`TB` are 100-by-100-by-100. `VariableSize.csv` overrides
remain supported.
Startup and `RESETDATA` restore `TARGET` to 1 and `ASSI` to -1, even before
characters exist. The default currency is `$`; `_Replace.csv` can override
its label and prefix/suffix placement. `MONEYSTR` shares `TOSTR`'s supported
standard and custom numeric formats.

The optional installed-suite test loads `OTHER/emuera-tty/compat` unchanged
and uses in-memory stores. At eraBasic revision
`f9966ea295cd9af37385d3dc2d8ae96a2cad3648`, all **528 checks** pass in both
execution modes. This includes the core, reflection, map, XML and data-table
topics, not every command of every Emuera variant. The test skips when the
ignored checkout is absent. Independent fixtures above capture the actual
fixes and their native results without copying the external suite into the
repository.

The installed-suite tests also run `OTHER/emuera-tty/tests/erb/strings_regex.erb`
unchanged with its shared helpers: all 26 checks pass in both modes. Its Rust
unit tests are useful leads, not native expectations: the checked-out
`src/regex.rs` expects `$12` to fall back to `$1` plus `2`, whereas native .NET
leaves an undefined `$12` literal. Native `$+` uses the last numbered group
even if unmatched, and named captures are numbered after unnamed ones.

The verified behavior includes NAND/NOR short-circuiting, `RETURN 0` when a
normal routine reaches its end (without clearing other result slots),
expression-function fall-through preserving `RESULT`, FOR/REPEAT counters
advancing on `BREAK`, ignored trailing argument separators, comma-before-compound
assignments, statement `==` assignment, and the unset default-character value
of `-1`. Native string `<=` and `>=` both behave as strict `<`; this legacy
quirk is intentional, including in JIT and `CASE IS` comparisons. Shift-JIS
width counts an unencodable supplementary character as two UTF-16 fallback bytes.
Scripts, CSVs, and config files accept CRLF, LF, and lone CR line endings.

History-derived regressions preserve semicolons in string `=` assignments while
retaining comments in numeric and string-expression assignments, including when
a local shadows a differently typed global. Statement expression arguments expand
`#DEFINE` macros before splitting on commas; literal output and quoted strings
are not expanded. A game variable named `VARS` can be assigned normally.
Character templates accept `Chara*.csv` names without numeric suffixes. Empty
templates are skipped, malformed number rows and data before the number produce
diagnostics, and duplicate template numbers keep the first definition.

`EJAC:0` starts at 10000; `GAMEBASE_GAMECODE` aliases `GAMEBASE_CODE`;
`ISDEFINED` tests macro existence, not variable existence. `PRINTCPERLINE X`
stores the configured count in X (or RESULT when omitted). TRAIN respects
`COM_ABLE初期値` when a command has no explicit `@COM_ABLEn` routine.
TRYLIST blocks attempt formatted FUNC targets in order and execute only the first
existing target, without evaluating arguments of missing targets. Calls can wait
for input; jumps unwind the current routine. As with other computed gotos,
TRYGOTOLIST cannot enter a loop from outside. Routines containing TRYLIST remain
interpreted; JIT callers correctly handle their suspension.

`VARSETEX` works as both an instruction and an expression returning 1; only the
instruction writes RESULT. One-dimensional fills ignore an embedded element
index. Numeric multidimensional fills can span all rows, beginning at the larger
of the embedded final index and `from`; string arrays fill only the selected row,
even with `setAllDim` enabled. These cases are checked against the native fixture
and the [VARSETEX reference](https://evilmask.gitlab.io/emuera.em.doc/Reference/VARSETEX.html).
Native character fills use character zero and interpret embedded indices as data
coordinates, not normal explicit-character/TARGET addressing. Missing values and
fills outside the final dimension report script errors rather than silently
defaulting or truncating the range.
`ENUMFILES` preserves the script's directory spelling in returned Windows paths,
while resolving directories case-insensitively. Native probes and the
[ENUMFILES reference](https://evilmask.gitlab.io/emuera.em.doc/Reference/ENUMFILES.html)
confirm the prefix behavior; game-directory confinement and symlink protection
remain enforced.
Files written by string-path `SAVETEXT` also participate in `ENUMFILES`, including
virtual directories not present on disk, case-insensitive `LOADTEXT`, and
prefetch staging. They remain in the save store; installed game files are not changed.

The remaining-history regressions cover `TRYCGOTO`/`TRYCGOTOFORM`,
`ENUMVAR`/`ENUMMACRO` begins-with/ends-with/contains searches, `RESETGLOBAL`,
`CUPCHECK`, `GETFOCUSCOLOR`, `GETLINESTR`, and `GETDISPLAYLINE`. Display-line
queries outside the retained display buffer return an empty string.
Enumeration preserves declaration spelling and omits routine-private variables.
RESETGLOBAL restores declared global initializers rather than erasing them.
CDFLAG supports both data axes, `CDFLAG1.csv`/`CDFLAG2.csv` symbols,
`CDFLAGNAME1`/`CDFLAGNAME2`, character reordering, and binary save round trips.
Its default dimensions are 1 by 1; CSV names do not enlarge those dimensions.
Two-dimensional character arrays, built-in CDFLAG and declared CHARADATA alike,
require the character index and both data indices; TARGET shorthand is not valid.
Native EE falls through the first branch of a missing conditional goto, even
for FORM targets; it does not enter CATCH. Native CUPCHECK prints the applied
change despite the older reference describing it as silent.

`REPLACE` mode 1 consumes a one-dimensional string array, one literal replacement
per match (exhausted entries become empty); mode 2 replaces literal substrings.
Ordinary three-argument regex replacements keep their .NET token behavior.
Native four-argument REPLACE reads the mode twice, before and after the source;
this observable order is retained for expressions with side effects.
Custom `TOSTR` formats support positive/negative/zero sections, empty-section
fallback, and selecting the zero section after scaling rounds a value to zero.
This is not arbitrary .NET custom-format support.

`ONEBINPUT`/`ONEBINPUTS` combine single-character answers with live-button
validation. Defaults and skipping use complete values, not their first character.
`CLEARTEXTBOX` synchronizes the browser input field. `TOOLTIP_IMG` enables
graphics-ID titles for custom tooltips and falls back to text when an ID is absent.
`DT_NOCASE` changes string filter comparisons per table, including cached filters
and XML round trips; newly created tables are case-sensitive, as in native EE.
Active timed numeric inputs reject empty submissions; only timeout (or an
input with no running timer) uses the numeric default.

Graphics readback (`GGETCOLOR`, `SPRITEGETCOLOR`) reports unsigned ARGB, including
low-alpha pixel values and live static-sprite crops. `GDASHSTYLE` affects server
readback and browser drawing; `CBGSETG`/`CBGCLEAR` also work as expressions.
`GSAVE`/`GLOAD` persist real `imgNNNN.png` files through the save store and refuse
missing/corrupt images or loading into an existing graphics ID. Storage errors
are surfaced rather than mistaken for a missing image.
Copied graphics snapshots whose drawing history exceeds 64 KiB are rasterized
to PNG before further compositing or output. This prevents nested outline and
image copies from expanding exponentially in the serialized output; the normal
output limit still applies. Small histories retain their original paint operations.
The browser replays compacted PNGs from data URLs, which are allowed by the
server's image content-security policy; scripts and network requests remain
restricted to the same origin.
The server uses the native Node modules `@napi-rs/canvas` and `@napi-rs/image`;
dependency installation must include the package for the host OS/CPU.
Fonts, text rasterization, triangle dash caps, and antialiasing can differ from
Windows GDI+. Readback of animation sprites is explicitly unsupported.
`SETANIMETIMER` sets RESULT to 1 in the verified native EE build. Explicit
positive intervals throttle browser animation during ordinary input waits;
nonpositive intervals stop refreshes, and timed input waits suppress them.
Without an explicit timer command the browser retains its existing automatic
animation behavior.

Expression functions reject executed native method-unsafe instructions such as
CALL/JUMP, RETURN, BEGIN, QUIT and waits, including PRINT...W and PRINT...N variants.
Plain printing, RETURNF and CALLF remain allowed. The existing eraFL VARI/VARS
local-declaration extension remains supported inside expression functions.
The main-screen hotpatch's command-rendering helper is an ordinary CALL/RETURN
routine because it calls game routines, rather than a #FUNCTION.

Numeric conversion checks distinguish `ISNUMERIC` from `TOINT`: empty base
prefixes are not numeric, signed exponents are rejected by `ISNUMERIC` but
accepted by `TOINT`, and a missing exponent in `TOINT("4e")` is an error.
Both functions report overflow instead of wrapping or quietly returning zero.
Full 64-bit hexadecimal/binary bit patterns still convert to signed values.

Regex compatibility includes Unicode predefined classes and word boundaries,
literal closing brackets outside character classes and at the start of a class
(including after `^`),
.NET inline `i`, `m` and `s` options (including repeated, nested and disabled
options), preserving group scope and alternation precedence,
.NET capture numbering (unnamed groups before named groups), `Regex.Escape`
punctuation/whitespace, and replacement tokens `${name}`, `$0`, `$+`, `$_`,
`$&`, ``$` ``, `$'`, and `$$`. An undefined numeric group such as `$12`
stays literal rather than falling back to `$1` plus `2`. This is not complete
.NET regex compatibility: supplementary-character matching still uses JavaScript
Unicode semantics, and numeric pattern backreferences are not remapped for
mixed named/unnamed captures. Invalid JavaScript regex syntax reports a script error.
Ordinary string literals follow Emuera's escaping rules: `\n`, `\t`, `\s`, and
`\S` produce a newline, tab, ASCII space, and full-width space; other escapes
consume the backslash and keep the following character (`\r` is `r`, not a
carriage return). Double a backslash to pass it to the regex engine: `"\\w"`
is the regex word class, while `"\w"` is the literal letter `w`. This also
explains eraTW's escaped trim pattern `"\(\^\\s\+\|\\s\+\$)"`: the string
lexer produces the ordinary regex `(^\s+|\s+$)`, not POSIX basic-regex syntax.

Reference checks:
[Emuera operators](https://evilmask.gitlab.io/emuera.em.doc/Emuera/operand.html),
[RETURN](https://evilmask.gitlab.io/emuera.em.doc/Reference/RETURN.html),
[BREAK/CONTINUE](https://evilmask.gitlab.io/emuera.em.doc/Reference/CONTINUE.html),
[configuration](https://evilmask.gitlab.io/emuera.em.doc/Emuera/config.html),
[TOINT/ISNUMERIC](https://evilmask.gitlab.io/emuera.em.doc/Reference/TOINT.html),
[ISDEFINED](https://evilmask.gitlab.io/emuera.em.doc/Reference/ISDEFINED.html),
[TRYLIST](https://evilmask.gitlab.io/emuera.em.doc/Reference/TRYLIST.html),
[.NET regex substitutions](https://learn.microsoft.com/en-us/dotnet/standard/base-types/substitutions-in-regular-expressions),
and [.NET character classes](https://learn.microsoft.com/en-us/dotnet/standard/base-types/character-classes-in-regular-expressions).
Other engines' tests are leads, not an oracle: native EE reports errors for
numeric overflow and uses culture-dependent number formatting. Its one-letter
built-in variables cannot be redeclared as private `#DIM` parameters, bare CSV
labels are not ordinary expression variables, and string FORM substitutions use
`%...%`, not numeric `{...}`. `ADDDEFCHARA` is restricted to the direct
`@SYSTEM_TITLE` routine. SP commands require the compatibility option; current EE
creates ordinary characters with `ADDSPCHARA`, and `GETSPCHARA` still returns -1.
`INITRAND` restores previously dumped state; it is not seeded by an argument.
Before a dump, native's zeroed RANDDATA produces zeros, so a repeatability test
there is not evidence that an INITRAND seed works. This runtime uses a different
random generator and does not emulate invalid/uninitialized RANDDATA.
Puchi-only FADE/SHAKE/font-edge/OUTPUTHINTS effects are not copied as no-ops.
Broader `TOSTR` formats, complete Anchor translation semantics, and full
filename-collation/priority behavior remain separate compatibility work.

### Offline Anchor name translations

This is script compatibility, not a second machine-translation service. Chrome's
on-device Translator API and the browser's page translation remain unchanged.
For games containing `Emuera-Anchor.exe`, recognized top-level `CSV/*_TR.csv`
files supply original-name/translated-name pairs. Basic FORM reads such as
`%ABLNAME:LOCAL%` use the supplied name translation; translated names can then
index the corresponding CSV-backed array. Subdirectory translation files and
unknown translation-table names are not used. PALAM uses `Param_TR.csv` when
`PARAM.CSV` exists, otherwise `Palam_TR.csv`.

The loader's `anchorTranslation` option explicitly enables this subset for an
Anchor game distributed without its executable, or disables it when needed.
Ordinary EE games do not acquire translation aliases merely because these
files exist. This gate intentionally avoids changing their script semantics.
Malformed translation rows and duplicate original names stop loading with a
filename/line error, matching Anchor rather than emuera-tty's skip-and-warn
behavior. Whitespace, comments and brace-continued entries are preserved.

The installed Anchor executable's retained Wine probe output verifies
`NAME=[Technique]` followed by `VALUE=42` after assigning through that translated
name; malformed/duplicate probes verify initialization failure. The original
managed assembly was also inspected without execution to confirm the table
list, exact-key mappings, comment handling and fatal validation. No Windows .NET
installation is required by this application or its tests.
This is not full Anchor support: translation memory, ALL fallbacks, TR_NAME,
TRCHARA, translated literals and complete translation-context propagation are
not implemented. The browser translator is still responsible for automatic
translation of displayed text.
The history/test audit exercised 21 executable topic suites (plus shared helper
files). Native-invalid test constructs were checked separately, not adopted as
compatibility requirements: private one-letter names, bare CSV labels in ordinary
expressions, string values in numeric FORM braces, SP defaults, and INITRAND seeds.
The reference timed-input script also assumes defaults on empty submissions;
native timed string input accepts empty text, while timed numeric input rejects it.

## Implemented subset

Identifier normalization is memoized in a bounded process-wide cache (65,536
entries, identifiers up to 256 characters). Argument splitting is cached per
runtime (16,384 entries, source strings up to 4,096 characters). Each runtime
also caches parsed `FORM` strings, assignment targets and operators, `CALL`
targets, `CASE` tests, and per-routine metadata (return type,
`DYNAMIC`/`REF` declarations, parameter targets and defaults). Variable
accesses normalize names once, and routines without `DYNAMIC`/`REF`
declarations reuse their evaluation context. Only lexical results are reused:
expressions are evaluated against current state on every execution. Inputs
beyond the cache limits are processed normally.

Execution hot paths are tuned for the game's call-heavy daily processing:
variable elements are stored in integer-keyed maps by row-major index (save
files keep the `i:j:k` address form); each scope caches name resolution
through its parent chain, invalidated when a scope with children changes its
declarations or references; compiled instructions keep their parsed
expressions, assignments and `CASE` tests; the most frequent instructions
(assignment, `IF`/`SIF`, loops, `SELECTCASE`, `RETURNF`) dispatch first; user
functions bypass builtin lookup once resolved; a function whose body is a
single `RETURNF` is evaluated without a generator; and literal `FINDELEMENT`
patterns skip the regex engine. Hot paths also avoid allocating closures per
call, which matters under `tsx` (`npm run dev`) because its esbuild
`keepNames` transform makes each closure creation expensive.

Two further layers can be switched off with the `Runtime` options
`intrinsics: false` and `jit: false`. Both are on by default.

- **Intrinsics** (`src/intrinsics.ts`) are native replacements for known game
  routines. Currently this covers the eraTW OBJ framework (`GET_INT`/`GET_STR`/`GET_OBJ`/
  `OBJNAME_TO_ID`/`GET_EXIST`/`MAKE_INT`/`MAKE_STR`), which otherwise
  dispatches through `CALLFORMF` and a name table on every lookup.
  Replacements are enabled only when the SHA-256 hash of the routine
  sources matches a version they were written against: the original
  framework, or the later one whose `OBJ_ID_SLOT` adds the reserved
  `OBJ_MOD_ID_FIRST`..`OBJ_MOD_ID_LAST` range. Any other edit to those
  routines falls back to the ERB.
- **JIT** (`src/jit.ts`) compiles a routine to a JavaScript function on its
  second call. Unsupported constructs fall back to single-stepping
  the interpreter for that line, or for the whole routine.
  - Compiled code is cached per loaded game and shared across `Runtime`
    instances, such as Start Game resets and test runs.
  - A static call-graph analysis over the raw routine lines (`FORM` call names
    are matched as globs) finds which routines can reach an input or wait.
    Only those routines run as generators.
  - Everything else, including calls into non-waiting routines, runs as plain
    synchronous JavaScript. Output is buffered in order.
  - If compiled synchronous code unexpectedly requests input, the runtime
    raises an internal error rather than losing the request.

On the "Wake up" flow (about 580k ERB lines), steady-state time is about 1.5×
faster than the interpreter (≈0.8s vs ≈1.2s). The first run is about the same
as the interpreter, because it pays ≈0.5s of compilation and analysis. The
remaining cost is spread across per-call overhead: scope setup, `DYNAMIC`
declarations and the expression evaluator. No single routine dominates.

- Recursive, deterministic ERB/ERH, ERD name-index and CSV discovery; UTF-8/BOM, UTF-16LE BOM,
  and strict Shift-JIS decoding. Source filenames and original line numbers
  survive indexing. Release- and debug-mode `[IF_DEBUG]`, `[IF_NDEBUG]`, `[ELSE]`,
  `[ENDIF]`, and `[SKIPSTART]`/`[SKIPEND]` handling.
- Macro-definedness conditionals `[IF NAME]` / `[ELSEIF NAME]` / `[ELSE]` /
  `[ENDIF]`, including nesting. Headers are loaded before ERB scripts.
  `[IF DEBUG]` tests whether a `DEBUG` macro exists; unlike `[IF_DEBUG]`, it
  does not test engine debug mode. Macro text expansion remains unsupported.
- Brace-delimited multiline statements are joined before comment processing,
  indexing, execution, and compatibility reporting. Diagnostics point to the
  first content row; quoted array values are not counted as instruction names.
  Builtin functions written as statements (`SPRITECREATE "X", G`, `LIMIT A, 0, 9`)
  count as recognised and store their value in `RESULT`/`RESULTS`, and repeated
  `EVENT*` definitions are normal event dispatch rather than gaps. Assignment
  lines with an extra left-hand comma (`VALUE ,= ,`) fail when executed, as in Emuera.
- Literal `PRINT` / `PRINTFORM` arguments preserve layout whitespace after the
  single command separator, including leading, trailing and full-width spaces.
- Indexed functions and labels; ordinary `CALL`, `JUMP`, `RETURN`, `GOTO`,
  `GOTOFORM`, and `TRYGOTO`/`TRYGOTOFORM` (which go on when the label is missing).
  `RESTART` repeats the current routine without rebinding arguments or resetting
  locals, clearing active loop bookkeeping and retaining the instruction budget.
  Numeric parameter targets such as `ARG:0` and private declared parameter
  targets, including default expressions and legacy comma-prefixed signatures.
  `CALLF`, `CALLFORM`, `CALLFORMF`, `TRYCALLF`, `TRYCALLFORMF`, `TRYCALLFORM` and `TRYCCALLFORM`/`CATCH`/
  `ENDCATCH` support dynamic dispatch; missing-target branches do not swallow
  errors inside existing routines. Literal call and jump targets use native
  string escapes (`TOILETIN\G_END` resolves to `TOILETING_END`) in both syntax
  checks and execution. `CALLF`-style instructions discard the return
  value. Expression functions may print (output appears before the caller's);
  input inside them is an error. Bounded recursion shares static locals and
  creates fresh `DYNAMIC` locals. `#LOCALSIZE` and `#LOCALSSIZE` are respected.
- `RESETDATA` resets ordinary and private state while preserving globals, constants
  and title/CSV metadata. `ADDCHARA` instantiates numbered character CSV templates;
  character variables have isolated storage and omitted character indices use
  `TARGET`. `CHARADATA` header variables (up to 2 dimensions per character, optionally
  `SAVEDATA`) move with characters through `ADD`/`DEL`/`SWAP`/`COPY`/`PICKUPCHARA`,
  saves and `SAVECHARA`. `REF` parameters (for CALL and expression functions) bind the
  caller's whole array as in Emuera: an index on the argument is ignored, a sizeless
  `REF` is 1-D, and constants, character variables, other types and other ranks are
  rejected. `BEGIN FIRST` unwinds the caller and dispatches `EVENTFIRST`
  routines in `#PRI`/normal/`#LATER` order, respecting `#SINGLE`.
  `FORCE_BEGIN` accepts the same states and uses the same transition and style
  reset as `BEGIN`; this interpreter already allows `BEGIN` from nested routines
  without the native engine's system-state restrictions.
  `_Rename.csv` substitutions are applied before script indexing.
- Character CSV queries (`EXISTCSV`, `CSVNAME`, `CSVCALLNAME`, `CSVNICKNAME`,
  `CSVMASTERNAME`, `CSVBASE`, `CSVABL`, `CSVTALENT`, `CSVEXP`, `CSVRELATION`,
  `CSVFLAG`, `CSVCFLAG`, `CSVMARK`, `CSVJUEL`, `CSVEQUIP`, `CSVCSTR`), bounded `RAND:n`,
  `FINDELEMENT`, `ARRAYREMOVE`, bit manipulation, FORM field padding,
  hexadecimal `TOSTR`, Unicode/string/HTML helpers support new-game setup.
  Character CSV numeric fields follow Emuera's leading-integer parsing, allowing
  trailing notes; omitted values mean 1. Invalid nonempty values that default to
  1 are explicitly recorded in diagnostics.
  `GETCSVNOBYNAME`, `GETCSVNOBYNICKNAME`, `GETCSVNOBYCALLNAME` and
  `GETCSVNOBYMASTERNAME` look up template numbers by exact name, returning -1
  when absent and the last loaded match for duplicates. `HASH_XXH32` hashes
  UTF-8 strings using seed-zero xxHash32 and returns an unsigned 32-bit value.
- `RAND:n` rejects non-positive bounds by default. With `CompatiRAND` enabled,
  zero returns 0 and other bounds use a random number from 0 to 32767 modulo
  the bound's absolute value, matching Emuera's eraMaker compatibility mode.
  The `RAND()` function still rejects non-positive bounds in either mode.
- Session-local data tables: `DT_CREATE`, `DT_EXIST`, `DT_RELEASE`, `DT_CLEAR`,
  `DT_COLUMN_ADD`, `DT_ROW_ADD`, `DT_ROW_LENGTH`, `DT_COLUMN_LENGTH`,
  `DT_CELL_GET`, `DT_CELL_GETS`, `DT_CELL_ISNULL`, `DT_CELL_SET`, and
  `DT_SELECT`, as commands and expression functions. Columns support strings and
  signed 8/16/32/64-bit integers, nullable cells and Emuera's integer clamping.
  Row positions are zero-based; opaque positive IDs remain stable and support
  ID-based lookup. Selection returns its count and populates `RESULT:1` onward
  with matching IDs. Filters currently support a single case-sensitive equality
  comparison against a quoted string (with doubled-apostrophe escaping) or integer.
  The bundled catalog creates 75 actual achievement rows; regression tests also
  verify a legacy achievement's claimed/completed state.
- Achievement helpers: `SUMARRAY` for bare one-dimensional numeric arrays with
  optional start/end-exclusive bounds; binary/decimal exponent integer literals
  (`1p4`, `2e3`); string-valued FORM conditionals inside expressions;
  and `MONEYSTR` using the same numeric formatting as `TOSTR`. Currency label
  and prefix/suffix placement come from `_Replace.csv`.
- User-defined `#FUNCTION` / `#FUNCTIONS` expression functions and `RETURNF`,
  typed results, defaults and omitted expression-call arguments. Expression
  functions cannot yield output or request input.
  `EXISTMETH` returns 1 for numeric methods, 2 for string methods, and 0 for
  ordinary routines, built-ins and missing names; statement form sets `RESULT`.
- A parsed expression AST, never JavaScript `eval`. Signed 64-bit integer
  arithmetic, comparisons, bitwise operators, short-circuit logical operators,
  `? ... # ...` conditionals, strings, array access, and selected built-ins
  (`ABS`, `MIN`, `MAX`, `LIMIT`, `TOSTR`, `TOINT`, `STRLENU`, `MAXWIDTH`,
  `GETCOLOR`, `GETSTYLE`, `EXISTVAR`, `GETVARS`, `VARSIZE`, `GETNUM`).
  Bare array indices bind tightly; parenthesize computed indices.
  Prefix and postfix `++`/`--` work inside expressions and computed assignment
  indices (`ITEMS:(COUNT++) = 7`); each index is evaluated exactly once.
- `ISNUMERIC` and `TOINT` follow Emuera's literal parser: `0x`/`0b` prefixes,
  `e`/`p` exponents and an ignored `.digits` tail are accepted. Non-numeric
  strings (including any full-width character) give `ISNUMERIC` 0 and `TOINT` 0.
- Full-width spaces (U+3000) count as whitespace only when the config
  `全角スペースをホワイトスペースに含める` is YES (Emuera's default). This game sets
  it to NO, so leading/trailing U+3000 in values such as colored map rows is kept.
- Sparse, bounds-checked numeric/string variables; one- to three-dimensional
  `#DIM`/`#DIMS`, constant initializers, ERH globals, static private variables,
  and per-call `DYNAMIC` private variables.
  Declarations initialize lazily on access. A subset of built-in arrays is
  available; the full Emuera variable catalog is not implemented.
- CSV name-to-index mappings and `*NAME` tables, plus basic GameBase metadata.
  Basic built-in array sizes come from `VariableSize.csv`; trailing empty CSV
  fields (including before comments) are ignored, but missing or invalid
  dimensions are rejected. `-1` disabled arrays are not accessible.
  This game's `proto` version marker maps to the unversioned
  numeric version `0`, allowing its ERB version formatter to run. Other
  non-numeric version markers still fail explicitly.
  Character CSV templates are instantiated by `ADDCHARA`, including initial
  names, stats, flags, relationships, juels and character strings. Keys may be
  Japanese or Emuera's English names (`CFLAG`, `NAME`, `BASE`…, any case);
  unknown keys are reported at load and skipped, as in Emuera.
- `IF`/`ELSEIF`/`ELSE`, single-instruction `SIF`, `SELECTCASE` (values,
  inclusive `TO` ranges, `IS` comparisons, default), exclusive-end `FOR`,
  `WHILE`, `DO`/`LOOP`, `REPEAT`, `BREAK`, and `CONTINUE`.
- Plain `PRINT`/`PRINTL`/`PRINTW`; `PRINTFORM`, `PRINTV`, `PRINTS` variants
  with optional `L`/`W`; basic `{integer}` and `%string%` interpolation;
  string `=` formatted assignment and `'=` expression assignment;
  numeric compound assignment and increment/decrement. Numeric `=` and string
  `'=` batch assignments advance along the final array dimension without wrapping.
  Expression assignments ignore trailing `;` comments while retaining semicolons
  inside quoted strings; string `=` formatted assignments keep literal semicolons.
- `@"..."` formatted string expressions, nested interpolation and lazy
  `\@ condition ? true text # false text \@` FORM conditionals. As in Emuera's
  lexer, conditionals do not nest: inside an arm the next `\@` closes it (a
  missing `#` arm is allowed), `"` is literal text and only `%…%`/`{…}` are
  expressions. `\s`/`\S` are half/full-width spaces. Comments and argument lists
  correctly handle nested quoted expressions inside FORM strings.
- `MAP_CREATE`, `MAP_RELEASE`, `MAP_SET` and `MAP_EXIST`/`MAP_SIZE`/`MAP_HAS`/
  `MAP_GET`, backed by actual runtime maps with matching expression and
  statement forms. Duplicate creation returns 0 without clearing the map.
  Missing maps return -1 from size/has/set/remove/clear, or empty from get;
  release always returns 1. Removing a missing key from an existing map also
  returns 1. Names and keys remain case-sensitive. Flat `PRINTDATA`/`PRINTDATAL`/
  `PRINTDATAW` blocks choose randomly among `DATA`/`DATAFORM` entries.
- Array scans (`MATCH`, `MAXARRAY`, `MINARRAY`, `FINDELEMENT`, `FINDLASTELEMENT`,
  `SUMARRAY`) and character scans (`CMATCH`, `MAXCARRAY`, `MINCARRAY`,
  `SUMCARRAY`); value-filling and ranged `VARSET`; `__INT_MAX__`/`__INT_MIN__`.
- String instructions (`STRLEN*`, `STRLENS*`, `SUBSTRING*`, `STRFIND*`,
  `STRCOUNT`) store into `RESULT`/`RESULTS`; `TOFULL`/`TOHALF`.
- Bare `RETURN` sets `RESULT:0` to zero (leaving other result elements unchanged),
  rather than preserving a previous call's return value. This also applies to JIT execution.
  `RETURNFORM` formats its argument, then evaluates the resulting comma-separated
  integer expressions into `RESULT` before returning. `BARSTR(value, max, length)`
  returns the same clamped bar as the `BARSTR` statement writes to `RESULTS`.
  `SAVENOS [destination]` writes the configured save-slot count (default 20)
  to the destination or `RESULT`; `SAVENOS()` returns that count.
  `PUTFORM` appends formatted text to the writable, unsaved `SAVEDATA_TEXT`
  string, which the default autosave clears before calling `SAVEINFO`.
  `SORTCHARA [variable[, FORWARD|BACK]]` stably sorts character data by the
  chosen element (default `NO`), keeping `MASTER` in place and remapping
  `TARGET`/`ASSI`. These features cover eraAS's current lexical compatibility
  gaps; its new-game, autosave and manual-save flow has a regression test.
- `SPLIT` (optional count variable, default `RESULT`; truncates to the array),
  `REPLACE`, `STRLENS`, `HTML_TOPLAINTEXT`, and `HTML_POPPRINTINGSTR` support
  the game's tip-wrapping helper. HTML-to-text parsing uses parse5; popped print
  text is removed from the browser before the wrapped replacement is rendered.
- Timed input: `TINPUT`/`TINPUTS`/`TONEINPUT`/`TONEINPUTS` and `TWAIT`. The browser
  runs the timer and calls `/api/timeout` on expiry; the runtime then prints the
  timeout message (`時間切れ表示`, default 時間切れ), replacing the optional
  "残り" countdown line, and echoes the default as the input. As in Emuera, an
  empty Enter before expiry does not take the default, and `TWAIT` with a
  nonzero flag cannot be skipped. Input made while an animation frame is loading
  is sent once the frame is shown, so the animated colored map stays usable.
- `INPUTMOUSEKEY [timeout]` hides the input box and sends the next click
  (left/middle/right, with RESULT:4 = -1 and RESULT:5 the clicked button's value,
  or RESULTS for a string button), wheel notch (±120) or key (its Windows key
  code, plus Shift/Alt bits in RESULT:2) as RESULT:0-5. Positions are Emuera
  client pixels from the bottom-left, so y is negative. A timeout gives RESULT:0 = 4.
- `INPUT`, `INPUTS`, `ONEINPUT`, `ONEINPUTS` (their argument is the value an empty
  input gives, shown as the input box placeholder; FORM text for the `S` forms),
  `INPUTMOUSEKEY`, `WAIT`, `FORCEWAIT`, `PRINTBUTTON`/`PRINTBUTTONC`,
  `HTML_PRINT`, line drawing/clearing, RGB colors, alignment, `THROW`, `QUIT`.
  Output and input requests are structured events, independent of the browser.
  `HTML_PRINT` finishes any pending plain-text line before printing its HTML,
  as Emuera does; empty HTML prints nothing. This keeps upward-offset portraits
  below preceding controls when scripts reserve their space with `<br>` lines.
  `FONTSTYLE` carries bold (1), italic (2), strikeout (4) and underline (8);
  `FONTBOLD`/`FONTITALIC`/`FONTREGULAR` adjust it. The `PRINT` family (including
  `S`/`V`/`FORMS`, `C`/`LC` alignment, `K`/`D` modes, `PRINTSINGLE*`, `PRINTPLAIN*`),
  `CUSTOMDRAWLINE`/`DRAWLINEFORM` are supported; `REDRAW` reads bit 0 (off/on),
  accepting refresh bit 1 and ignoring higher bits as Emuera does, and uses the existing
  snapshot buffering. Release-mode debug instructions (`DEBUGPRINT*`,
  `DEBUGCLEAR`, `ASSERT`) do not evaluate their arguments; in debug mode they
  write to the debug output panel or check the assertion. `CLEARMEMORY` clears interpreter parser/compiler caches and
  requests V8 garbage collection when Node exposes it; it returns observed
  reclaimed heap bytes (possibly zero).
- `CALLTRAIN`/`STOPCALLTRAIN` queue `SELECTCOM:1..n` train commands as in
  Emuera: status/command list output is skipped during the run, each step prints
  `＜コマンド連続実行：i/n＞`, unavailable commands go to `USERCOM`, and
  `@CALLTRAINEND` runs at the end. While output is skipped, input instructions
  are skipped too; `SKIPDISP` sets `RESULT`.
- `PRINT_RECT`/`PRINT_SPACE` emit inline `<shape>` rectangles/spaces.
- `BINPUT`/`BINPUTS` validate typed and clicked input against the active retained
  buttons; no buttons means an immediate default, or an error without one.
  `INPUTANY` writes numeric input to `RESULT` and other input to `RESULTS`.
  `SETTEXTBOX` updates the browser field and `GETTEXTBOX` reads the runtime's
  value; unsent browser edits are not observable by a running script.
  BINPUT's optional nonzero mouse-side-channel mode still fails explicitly.
  `ARRAYMSORTEX` reorders named arrays together, supports ascending/descending
  order and explicit counts, and validates all targets before changing them.
  `ENUMFILES` supports wildcards, recursion and output arrays. Paths are confined
  to the game directory, case-insensitive, and returned with Windows separators;
  recursive searches skip symlinks. `MAP_GETKEYS` supports joined and array output,
  `MAP_REMOVE` removes keys, and `MAP_TOXML` exports escaped key/value pairs.
- `PRINT_IMG` shares the inline HTML sprite renderer, including hover sprites,
  dimensions, offsets and color matrices. `SPRITEDISPOSEALL(0)` preserves
  resource-CSV sprites; a nonzero argument disposes them for that runtime only.
  `GSETPEN`, `GSETFONT`, `GDRAWLINE` and `GDRAWTEXT` create browser canvas
  operations. `GGETFONT`, `GGETFONTSIZE` and `GGETFONTSTYLE` read that state.
  `GGETTEXTSIZE` and `HTML_STRINGLINES` use fixed-cell measurements, not exact
  platform GDI+ font metrics. `STRFORM` expands FORM text without printing.
  `EXISTSOUND` checks local sound files.
- `PLAYBGM` loops local background audio; `PLAYSOUND` plays up to ten concurrent
  effects with an optional repeat count (minimum one). `STOPBGM`/`STOPSOUND`
  stop the respective channels. `SETBGMVOLUME`/`SETSOUNDVOLUME` clamp to 0..100,
  affect existing and future playback, and leave `RESULT` unchanged.
  The server serves allowlisted MP3/WAV/Ogg/FLAC/M4A/AAC files from the game's
  sound directory only; codec support depends on the browser. Playback and
  loading errors are displayed. Autoplay restrictions prompt for a click/key
  and retry on that gesture. Resume restores BGM and volumes, but does not
  replay old effects. New runs and library return stop the old audio.
  The header's Previous and Next track controls play supported audio files from
  the current track's directory, in filename order, without changing game state.
  When no game BGM is playing, Play can start a random file from the game's
  `sound/music` tree, then the sibling `pops-tw/sound/music` tree, then
  `GAMES/sound/music`, using the first tree with browser-playable music.
  Manual tracks use that tree as their
  playlist; later game-selected BGM replaces them. Music files are never saved
  as game state, and returning to the library stops playback.
  Selecting a track resumes playback if paused; supported media keyboards can
  also invoke these controls.
  Subsequent game BGM commands take precedence; a page reload restores the
  game-selected track. Pausing also pauses a player-selected track.
  Terminal-only clients receive the same audio state but do not play it.
- Tooltip custom font, font size, colors, delay and duration settings are sent to
  the browser. Textbox and tooltip settings survive session resume.
- Resource CSV sprite rectangles and local PNG/WebP/JPEG/GIF/BMP serving.
  Named `<img src='SPRITENAME'>` images are cropped from sprite sheets.
  Basic HTML paragraphs, breaks, emphasis, code labels, fonts (color only), numeric choices,
  nonbuttons and HTTP(S) links are rebuilt as allowlisted DOM nodes.
  Hotpatches may also use `<div>`, `<meter>`, `era-*` classes and
  `<era-open>`/`<era-close>` box markers, which are not Emuera features (see [hotpatches.md](hotpatches.md)).
  As in Emuera, an image is drawn from the top of its line (shifted by `ypos`)
  and does not make the line taller. Scripts print blank lines to reserve its
  height, so the picture overlaps those lines rather than pushing them down.
  Image sizes and offsets are in the game's units: unitless values are
  percentages of the configured font size (`フォントサイズ`) and `px` values are
  pixels. Both are scaled from the configured line height (`一行の高さ`) to the
  terminal's line height (which keeps the configured ratio to the font size). Negative sizes flip the image. A picture inside a
  button or tooltip element highlights the whole picture on hover, and its
  tooltip opens below the picture; an `srcb` picture replaces `src` while the
  pointer is over the button, as in Emuera. The game marks the selected
  character (`TARGET`) only by recolouring its name, so every step also reports
  `TARGET` and the client gives the picture button whose value is
  `1000 + TARGET` (the game's picture-button convention) an `is-target` class,
  styled with an aqua glow and underline. The other characters' pictures get
  `is-not-target` and are slightly faded and desaturated until hovered. Unsupported tags and
  missing images show errors.
- Graphics (`GCREATE`, `GCREATEFROMFILE`, `GCLEAR`, `GSETBRUSH`, `GFILLRECTANGLE`,
  `GSETCOLOR`, `GDRAWSPRITE`, `GDRAWG`, `GDRAWGWITHROTATE`, `GDRAWGWITHMASK`, `GDISPOSE`) build
  display lists instead of pixels. As in Emuera, `SPRITECREATE` sprites reference
  their G live: a disposed G makes them "not created". Color matrices are 5x5
  integer array blocks scaled by 1/256. An html output that shows a runtime-made
  sprite carries a snapshot of its picture, which the browser paints on a
  `<canvas>`. `GGETCOLOR` cannot read pixels (it returns 0), `GSAVE`/`GLOAD`
  are unsupported, and animated sprites draw nothing.
  `CBGSETG`/`CBGSETSPRITE` fix a G or sprite to the client area
  (offset from its bottom-left; z > 0 behind the text, z < 0 in front) until
  `CBGCLEAR`/`CBGREMOVERANGE`. A step's snapshot carries the full layer list
  only when it changed, and the server keeps the latest so a reload restores it.
  Referenced graphics are refreshed when their content changes.
  `CBGSETBUTTONSPRITE` carries normal/hover pictures and tooltip text;
  `CBGSETBMAPG` installs a separate pixel hit map. Opaque pixels select their
  24-bit RGB value, switch matching sprites to their hover picture, and populate
  `INPUTMOUSEKEY`'s `RESULT:4` when clicked. Removing buttons does not remove
  the hit map; `CBGCLEAR` clears both, without disposing their source graphics.
  Both visible layers and the hit map survive session resume.
  While back layers are shown, text backgrounds are transparent so they show
  through.
  Browser runs report the actual drawable client width/height in game pixels
  at startup and on input/timer steps. `CLIENTWIDTH()`/`CLIENTHEIGHT()` use those
  dimensions, with the same scale used to place CBG canvases and map mouse
  coordinates, rather than always reporting the configured desktop window size.
  Headless runs retain the configured dimensions. `ISACTIVE()` reports browser
  visibility/focus (headless runs default to active).
  `MOUSEX()`/`MOUSEY()` report the latest pointer position at each execution step,
  in the same game pixels as `INPUTMOUSEKEY`: the origin is the drawable area's
  bottom-left and Y is negative above it. Movement is tracked without clicking,
  including outside the drawable area; coordinates are not clamped.
  Headless runs and browser runs before the first pointer event default to zero.
  Translation protects marked map panels and unmarked text-art rows (box/block
  drawing or repeated forest/tree scenery), including labels in separate spans.
  These receive `translate="no"` and `notranslate` before staged output is shown,
  preserving their character-cell layout with both the on-device translator and
  browser page translation. Ordinary descriptions and menus remain translatable.
  Timed `INPUTMOUSEKEY` frames are capped at 60 FPS: delays shorter than
  1/60 second use that interval, while longer delays and other input timers
  are unchanged. Mouse clicks, wheel events and keys received during a timed
  frame's request/render are queued for the next frame instead of discarded.
  `AWAIT` yields to the browser event loop, including when its delay is omitted
  or zero, so inactive-window polling loops cannot block the server. Explicit
  delays accept 0–10000 milliseconds; the browser transport uses a minimum 1 ms
  timer and does not allow clicks or message skipping to bypass it.
  See [sprites.md](sprites.md) for how sprites are stored, sent and painted.
- **eraFlappyTengu** (separate from eraFL): the unmodified public game is
  regression-tested when installed under `GAMES/eraflappytengu`, through its
  first rendered frame, click-to-play, timed updates, focus loss and resume,
  Escape to exit, and `FORCE_BEGIN TITLE` to play again. Its lexical compatibility
  report has no gaps or loader diagnostics.
  Movement and upward flaps are tested with a controlled clock. The browser's
  60 FPS cap keeps the game's integer-divided physics from rounding to zero
  at sub-15 ms frame times; no game scripts are patched.
  Its lowercase `csv/` directory works without renaming.
- A presentation-only patch recognizes the title's exact 35-strip HTML sequence
  and contiguous resource rectangles, rendering one cropped image instead of
  35 images and metadata requests. ERB files, runtime output and `LINECOUNT`
  remain unchanged. The browser retains 35 logical lines for `CLEARLINE`,
  including partial removal from the bottom. Incomplete/changed sequences,
  inline text, side-by-side images and other HTML use the normal renderer.
  This targeted patch lives in `src/render-patches.ts`, outside the game code.

## Deliberate limits

The compatibility inventory tracks recognized opcodes. Runtime support depends
on their expressions, argument forms, and reachable paths.
Its **Check syntax** action parses every loaded, active routine, including paths
not yet played, without executing scripts or changing game state. It checks block
structure, declarations, parameters, assignments, expressions and FORM text, and
lists file/line diagnostics. Unsupported instructions are counted separately.
Static regex patterns in `STRCOUNT`, `REPLACE`, `REGEXPMATCH`, `FINDELEMENT`
and `FINDLASTELEMENT` are compiled with the same .NET-to-JavaScript translation
used during play. Invalid patterns and unsupported regex constructs appear as errors with
the function name and source location. String literals, macro-expanded literals,
literal concatenations and constant FORM strings are checked without matching
input or running game code. Literal `REPLACE` mode 2 is a plain-text operation
and is excluded; dynamic patterns and dynamic regex/plain-text modes are not
resolved. User-defined functions overriding these built-ins are also excluded.
Ignored duplicate routine definitions are marked with an info symbol and counted
as info rather than errors; calls continue to use the first definition.
Informational diagnostics are dimmed in both report sections. Unsupported
`CALLSHARP` entries include the called method name; supported replacements
remain excluded from the gaps.
Invalid character CSV integers that use the native fallback value of 1 are also
informational; numeric overflow remains an error.
The Wine-verified `native-conformance-fl-syntax.erb` covers eraFL's omitted
`FOR` start (zero) and statement-form `ENCODETOUNI`, whose argument is FORM
text, not a string expression. Quotes in that statement are literal; the
expression function `ENCODETOUNI(...)` still takes a string expression.
Prefix increments and decrements strip trailing comments from their targets,
while string assignments continue to preserve literal semicolons.
The same scan returns a separate `references` list of reference warnings,
without adding them to the syntax-error count. Variable references recognize
built-ins, ERH globals, and declarations in the current routine (including
REF, DYNAMIC and inline declarations); callers' locals and other routines'
locals are not in scope. CSV/ERD index names and command keywords are not
treated as variables. Static CALL/JUMP targets and expression function calls
are checked against loaded routines and built-ins, as appropriate for the
instruction. Missing optional TRY/FUNC targets are not warned about, and
generated FORM target names are not resolved. All checks inspect parsed
expressions without evaluating initializers or executing game code.
Results are cached until the game is reloaded. Preprocessor-disabled code is
excluded, just as it is during play. This is a syntax check, not execution:
variable types and bounds, missing dynamic call targets, and regex patterns or
expressions constructed at runtime can still fail while playing.
For example, this game uses millions of instructions, macros, game-save loading,
character-management operations, additional engine lifecycle transitions, drawing
APIs, and extensions that are not implemented yet.

Not supported: older text-format Emuera saves, `BEGIN` states other
than `FIRST`, full character-management APIs, general random APIs, other event
dispatch or overloaded functions, general macro expansion and replace tables,
the full configuration and
variable-size rules, audio APIs, arbitrary HTML/CSS, exact Windows animation timing,
or exact Emuera layout/line-measurement semantics. `MAXWIDTH()` uses terminal
columns measured at browser run start, never fewer than the configured window
width (default 120 in direct/API runs); restart
the run after resizing or changing browser zoom. Some game layouts assume Emuera's
fixed window width (for example the Palam list's items per row), so a wider browser
can wrap them early. `STRLENS`/`SUBSTRING` count CP932 bytes. Regex helpers use
JavaScript regex syntax plus .NET inline options (`(?i)`, `(?m)`, `(?s)`), not
all .NET regex extensions. Only argument-free flat
print-data blocks, basic/padded FORM interpolation, and standard/sectioned numeric
`TOSTR` formatting are supported; more complex forms still fail explicitly.
Data-table filters support a defined expression subset, not arbitrary .NET expressions.
Tables are isolated per runtime and are not saved by `SAVEGLOBAL`; IDs use a
monotonic session-local counter rather than the native engine's time-derived values.
The colored-map renderer and subsequent new-game setup remain unsupported.

The first unsupported instruction on an executed path stops that runtime.
Malformed function signatures are diagnosed during indexing and rejected if
called. Unsupported directives remain visible in the inventory. Function-local
unsupported directives stop execution when entering that function.

Game execution on the server is bounded to 250,000,000 instructions between input requests.
eraRanceK's default scenario uses about 187 million while repeatedly rebuilding
its diplomacy maps (around 11 seconds on the development machine); this is finite
setup work, not an infinite loop. Its real new-game path is regression-tested
within that budget. The server's demo shares the budget because its scenarios run the game. Direct runtimes default to
50,000. All runs retain a 2 MB
output limit between input
requests, 128 call frames, 16 KB request bodies, and eight active sessions
(30-minute idle expiry). This is a **local development tool**. It listens only on loopback,
checks Host/Origin, uses a CSP, and prevents resource traversal (including
symlinks). No game-supplied scripts or event attributes are attached to the DOM.

## Layout and next compatibility work

- `src/loader.ts`: script/data/resource indexing and encoding.
- `src/expression.ts`, `src/variables.ts`: expression and variable semantics.
- `src/format.ts`, `src/strings.ts`, `src/html.ts`: FORM and text parsing.
- `src/storage.ts`: memory/file global storage adapters.
- `src/data-tables.ts`: session-local typed data-table storage and lookups.
- `src/save-format.ts`, `src/storage.ts`: native binary save encoding and atomic file persistence.
- `src/compiler.ts`, `src/runtime.ts`: control-flow compilation and execution.
- `src/compatibility.ts`: unsupported-feature inventory.
- `src/server.ts`: HTTP/session/resource adapter.
- `web/`: terminal renderer and input client; `web/areas/` holds the main screen's per-area header art (an SVG per area, plus pixel-art panoramas per season and day/night imported with `npm run area-art`; see [hotpatches.md](hotpatches.md#area-pictures)); `web/maps/` takes optional drop-in pictures for the text maps (see [hotpatches.md](hotpatches.md#map-pictures)).
- `test/`: conformance, HTTP, loader and bundled-game regression tests.

Next work should follow the verified new-game path into housing's colored-map
renderer, then housing/options and the `BEGIN SHOP` game loop.
Pre-defined character selection needs additional character-management operations.
Native Continue is covered through the bundled save's post-load gameplay input;
later gameplay can still encounter unsupported operations.
Keep unsupported behavior explicit and add conformance tests for each feature.

Language references: [Emuera wiki](https://wiki.eragames.rip/index.php/Emuera),
[ERB format](https://wiki.eragames.rip/index.php/Emuera/eramaerb),
[operators](https://wiki.eragames.rip/index.php/Emuera/exop),
[user variables](https://wiki.eragames.rip/index.php/Emuera/UserVars),
[HTML output](https://wiki.eragames.rip/index.php/Emuera/exhtml).
