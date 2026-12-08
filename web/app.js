import { createTranslation, protectMapTranslation } from "./translate.js";
import { createLibrary } from "./library.js";
import { sky, prepareSkyArt } from "./sky.js";
import { characterHistoryEnabled, disposeCharacterChats, sendInlineChat, setHistoryTranslator, setupCharacterHistoryToggle, setupInlineChat } from "./interaction-history.js";
import { relationshipTimeline } from "./relationship-timeline.js";
import { activeLlm, listModels, PROVIDERS, setupLlmConfig, translateGameText } from "./llm.js";
import { createOutputTools, gameOutputText } from "./output-tools.js";
import { encountersEnabled, gossipEnabled, memoriesEnabled, runEncounters, runGossip, runMemories, writeMemory } from "./encounters.js";
import { cached, LruCache } from "./cache.js";
import { profiling, profileStart, profileEnd } from "./performance.js";
import { decorateCommandNumbers, setupKeyboardNavigation, touchInput } from "./navigation.js";
import { setupArtworkDemo } from "./art-demo.js";
import { activateControllerAction, setupControllerMenu, syncGameControllerHints, setPreviewControllerHints } from "./controller-menu.js";
import { createCheckbox, choiceControl, setupRadio, syncRadioGroups } from "./controls.js";
import { createAutoAdvance, screenTransitionIndex } from "./auto-advance.js";
import { createLayoutDiagnostics } from "./layout-diagnostics.js";
import { describeActionDirection } from "./action-directions.js";

const layoutDiagnostics = createLayoutDiagnostics();
let layoutDiagnosticPanel = null;
function showLayoutDiagnostic(reportText) {
  console.error(reportText);
  if (!layoutDiagnosticPanel) {
    layoutDiagnosticPanel = document.createElement("details");
    layoutDiagnosticPanel.className = "layout-diagnostic";
    const summary = document.createElement("summary");
    summary.textContent = "Layout problem detected";
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "ui-button ui-button--small";
    copy.textContent = "Copy report";
    copy.addEventListener("click", async () => {
      try {
        const text = layoutDiagnosticPanel.querySelector("pre").textContent;
        if (globalThis.eraDesktop) await globalThis.eraDesktop.writeClipboard(text);
        else await navigator.clipboard.writeText(text);
        message("Layout report copied.");
      } catch (error) { message(`Could not copy layout report: ${error.message}`, true); }
    });
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "ui-button ui-button--small";
    dismiss.textContent = "Dismiss";
    dismiss.addEventListener("click", () => { layoutDiagnosticPanel.hidden = true; });
    const content = document.createElement("pre");
    layoutDiagnosticPanel.append(summary, copy, dismiss, content);
    terminal.before(layoutDiagnosticPanel);
  }
  layoutDiagnosticPanel.querySelector("pre").textContent = reportText;
  layoutDiagnosticPanel.hidden = false;
}

const componentSample = new URLSearchParams(location.search).get("component");
if (componentSample) document.body.classList.add("is-component-preview");
let previewDisabled = false;
if (componentSample) document.addEventListener("era-preview-state", (event) => {
  const state = event.detail;
  if (typeof state?.disabled !== "boolean" || typeof state?.controllerHints !== "boolean")
    throw new Error("Invalid component preview state");
  previewDisabled = state.disabled;
  setPreviewControllerHints(state.controllerHints);
  updateControls();
});
const terminal = document.querySelector("#terminal");
const timeEffect = document.querySelector("#time-effect");
const timeState = document.querySelector("#time-state");
let timeStopped = null;
let timeEffectTimer = null;
let lastCommand = "";
function clearTimeEffect() {
  clearTimeout(timeEffectTimer);
  timeEffectTimer = null;
  timeEffect.hidden = true;
  timeEffect.classList.remove("is-freezing", "is-resuming");
}
function showTimeState(stopped, fresh = false) {
  terminal.classList.toggle("is-time-restoring", fresh || timeStopped === null || typeof stopped !== "boolean");
  terminal.style.setProperty("--era-freeze", stopped === true ? "1" : "0");
  if (typeof stopped !== "boolean") {
    clearTimeEffect();
    timeStopped = null;
    timeState.hidden = true;
    document.body.classList.remove("is-time-frozen");
    return;
  }
  const changed = timeStopped !== null && timeStopped !== stopped;
  timeStopped = stopped;
  timeState.hidden = !stopped;
  document.body.classList.toggle("is-time-frozen", stopped);
  if (fresh) clearTimeEffect();
  if (!changed || fresh) return;
  clearTimeEffect();
  document.querySelector("#time-effect-title").textContent = stopped ? "TIME FROZEN" : "TIME RESUMED";
  document.querySelector("#time-effect-detail").textContent = stopped ? "The world holds its breath" : "The world moves again";
  timeEffect.hidden = false;
  // Restart the burst even if two transitions arrive before the previous effect ends.
  void timeEffect.offsetWidth;
  timeEffect.classList.add(stopped ? "is-freezing" : "is-resuming");
  timeEffectTimer = setTimeout(clearTimeEffect, 1800);
}
const status = document.querySelector("#status");
if (componentSample) terminal.before(status);
const command = document.querySelector("#command");
const send = document.querySelector("#submit");
send.classList.add("ui-button--send");
const report = document.querySelector("#compatibility");
const tooltip = document.querySelector("#game-tooltip");
let tooltipTarget = null;
const translation = createTranslation({ onChange: (status) => showTranslation(status) });
const outputTools = createOutputTools({
  writeClipboard: (text) => globalThis.eraDesktop
    ? globalThis.eraDesktop.writeClipboard(text)
    : navigator.clipboard.writeText(text),
  translate: translateGameText,
  onChange: showOutputTools,
});
setHistoryTranslator((root) => translation.translateTree(root));
const demoButton = document.querySelector("#demo");
/** The menu's run buttons: the demo, then one per game (#game is the default game's; see showGames()). */
const startButtons = [demoButton, document.querySelector("#game")];
const restartButton = document.querySelector("#restart");
const middaySaveButtons = [document.querySelector("#controller-midday-save")];
const middayLoadButtons = [document.querySelector("#controller-midday-load")];
let midday = null;
let continueAvailable = false;
/** The games the server offers ({ id, title, display, metrics }, from /api/runtime); the first is the default. */
let games = [];
let runMode = "game";
/** The game the current run plays; the demo runs on the default game. */
let runGame = null;
/** Whether the current run is in Emuera's debug mode; new runs use the saved preference. */
let runDebug = false;
const DEBUG_KEY = "era-typescript.debug";
const debugPreferred = () => localStorage.getItem(DEBUG_KEY) === "1";
const debugButton = document.querySelector("#debug-toggle");
const debugPanel = document.querySelector("#debug-output");
const debugLog = document.querySelector("#debug-log");
/** Appends a snapshot's debug window text (DEBUGPRINT), after emptying it for DEBUGCLEAR. */
function showDebugOutput(snapshot) {
  if (snapshot.debugClear) debugLog.textContent = "";
  if (!snapshot.debug) return;
  const atEnd = debugLog.scrollTop + debugLog.clientHeight >= debugLog.scrollHeight - 4;
  debugLog.append(snapshot.debug);
  if (debugLog.textContent.length > 200_000) debugLog.textContent = debugLog.textContent.slice(-100_000);
  if (atEnd) debugLog.scrollTop = debugLog.scrollHeight;
}
const gameTitle = (id) => (games.find((game) => game.id === id) ?? games[0])?.title ?? "Game";
let session = null;
let qaMode = false;
let agentConnected = false;
let qaSnapshot = null;
let qaRender = 0;
/** Steps the server has delivered for this session; sent with input so a stale duplicate tab is refused. */
let step = 0;
// The running session survives a page reload through this tab's sessionStorage (see resume()).
const RUN_KEY = "era-typescript.run";
function savedRun() {
  try {
    const run = JSON.parse(sessionStorage.getItem(RUN_KEY) ?? "null");
    return typeof run?.session === "string" && (run.mode === "game" || run.mode === "demo")
      && (run.game === undefined || typeof run.game === "string") ? run : null;
  } catch { return null; }
}
/** The address names the current game (?game=k, or ?demo), so reloads and dev hot reloads keep to it. */
function urlRun() {
  const params = new URLSearchParams(location.search);
  if (params.has("demo")) return { mode: "demo" };
  const game = params.get("game");
  return game ? { mode: "game", game } : null;
}
function showRunInUrl() {
  const url = new URL(location.href);
  url.searchParams.delete("game");
  url.searchParams.delete("demo");
  if (runMode === "demo") url.searchParams.set("demo", "");
  else if (runGame) url.searchParams.set("game", runGame);
  window.history.replaceState(window.history.state, "", url.href.replace(/([?&]demo)=(?=&|#|$)/, "$1"));
}
function rememberRun() {
  if (componentSample) return;
  if (session && input) sessionStorage.setItem(RUN_KEY, JSON.stringify({ session, mode: runMode, game: runGame }));
  else sessionStorage.removeItem(RUN_KEY);
}
let input = null;
let busy = false;
let automaticWaitActive = false;
function isAutomaticWait(request = input) {
  return !!request?.blocking && request.timeout != null;
}
const AUTO_ADVANCE_KEY = "era-typescript.auto-advance";
const autoAdvanceToggle = document.querySelector("#auto-advance-toggle");
autoAdvanceToggle.checked = !componentSample && localStorage.getItem(AUTO_ADVANCE_KEY) === "1";
const autoAdvance = createAutoAdvance(
  () => autoAdvanceToggle.checked && !agentConnected && session && !busy && !document.hidden
    && !document.body.classList.contains("is-home")
    && !document.querySelector("dialog[open], #menu-panel:not([hidden]), .screen.is-active .era-dialog:popover-open")
    && input?.kind === "wait" && !input.blocking && !input.timeout ? input : null,
  () => { void submit("", null, true); },
);
autoAdvanceToggle.addEventListener("change", () => {
  localStorage.setItem(AUTO_ADVANCE_KEY, autoAdvanceToggle.checked ? "1" : "0");
  autoAdvance.update();
});
document.addEventListener("visibilitychange", () => autoAdvance.update());
window.addEventListener("pageshow", () => autoAdvance.update());
window.addEventListener("pagehide", () => autoAdvance.clear());
const autoAdvanceObserver = new MutationObserver(() => autoAdvance.update());
autoAdvanceObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
for (const dialog of document.querySelectorAll("dialog"))
  autoAdvanceObserver.observe(dialog, { attributes: true, attributeFilter: ["open"] });
autoAdvanceObserver.observe(document.querySelector("#menu-panel"), { attributes: true, attributeFilter: ["hidden"] });
/** Characters the player just ran into, from the last command screen, waiting for the LLM to give them a say. */
let pendingEncounters = null;
/** Cancels LLM encounter reactions still running when the player moves on. */
let encounterRun = null;
let timedWait = null;
let expiring = false;
let queuedSubmit = null;
let currentLine = null;
let currentScreen = null;
// Screens finished by a click-to-continue wait stay bright until the player submits a real input.
let continuedScreens = [];
let outputRoot = terminal;
let pendingImages = [];
let generation = 0;
let lastCharacterHistory = null;
const sprites = new LruCache(2 * 1024 * 1024, 512);
const SETTINGS_KEY = "era-typescript.settings";
/** Emuera's configured font size and line height (emuera.config), the units game image layouts are written in. */
let metrics = { fontSize: 18, lineHeight: 19, columns: 20 };
const BASE_DEFAULTS = { foreground: "#c0c0c0", background: "#000000", selection: "#ffff00", font: "ＭＳ ゴシック" };
let gameDefaults = { ...BASE_DEFAULTS };
let settings = { ...gameDefaults };
function savedSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") ?? {};
    return Object.fromEntries(["foreground", "background", "selection", "font"]
      .filter((name) => typeof saved[name] === "string").map((name) => [name, saved[name]]));
  } catch { return {}; }
}
function displaySettings() {
  const { foreground, background, selection, font } = settings;
  return { foreground, background, selection, font };
}
function applySettings(force = false) {
  const root = document.documentElement.style;
  root.setProperty("--terminal-foreground", settings.foreground);
  root.setProperty("--terminal-background", settings.background);
  root.setProperty("--selection-color", settings.selection);
  const font = settings.font && !/["\\;{}<>]/.test(settings.font) ? `"${settings.font}", ` : "";
  root.setProperty("--terminal-font", `${font}"BIZ UD Gothic", "MS Gothic", "ＭＳ ゴシック", monospace`);
  const form = document.querySelector("#settings-form");
  for (const name of ["foreground", "background", "selection", "font"])
    if (force || form.elements[name] !== document.activeElement) form.elements[name].value = settings[name];
  terminalColumns();
  fitMoveMaps();
}
function updateSetting(name, value) {
  const saved = savedSettings();
  if (value === undefined || value === gameDefaults[name]) delete saved[name];
  else saved[name] = value;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(saved));
  settings = { ...gameDefaults, ...saved };
  applySettings();
}
const keyboardNavigation = setupKeyboardNavigation({
  terminal, command,
  canNavigate: () => (!busy || expiring) && input?.kind !== "mousekey",
});
const characterHistory = setupCharacterHistoryToggle(() => {
  showCharacterHistory(lastCharacterHistory);
  updateControls();
  scheduleHtmlPositions();
});
const settingsLoaded = (async () => {
  settings = { ...gameDefaults, ...savedSettings() };
  applySettings();
  try {
    const runtime = await api("/api/runtime");
    qaMode = runtime.qa === true;
    {
      if (qaMode) autoAdvanceToggle.checked = false;
      const { installQaBridge } = await import("./qa.js");
      installQaBridge({
        state: () => ({
          session, step, busy: busy || automaticWaitActive, rendering: terminal.hasAttribute("aria-busy"),
          game: runGame, input, render: qaRender,
          snapshot: qaSnapshot && {
            status: qaSnapshot.status, error: qaSnapshot.error, title: qaSnapshot.title,
            target: qaSnapshot.target, timeStopped: qaSnapshot.timeStopped,
          },
        }),
        resume,
      });
      if (!qaMode) {
        const { installLiveMcp } = await import("./mcp.js");
        installLiveMcp({
          bridge: window.eraQA,
          connected: value => {
            agentConnected = value;
            if (value) {
              autoAdvanceToggle.checked = false;
              autoAdvance.clear();
              clearTimedWait();
              encounterRun?.abort();
            }
            scheduleTimedWait();
          },
          message,
        });
      } else document.querySelector("#agent-toggle").hidden = true;
    }
    games = runtime.games ?? [];
    const componentsLink = document.querySelector("#components-link");
    if (componentsLink) componentsLink.hidden = !runtime.development;
    showGames();
    if (games.length) useGameDisplay(games[0].id);
    await document.fonts.ready;
    terminalColumns();
  } catch (error) { message(`Could not load game settings: ${error.message}`, true); }
})();
/** Emuera's colors, font and layout metrics come from each game's emuera.config; the player's settings override them. */
function useGameDisplay(id) {
  const game = games.find((entry) => entry.id === id) ?? games[0];
  if (!game) return;
  gameDefaults = { ...BASE_DEFAULTS, ...game.display };
  if (game.metrics) metrics = game.metrics;
  // Emuera spaces lines by the configured line height; images that span lines are laid out against it.
  document.documentElement.style.setProperty("--line-height", String(Math.min(3, Math.max(1, metrics.lineHeight / metrics.fontSize))));
  settings = { ...gameDefaults, ...savedSettings() };
  applySettings();
}
/** Lists the server's games in the menu's Run section, in catalogue order. */
function showGames() {
  for (const button of startButtons.splice(2)) button.remove();
  const [first, ...others] = games;
  const button = startButtons[1];
  button.hidden = !first;
  if (!first) return;
  button.dataset.game = first.id;
  button.textContent = first.title;
  let last = button;
  for (const game of others) {
    const extra = document.createElement("button");
    extra.className = "ui-button ui-button--menu-item";
    extra.dataset.game = game.id;
    extra.setAttribute("aria-pressed", "false");
    extra.textContent = game.title;
    last.after(extra);
    last = extra;
    startButtons.push(extra);
    extra.addEventListener("click", () => { void chooseRun("game", game.id); });
  }
}
new ResizeObserver(() => {
  placeBackground();
  scheduleHtmlPositions();
  fitMoveMaps();
  if (input && !busy && !terminal.querySelector(".era-dialog:popover-open")) revealOutputVertically();
}).observe(terminal);

function revealOutputVertically() {
  const line = lastOutputLine();
  if (!line) return;
  const viewport = terminal.getBoundingClientRect();
  const top = viewport.top + terminal.clientTop;
  const bottom = top + terminal.clientHeight;
  const at = line.getBoundingClientRect();
  if (at.bottom > bottom) terminal.scrollTop += at.bottom - bottom;
  else if (at.top < top) terminal.scrollTop += at.top - top;
}

async function watchDevelopment() {
  let runtime;
  try { runtime = await api("/api/runtime"); }
  catch (error) {
    message(`Cannot check reload status: ${error.message}. Retrying...`, true);
    setTimeout(() => { void watchDevelopment(); }, 1500);
    return;
  }
  function showReloadActivity(runtime) {
    const reloading = !!(session && runMode === "game" && runtime.games.find(game => game.id === runGame)?.reloading);
    document.body.classList.toggle("is-reloading", reloading);
  }
  showReloadActivity(runtime);
  const revisions = new Map(runtime.games.map(game => [game.id, game.reload?.revision ?? 0]));
  if (sessionStorage.getItem("era-dev-reloaded")) {
    sessionStorage.removeItem("era-dev-reloaded");
    if (!session && !busy) message("Development reload complete. Starting a fresh run.");
  }
  let disconnected = false;
  async function poll() {
    try {
      const next = await api("/api/runtime");
      if (runtime.development && !runtime.qa && next.instance !== runtime.instance) {
        sessionStorage.setItem("era-dev-reloaded", "1");
        location.reload();
        return;
      }
      showReloadActivity(next);
      if (disconnected) {
        disconnected = false;
        message("Server reconnected.");
      }
      for (const game of next.games) {
        const reload = game.reload;
        const previous = revisions.get(game.id) ?? 0;
        revisions.set(game.id, reload?.revision ?? 0);
        if (!session || runMode !== "game" || game.id !== runGame || !reload || reload.revision <= previous) continue;
        if (reload.status === "reloaded") {
          if (qaSnapshot?.refreshable && !busy && input && !pendingScreen) {
            if (!await refreshScreen("Refreshing screen...")) continue;
          }
          message("Hot reload complete.");
        } else message(`Hot reload failed: ${reload.errors.map(error => error.message).join("; ")}`, true);
      }
    } catch (error) {
      document.body.classList.remove("is-reloading");
      if (!disconnected) message(`Server disconnected (${error.message}); waiting for restart...`, true);
      disconnected = true;
    }
    setTimeout(() => { void poll(); }, 1000);
  }
  setTimeout(() => { void poll(); }, 1000);
}
void watchDevelopment();

function message(value, error = false) {
  status.textContent = value;
  status.classList.toggle("error", error);
}
async function api(url, data) {
  const started = profileStart();
  if (runGame === "eratohotw-aisekai-v0-6" && ["/api/start", "/api/input", "/api/timeout"].includes(url)
    && games.some(game => game.id === runGame && game.aiSekaiBridge)) {
    const llm = activeLlm();
    if (llm) {
      const { provider, endpoint, model, apiKey, jsonMode } = llm;
      data = { ...data, aiSekai: { provider, endpoint, model, apiKey, jsonMode } };
    }
  }
  const response = await fetch(url, data === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json", ...(profiling ? { "X-Era-Profile": "1" } : {}) }, body: JSON.stringify(data),
  });
  const received = profileStart();
  const result = await response.json();
  if (profiling) {
    profileEnd("response.decode", received);
    profileEnd("request", started, { route: url.split("?")[0], step: result.step, serverTiming: response.headers.get("Server-Timing"),
      serverHeapBytes: Number(response.headers.get("X-Era-Heap-Bytes")) || undefined });
  }
  if (!response.ok) throw Object.assign(new Error(result.error ?? `HTTP ${response.status}`), { status: response.status });
  return result;
}
// Activity feedback: the cursor changes at once; the progress bar and timer fade in
// (style.css) only if the step is slow, so fast steps don't flicker.
const activityChip = document.querySelector("#activity");
const activity = { start: 0, response: 0, delay: null, tick: null };
function seconds(ms) { return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s`; }
function beginActivity() {
  clearTimeout(activity.delay);
  clearInterval(activity.tick);
  activity.start = performance.now();
  activity.response = 0;
  document.body.classList.add("is-busy");
  // The previous duration stays (fading out via CSS) until the running display starts.
  activity.delay = setTimeout(() => {
    document.body.classList.add("is-busy-visible");
    activityChip.classList.remove("is-done", "is-slow");
    activityChip.removeAttribute("title");
    activityChip.hidden = false;
    const update = () => {
      activityChip.textContent = `${activity.response ? "Rendering" : "Running"} ${seconds(performance.now() - activity.start)}`;
    };
    update();
    activity.tick = setInterval(update, 100);
  }, 120);
}
// Marks the end of the server step, so the summary can separate script time from render time.
function activityResponded() { activity.response = performance.now(); }
function endActivity() {
  clearTimeout(activity.delay);
  clearInterval(activity.tick);
  document.body.classList.remove("is-busy", "is-busy-visible");
  if (!activity.start) return;
  const end = performance.now();
  const total = end - activity.start;
  const script = (activity.response || end) - activity.start;
  activity.start = 0;
  activityChip.hidden = false;
  activityChip.classList.add("is-done");
  activityChip.classList.toggle("is-slow", total >= 1000);
  activityChip.textContent = seconds(total);
  activityChip.title = `Last step took ${seconds(total)}: script ${seconds(script)}, render ${seconds(total - script)}`;
}
function endRequestActivity() {
  if (isAutomaticWait()) {
    automaticWaitActive = true;
    activity.response = 0;
    if (!activity.start) beginActivity();
  } else {
    automaticWaitActive = false;
    endActivity();
  }
}
function updateSendAppearance() {
  send.dataset.empty = String(!busy && !!input && input.kind !== "wait" && command.value === "");
}

function updateControls() {
  const working = busy || automaticWaitActive;
  for (const button of terminal.querySelectorAll(".screen.is-active .era-title-continue")) {
    if (componentSample === "buttons") continue;
    button.setAttribute("aria-disabled", String(!continueAvailable));
    button.title = continueAvailable ? "Continue the newest save" : "No game saves";
  }
  for (const button of middaySaveButtons) {
    button.hidden = runMode !== "game" || !midday;
    button.disabled = busy || !midday?.available;
    button.title = midday?.available ? "Replace the quicksave" : "Return to TW's main command screen to quicksave";
  }
  for (const button of middayLoadButtons) {
    button.hidden = runMode !== "game" || !midday;
    button.disabled = busy || !session;
  }
  for (const button of terminal.querySelectorAll(".screen.is-active .era-quicksave"))
    button.setAttribute("aria-disabled", String(runMode !== "game" || !midday?.available));
  autoAdvance.update();
  document.querySelector("#continue-hint").hidden = !autoAdvance.isPaused() || busy
    || input?.kind !== "wait" || !!input.blocking || !!input.timeout;
  const chatting = mainChatInput(input, terminal.querySelector(".screen.is-active .era-main-chat"));
  terminal.classList.toggle("is-waiting", !working && input?.kind === "wait");
  // Timer refreshes keep the field enabled so typing and focus survive animation frames.
  command.disabled = (working && !expiring) || !input || !!input.blocking;
  send.disabled = !input || working;
  send.setAttribute("aria-disabled", String(working || !input));
  send.textContent = input?.kind === "wait" ? "Continue" : "Send";
  updateSendAppearance();
  command.title = !input ? "Not waiting for input" : input.singleCharacter
    ? input.kind === "integer" ? "Type one digit (no Enter needed)" : "Type one character (no Enter needed)"
    : chatting ? "Enter a command number, or text to speak to the selected character"
    : input.kind === "integer" ? "Enter a whole number" : input.kind === "wait" ? "Press Enter to continue" : "Enter text";
  startButtons.forEach((button) => { button.setAttribute("aria-disabled", String(busy)); });
  restartButton.setAttribute("aria-disabled", String(busy));
  debugButton.disabled = busy;
  command.placeholder = input?.kind === "wait" ? "" : input?.defaultValue !== undefined
    ? `Enter for ${JSON.stringify(input.defaultValue)}` : chatting ? "Command number, or say something…" : input ? lastCommand : "";
  [...terminal.querySelectorAll(".choice"), ...islandRoot.querySelectorAll(".choice")].forEach((button) => {
    if (button.classList.contains("era-image-switch")) {
      button.disabled = !button.closest(".screen.is-active, .island-root") || !!button.closest(".dialog-prompt-history") || busy || previewDisabled;
      return;
    }
    const value = input?.kind === "integer" && /^-?\d+$/.test(button.dataset.value) ? BigInt(button.dataset.value).toString() : button.dataset.value;
    const skyContinue = button.matches(".era-sky-dialog .era-wait-continue");
    const waitContinue = input?.kind === "wait" && skyContinue;
    choiceControl(button).disabled = !button.closest(".screen.is-active, .island-root") || !!button.closest(".dialog-prompt-history") || button.classList.contains("is-stale") || (working && !expiring) || !input || (input.kind === "wait" && !waitContinue) || !!input.blocking
      || (skyContinue && !waitContinue)
      || button.getAttribute("aria-disabled") === "true"
      || previewDisabled
      || !!input.buttonValues && !input.buttonValues.includes(value);
  });
  syncRadioGroups(terminal);
  syncRadioGroups(islandRoot);
}
function screen() {
  if (currentScreen?.parentElement !== outputRoot) {
    currentScreen = document.createElement("div");
    currentScreen.className = "screen is-active";
    outputRoot.append(currentScreen);
  }
  return currentScreen;
}
let dialogPromptId = 0;
function retireDialogPrompt(body) {
  const lines = [...body.querySelectorAll(".line:not(.era-marker):not(.dialog-prompt-history)")];
  if (!lines.length) return;
  const id = String(++dialogPromptId);
  for (const line of lines) {
    line.dataset.dialogPrompt = id;
    line.classList.add("dialog-prompt-history");
    line.inert = true;
  }
  return id;
}
function reviveDialogPrompt(body) {
  const last = [...body.querySelectorAll(".line:not(.era-marker)")].at(-1);
  if (!last?.classList.contains("dialog-prompt-history")) return false;
  for (const line of body.querySelectorAll(".dialog-prompt-history")) {
    if (line.dataset.dialogPrompt !== last.dataset.dialogPrompt) continue;
    line.classList.remove("dialog-prompt-history");
    delete line.dataset.dialogPrompt;
    line.inert = false;
    line.querySelectorAll(".choice.is-selected").forEach((choice) => { choice.classList.remove("is-selected"); });
  }
  return true;
}
function lastOutputLine() {
  const lines = terminal.lastElementChild?.querySelectorAll(".line:not(.era-marker)");
  return lines?.[lines.length - 1];
}
function retireScreen(screen = currentScreen) {
  if (!screen) return;
  disposeCharacterChats(screen);
  hideTooltip();
  const currentScreen = screen;
  currentScreen.classList.replace("is-active", "is-history");
  const selected = currentScreen.querySelector(".choice.is-selected");
  if (selected) {
    // Dim sibling subtrees, not the selected button's ancestors: ancestor
    // opacity would also dim the selected button and cannot be undone on it.
    function dimSiblings(parent) {
      for (const child of [...parent.childNodes]) {
        if (child === selected) continue;
        if (child instanceof Element) {
          if (child.contains(selected)) dimSiblings(child);
          else child.classList.add("history-dimmed");
        } else if (child.nodeType === Node.TEXT_NODE && child.textContent) {
          const span = document.createElement("span");
          span.className = "history-dimmed";
          child.replaceWith(span);
          span.append(child);
        }
      }
    }
    dimSiblings(currentScreen);
  }
  currentScreen.querySelectorAll("button, input").forEach((button) => { button.disabled = true; });
  currentScreen.querySelectorAll("a[href]").forEach((link) => {
    link.dataset.href = link.getAttribute("href");
    link.removeAttribute("href");
    link.setAttribute("aria-disabled", "true");
    link.tabIndex = -1;
  });
  currentScreen.querySelectorAll("[data-tooltip]").forEach((element) => { element.tabIndex = -1; });
}
// Undo retireScreen when CLEARLINE removes the output that followed a screen, so
// its choices are usable again. Emuera keeps old buttons valid until new ones are
// printed; choices that exist now are marked so later new choices can retire them.
function reviveScreen(group) {
  restoreHistoryScreen(group);
  group.classList.replace("is-history", "is-active");
  group.querySelectorAll(".history-dimmed").forEach((element) => { element.classList.remove("history-dimmed"); });
  group.querySelectorAll(".choice.is-selected").forEach((button) => { button.classList.remove("is-selected"); });
  group.querySelectorAll("a[data-href]").forEach((link) => {
    link.setAttribute("href", link.dataset.href);
    delete link.dataset.href;
    link.removeAttribute("aria-disabled");
    link.removeAttribute("tabindex");
  });
  group.querySelectorAll("[data-tooltip]").forEach((element) => {
    if (element.matches("button, a[href], .checkbox-control")) element.removeAttribute("tabindex");
    else element.tabIndex = 0;
  });
  group.querySelectorAll(".choice").forEach((button) => { button.classList.add("is-revived"); });
  group.querySelectorAll(".line").forEach((line) => { line.classList.add("is-revived-line"); });
  currentScreen = group;
  currentLine = null;
}
const SCROLLBACK_LINES = 500;
const archivedScreens = new WeakMap();
/** Detached originals preserve CLEARLINE/menu revival without cloning or laying out retired GUI trees. */
function restoreHistoryScreen(group) {
  const archived = archivedScreens.get(group);
  if (!archived) return;
  group.replaceChildren(...archived.original.childNodes);
  archivedScreens.delete(group);
}
function compactHistoryScreen(group) {
  if (archivedScreens.has(group)) return;
  const original = document.createElement("div");
  const sources = new Map();
  const rows = [];
  for (const source of group.querySelectorAll(".line")) {
    const row = document.createElement("div");
    row.className = "line";
    row.dataset.logicalLines = source.dataset.logicalLines ?? "1";
    const echo = source.querySelector(".scrollback-input");
    const gui = source.closest(".era-box") || source.querySelector(
      "button, a, img, canvas, svg, input, select, textarea, meter, table, .sprite-clip");
    const text = echo ? echo.textContent : gui || source.classList.contains("era-marker") ? "" : source.textContent;
    row.textContent = text && !ruleTail.test(text) ? text : "";
    row.hidden = !row.textContent.trim();
    sources.set(row, source);
    rows.push(row);
  }
  original.append(...group.childNodes);
  group.replaceChildren(...rows);
  archivedScreens.set(group, { original, sources });
}
function trimScrollback() {
  const groups = [...outputRoot.querySelectorAll(".screen.is-history")];
  for (const group of groups) compactHistoryScreen(group);
  let retained = 0;
  // Count logical output, including hidden GUI/marker lines, so invisible history is bounded too.
  for (const group of groups.reverse()) {
    const archived = archivedScreens.get(group);
    for (const row of [...group.children].reverse()) {
      const count = Math.max(1, Number(row.dataset.logicalLines));
      if (retained + count > SCROLLBACK_LINES) {
        removeLine(archived.sources.get(row));
        archived.sources.delete(row);
        row.remove();
      }
      retained = Math.min(SCROLLBACK_LINES, retained + count);
    }
    if (!group.childElementCount) group.remove();
  }
}
// Once a revived screen's choices go stale (new choices were printed after them), its leading output that is wholly
// from before the revival moves to a history screen of its own, so it looks and behaves like any older screen.
function splitStaleOutput() {
  for (const group of outputRoot.querySelectorAll(".screen.is-active")) {
    const stale = [];
    for (const child of group.children) {
      const lines = child.matches(".line") ? [child] : [...child.querySelectorAll(".line")];
      if (!lines.length || !lines.every((line) => line.classList.contains("is-revived-line"))) break;
      stale.push(child);
    }
    group.querySelectorAll(".is-revived-line").forEach((line) => { line.classList.remove("is-revived-line"); });
    if (!stale.length) continue;
    const history = document.createElement("div");
    history.className = "screen is-active";
    history.append(...stale);
    group.before(history);
    retireScreen(history);
  }
}
function hideTooltip() {
  clearTimeout(tooltipDelay);
  clearTimeout(tooltipDuration);
  tooltipTarget?.removeAttribute("aria-describedby");
  if (tooltipTarget?.matches(".checkbox-control")) choiceControl(tooltipTarget).removeAttribute("aria-describedby");
  tooltipTarget = null;
  tooltip.hidden = true;
  if (tooltip.matches(":popover-open")) tooltip.hidePopover();
  tooltip.textContent = "";
}
let tooltipDelay;
let tooltipDuration;
let tooltipSettings = null;
function useTooltipSettings(settings) {
  tooltipSettings = settings;
  const custom = settings?.custom;
  Object.assign(tooltip.style, {
    fontFamily: custom && settings.font ? settings.font : "",
    fontSize: custom ? `${settings.fontSize}px` : "",
    color: custom ? settings.color : "", backgroundColor: custom ? settings.background : "",
    textAlign: custom && settings.format !== undefined ? ["left", "center", "right"][settings.format] : "",
  });
}
/** An element's box including any pictures inside it, which overflow their zero-height line. */
function visibleBox(element) {
  let { left, top, right, bottom } = element.getBoundingClientRect();
  for (const clip of element.querySelectorAll(".sprite-clip")) {
    const box = clip.getBoundingClientRect();
    left = Math.min(left, box.left); top = Math.min(top, box.top);
    right = Math.max(right, box.right); bottom = Math.max(bottom, box.bottom);
  }
  return { left, top, right, bottom };
}
const setupHelpOwners = new WeakMap();
function describe(element, description) {
  // Emuera.EM/EE show a literal "<br>" in tooltip text as a line break (and interpret no other markup there).
  description = description.replaceAll("<br>", "\n");
  element.classList.add("has-tooltip");
  element.dataset.tooltip = description;
  if (!element.matches("button, a[href], .checkbox-control")) element.tabIndex = 0;
  async function show() {
    if (!element.classList.contains("has-tooltip")) return;
    if (busy || !element.closest(".screen.is-active, .cbg-layer, .island-root") || element.closest(".dialog-prompt-history") || element.matches(".is-stale")) return;
    if (element.closest(".era-occupant-list") && element.querySelector(".sprite")) return;
    hideTooltip();
    if (element.matches(".era-setup-trait, .era-setup-detail")) {
      const help = element.closest(".era-setup-traits-layout")?.querySelector(".era-setup-trait-help-text");
      if (help) {
        if (help.dataset.defaultDescription === undefined) help.dataset.defaultDescription = help.textContent;
        setupHelpOwners.set(help, element);
        help.dataset.description = description;
        const lines = (description || "No description available.").split("\n");
        const translated = () => lines.map((line) => translation.text(line, () => {
          if (help.isConnected && help.dataset.description === description) help.textContent = translated();
        })).join("\n");
        help.textContent = translated();
        return;
      }
    }
    tooltipTarget = element;
    const id = description.trim();
    const picture = tooltipSettings?.custom && tooltipSettings.image && /^[+-]?\d+$/.test(id)
      && Number(id) >= -2147483648 && Number(id) <= 2147483647
      ? tooltipSettings.pictures?.[String(Number(id))] : null;
    const painted = picture ? await paintPicture(picture).catch((error) => {
      console.error("Could not render image tooltip:", error);
      return null;
    }) : null;
    if (tooltipTarget !== element) return;
    if (painted) {
      const canvas = newCanvas(picture.width, picture.height);
      canvas.getContext("2d").drawImage(painted, 0, 0);
      tooltip.replaceChildren(canvas);
    } else {
      // Each line is translated on its own so line breaks survive translation.
      const avatar = element.querySelector(".era-tooltip-avatar");
      const text = document.createElement("span");
      const lines = description.split("\n");
      const translated = () => lines.map((line) => translation.text(line, () => { if (tooltipTarget === element) text.textContent = translated(); })).join("\n");
      text.textContent = translated();
      tooltip.replaceChildren(...(avatar ? [avatar.cloneNode(true), text] : [text]));
    }
    tooltip.hidden = false;
    // In the top layer, so it shows above an open dialog.
    if (tooltip.popover && !tooltip.matches(":popover-open")) tooltip.showPopover();
    element.setAttribute("aria-describedby", tooltip.id);
    if (element.matches(".checkbox-control")) choiceControl(element).setAttribute("aria-describedby", tooltip.id);
    const anchor = visibleBox(element);
    const box = tooltip.getBoundingClientRect();
    const margin = 12;
    tooltip.style.left = `${Math.max(margin, Math.min(anchor.left, innerWidth - box.width - margin))}px`;
    const below = anchor.bottom + 8;
    tooltip.style.top = `${Math.max(margin, Math.min(
      below + box.height <= innerHeight - margin ? below : anchor.top - box.height - 8,
      innerHeight - box.height - margin,
    ))}px`;
    if (tooltipSettings?.duration > 0) tooltipDuration = setTimeout(hideTooltip, tooltipSettings.duration);
  }
  element.addEventListener("mouseenter", () => {
    clearTimeout(tooltipDelay);
    if (tooltipSettings?.delay > 0 && !element.matches(".era-setup-trait, .era-setup-detail")) tooltipDelay = setTimeout(show, tooltipSettings.delay);
    else show();
  });
  element.addEventListener("focus", show);
  if (element.matches(".era-setup-detail, .checkbox-control")) element.addEventListener("focusin", show);
  function resetSetupHelp() {
    if (!element.matches(".era-setup-trait, .era-setup-detail")) return;
    const layout = element.closest(".era-setup-traits-layout");
    const help = layout?.querySelector(".era-setup-trait-help-text");
    if (!help || setupHelpOwners.get(help) !== element) return;
    if (element.matches(":hover") || element.contains(document.activeElement)) return;
    const active = [...layout.querySelectorAll(".era-setup-trait, .era-setup-detail")]
      .find((item) => item.matches(":hover") || item.contains(document.activeElement));
    if (active) {
      active.dispatchEvent(new Event("mouseenter"));
      return;
    }
    setupHelpOwners.delete(help);
    delete help.dataset.description;
    help.textContent = help.dataset.defaultDescription;
  }
  element.addEventListener("focusout", () => {
    queueMicrotask(resetSetupHelp);
    if (element.matches(".checkbox-control") && tooltipTarget === element) hideTooltip();
  });
  element.addEventListener("mouseleave", () => {
    clearTimeout(tooltipDelay);
    resetSetupHelp();
    if (tooltipTarget === element && !element.contains(document.activeElement)) hideTooltip();
  });
  element.addEventListener("blur", () => { if (tooltipTarget === element) hideTooltip(); });
}
document.addEventListener("keydown", (event) => { if (event.key === "Escape") hideTooltip(); });
let inventoryQuery = "";
function filterInventory(dialog) {
  const query = inventoryQuery.trim().toLowerCase();
  const items = dialog.querySelectorAll(".era-inventory-item");
  let visible = 0;
  for (const item of items) {
    const matches = item.querySelector(".era-inventory-name").textContent.toLowerCase().includes(query);
    item.closest(".line").hidden = !matches;
    if (matches) visible++;
  }
  const count = dialog.querySelector(".era-inventory-count");
  count.setAttribute("role", "status");
  count.textContent = query ? `${visible} of ${items.length} item types` : `${items.length} item type${items.length === 1 ? "" : "s"}`;
  const empty = dialog.querySelector(".era-inventory-empty");
  empty.closest(".line").hidden = visible !== 0;
  empty.textContent = items.length ? "No items match your filter." : "No items in this category.";
}
function syncInventory(dialog) {
  const host = dialog.querySelector(".era-inventory-filter");
  if (!host) return;
  let filter = host.querySelector("input");
  if (!filter) {
    filter = document.createElement("input");
    filter.type = "search";
    filter.className = "era-inventory-search";
    filter.placeholder = "Filter items...";
    filter.setAttribute("aria-label", "Filter inventory by name");
    filter.autocomplete = "off";
    host.append(filter);
  }
  filter.value = inventoryQuery;
  filterInventory(dialog);
}
document.addEventListener("input", (event) => {
  const filter = event.target;
  if (!(filter instanceof HTMLInputElement) || !filter.matches(".era-inventory-search")) return;
  const dialog = filter.closest(".screen.is-active .era-inventory");
  if (!dialog) return;
  inventoryQuery = filter.value;
  hideTooltip();
  filterInventory(dialog);
});
/**
 * Hotpatch extension: era-dialog boxes use the top layer while their screen is active, without changing line counts.
 * Escape or a click outside the panel presses its .era-dialog-close button.
 */
function syncPredefinedCharacters(dialog) {
  const host = dialog.querySelector(".era-predefined-filter");
  if (!host || host.querySelector("input")) return;
  const field = document.createElement("input");
  field.type = "search";
  field.className = "era-inventory-search";
  field.placeholder = "Search characters...";
  field.setAttribute("aria-label", "Search predefined characters");
  host.append(field);
  const filter = () => {
    const query = field.value.trim().toLowerCase();
    const items = [...dialog.querySelectorAll(".era-predefined-character")];
    let visible = 0;
    for (const item of items) {
      const matches = item.textContent.toLowerCase().includes(query);
      item.closest(".line").hidden = !matches;
      if (matches) visible++;
    }
    const count = dialog.querySelector(".era-predefined-count");
    count.setAttribute("role", "status");
    count.textContent = query ? `${visible} of ${items.length} characters` : `${items.length} characters`;
  };
  field.addEventListener("input", filter);
  filter();
}
function syncPlayerNames(dialog) {
  for (const [selector, label] of [[".era-setup-name-field", "Player name"], [".era-setup-nickname-field", "Player nickname"]]) {
    const host = dialog.querySelector(selector);
    if (!host || host.querySelector("input")) continue;
    const field = document.createElement("input");
    field.type = "text";
    field.className = "era-player-name-input";
    if (selector === ".era-setup-name-field") field.classList.add("era-player-primary-name");
    field.setAttribute("aria-label", label);
    field.value = host.textContent;
    if (selector === ".era-setup-nickname-field") {
      const name = dialog.querySelector(".era-setup-name-field input");
      field.placeholder = name.value;
      if (field.value === name.value) field.value = "";
      name.addEventListener("input", () => { field.placeholder = name.value || name.defaultValue; });
    }
    field.defaultValue = field.value;
    field.autocomplete = "off";
    const resize = () => {
      const length = Math.max(16, Array.from(field.value).length + 2);
      field.style.width = `calc(${length}ch + ${field.classList.contains("era-player-primary-name") ? length * .08 : 0}em + 4px)`;
    };
    field.addEventListener("input", resize);
    resize();
    host.replaceChildren(field);
    field.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      void submit("714");
    });
    field.addEventListener("blur", (event) => {
      if (event.relatedTarget?.closest("button.choice, .era-player-name-input, .era-setup-number-input")) return;
      if (field.value !== field.defaultValue) void submit("714");
    });
  }
}
function syncSetupNumbers(dialog) {
  for (const button of dialog.querySelectorAll("button.era-setup-number")) {
    const control = Number(button.dataset.value) - 9500;
    const min = control === 0 ? 500 : control === 1 ? 1000 : 0;
    const max = control === 0 ? 2000 : control === 1 ? 2500 : control < 200 ? 2 : control < 400 ? 30 : 100;
    const field = document.createElement("input");
    field.type = "text";
    field.inputMode = "numeric";
    field.pattern = "[0-9]+";
    field.required = true;
    field.className = "era-setup-number-input";
    field.dataset.control = String(control);
    field.setAttribute("aria-label", `${button.closest(".era-setup-setting").firstElementChild.textContent} value`);
    field.value = field.defaultValue = button.textContent;
    field.style.width = `${String(max).length}ch`;
    const validate = () => {
      const valid = /^[0-9]+$/.test(field.value) && Number(field.value) >= min && Number(field.value) <= max;
      field.setCustomValidity(valid ? "" : `Enter a whole number from ${min} to ${max}.`);
      const buttons = field.parentElement.querySelectorAll(".era-setup-step");
      for (const [index, stepButton] of [...buttons].entries()) {
        const disabled = !valid || (index === 0 ? Number(field.value) <= min : Number(field.value) >= max);
        stepButton.setAttribute("aria-disabled", String(disabled));
        stepButton.disabled = disabled || busy;
      }
    };
    field.addEventListener("input", validate);
    button.replaceWith(field);
    field.addEventListener("focus", () => field.select());
    field.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      void submit("714");
    });
    field.addEventListener("blur", (event) => {
      if (event.relatedTarget?.closest("button.choice, .era-player-name-input, .era-setup-number-input")) return;
      if (field.value !== field.defaultValue) void submit("714");
    });
  }
}
const proposalTimers = new WeakMap();
const proposalTyping = new WeakMap();
function typeProposalText(response, finish = false) {
  const pending = proposalTyping.get(response);
  if (pending !== undefined) cancelAnimationFrame(pending);
  const text = response.dataset.proposalText ?? response.textContent;
  response.dataset.proposalText = text;
  response.setAttribute("aria-label", text);
  const visual = document.createElement("span");
  visual.className = "era-proposal-typed";
  visual.setAttribute("aria-hidden", "true");
  const reserve = document.createElement("span");
  reserve.className = "era-proposal-text-reserve";
  reserve.setAttribute("aria-hidden", "true");
  reserve.textContent = text;
  response.replaceChildren(reserve, visual);
  const characters = [...text];
  const started = performance.now();
  const immediate = finish || matchMedia("(prefers-reduced-motion: reduce)").matches;
  function draw() {
    proposalTyping.delete(response);
    if (!response.isConnected) return;
    const count = immediate ? characters.length : Math.min(characters.length, Math.floor((performance.now() - started) / 14));
    visual.textContent = characters.slice(0, count).join("");
    if (count < characters.length) proposalTyping.set(response, requestAnimationFrame(draw));
  }
  draw();
}
function syncProposal(dialog, advance = false) {
  const declinedProposal = dialog.matches(".era-proposal-declined:not(.era-confession, .era-relationship-ending)");
  if (advance) {
    clearTimeout(proposalTimers.get(dialog));
    proposalTimers.delete(dialog);
  }
  let step = Math.min(5, Number(dialog.dataset.proposalStep ?? 0) + (advance ? 1 : 0));
  if (declinedProposal && step === 4) step = 5;
  dialog.dataset.proposalStep = String(step);
  const checks = dialog.querySelectorAll(".era-proposal-check");
  for (const [index, check] of [...checks].entries()) {
    const label = check.querySelector(":scope > span");
    if (!label || step < index * 2) continue;
    if (label.dataset.proposalText === undefined) typeProposalText(label);
    if (step > index * 2 && proposalTyping.has(label)) typeProposalText(label, true);
  }
  const response = dialog.querySelector(".era-proposal-response");
  if (declinedProposal && step === 5 && response && response.dataset.proposalText === undefined) typeProposalText(response, true);
  const reveals = [
    [2, checks[1]], [3, dialog.querySelector(".era-proposal-formula")],
    [4, response], [5, dialog.querySelector(".era-proposal-moment")],
    ...[...checks].flatMap((check, index) => [...check.querySelectorAll("strong, b")].map(element => [index * 2 + 1, element])),
  ];
  for (const [revealAt, element] of reveals) {
    if (!element) continue;
    const pending = step < revealAt;
    element.classList.toggle("era-proposal-pending", pending);
    element.setAttribute("aria-hidden", String(pending));
  }
  if (step === 4 && response && response.dataset.proposalText === undefined) {
    typeProposalText(response);
  }
  if (step === 5 && response && proposalTyping.has(response)) typeProposalText(response, true);
  const label = checks[Math.floor(step / 2)]?.querySelector(":scope > span");
  const labelDelay = [...(label?.dataset.proposalText ?? label?.textContent ?? "")].length * 14 + 450;
  if (step < 5 && !proposalTimers.has(dialog)) {
    proposalTimers.set(dialog, setTimeout(() => {
      proposalTimers.delete(dialog);
      if (dialog.isConnected && dialog.closest(".screen.is-active")) syncProposal(dialog, true);
    }, [labelDelay, 1250, labelDelay, 1650, Math.max(3500, [...(response?.dataset.proposalText ?? response?.textContent ?? "")].length * 14 + 800)][step]));
  }
}
function syncDialogs() {
  if (!terminal.querySelector(".screen.is-active .era-inventory")) inventoryQuery = "";
  for (const dialog of terminal.querySelectorAll(".era-dialog")) {
    if (!dialog.popover) dialog.popover = "manual";
    const open = !!dialog.closest(".screen.is-active")
      && !(dialog.matches(".era-sky-dialog") && dialog.dataset.closed && input?.kind !== "wait");
    if (open && dialog.classList.contains("era-inventory")) syncInventory(dialog);
    if (open) {
      if (dialog.matches(".era-wedding, .era-relationship-ending")) dialog.dataset.proposalStep = "5";
      if (dialog.classList.contains("era-proposal")) syncProposal(dialog);
      syncPredefinedCharacters(dialog);
      syncPlayerNames(dialog);
      syncSetupNumbers(dialog);
    }
    if (open === dialog.matches(":popover-open")) continue;
    if (open) dialog.showPopover();
    else dialog.hidePopover();
  }
}
function dialogScrollKey(dialog) {
  return JSON.stringify([dialog.className, dialog.querySelector(".era-inventory-title")?.textContent,
    [...dialog.querySelectorAll(".era-current[data-value]")].map(tab => tab.dataset.value)]);
}
function dialogScrollContainers(dialog) {
  return [dialog, ...dialog.querySelectorAll("*")].filter(element =>
    element.closest(".era-dialog") === dialog && /^(auto|scroll)$/.test(getComputedStyle(element).overflowY));
}
function captureDialogScroll(root) {
  return [...root.querySelectorAll(".screen.is-active .era-dialog:popover-open")].map(dialog => ({
    key: dialogScrollKey(dialog),
    containers: dialogScrollContainers(dialog).map(element => ({
      classes: element.className, top: element.scrollTop,
      following: element.scrollHeight - element.clientHeight - element.scrollTop < 2,
    })),
  }));
}
function restoreDialogScroll(root, state, toBottom = false) {
  for (const dialog of root.querySelectorAll(".screen.is-active .era-dialog:popover-open")) {
    const previous = state.find(entry => entry.key === dialogScrollKey(dialog));
    const remaining = [...(previous?.containers ?? [])];
    for (const element of dialogScrollContainers(dialog)) {
      const index = remaining.findIndex(entry => entry.classes === element.className);
      const saved = index < 0 ? null : remaining.splice(index, 1)[0];
      element.scrollTop = !saved ? 0 : toBottom || saved.following ? element.scrollHeight : saved.top;
    }
  }
}
function dialogClose(dialog) {
  return dialog.querySelector(".era-dialog-close:enabled");
}
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  const dialog = outputRoot.querySelector(".screen.is-active .era-dialog:popover-open");
  const close = dialog && dialogClose(dialog);
  if (!close) return;
  event.preventDefault();
  close.click();
});
// Backdrop clicks target the root element rather than the popover.
document.addEventListener("click", (event) => {
  if (!event.detail || event.target !== document.documentElement || settling()) return;
  const dialog = outputRoot.querySelector(".screen.is-active .era-dialog:popover-open");
  if (dialog) dialogClose(dialog)?.click();
});
document.addEventListener("scroll", hideTooltip, true);
window.addEventListener("resize", hideTooltip);
function line() {
  if (!currentLine) {
    currentLine = document.createElement("div");
    currentLine.className = "line";
    container().append(currentLine);
  }
  return currentLine;
}
/**
 * Hotpatch extension (not Emuera HTML): an HTML_PRINT of only <era-open class='era-…'> opens a box that takes the
 * following lines until a matching <era-close>, so a patched screen can be laid out in panels. Boxes nest inside the
 * screen in output order, so CLEARLINE still removes the last lines printed. Each marker is a hidden line because
 * the runtime counts every HTML_PRINT as one.
 */
const boxMarker = /^\s*<era-(open|close)((?:\s+[\w-]+\s*=\s*(?:'[^']*'|"[^"]*"))*)\s*\/?>\s*$/i;
function parseBoxMarker(text) {
  const match = boxMarker.exec(text);
  if (!match) return null;
  const closing = match[1].toLowerCase() === "close";
  const node = new DOMParser().parseFromString(text, "text/html").body.firstElementChild;
  const attributes = [...node.attributes].map(({ name, value }) => [name, value]);
  for (const [name] of attributes) {
    if (closing || (name !== "class" && name !== "role" && !/^aria-[a-z-]+$/.test(name)))
      throw new Error(`Unsupported layout marker attribute: ${name}`);
  }
  return { closing, classes: node.getAttribute("class") ?? "", attributes: attributes.filter(([name]) => name !== "class") };
}
// A line ending in a run of one rule character (DRAWLINE, or a "□ Title □-----" heading padded to the width) is
// clipped rather than wrapped when it is wider than its box, e.g. after the window was made narrower.
const ruleTail = /([-─━═=＝～~_])\1{9,}$/u;
/** The innermost box still open in the current screen, or the screen. */
function container() {
  let parent = screen();
  for (let last = parent.lastElementChild; last?.classList.contains("era-box") && !last.dataset.closed; last = parent.lastElementChild)
    parent = last;
  return parent;
}
function boxLine(parent, closing, shared) {
  const marker = document.createElement("div");
  marker.className = closing ? "line era-marker era-close-line" : "line era-marker";
  // HTML_PRINT ends an unfinished line, so a marker after PRINT text shares that text's logical line.
  if (shared) marker.dataset.logicalLines = "0";
  parent.append(marker);
}
function openBox(classes, shared, attributes = []) {
  currentLine = null;
  const names = classes.split(/\s+/).filter((name) => /^era-[a-z0-9-]+$/.test(name));
  layoutDiagnostics.record(`open ${names.join(" ")}`);
  // A layout starts afresh: one left open by a restarted function (RESTART) must not swallow it.
  if (names.includes("era-layout"))
    for (let box = container(); box.classList.contains("era-box"); box = box.parentElement) box.dataset.closed = "forced";
  const box = document.createElement("div");
  box.classList.add("era-box", ...names);
  for (const [name, value] of attributes) box.setAttribute(name, value);
  container().append(box);
  boxLine(box, false, shared);
}
function closeBox(shared) {
  currentLine = null;
  const box = container();
  layoutDiagnostics.record(`close ${box.className}`);
  if (!box.classList.contains("era-box"))
    layoutDiagnostics.issue("unmatched-close", "Closing marker has no open layout box");
  boxLine(box, true, shared);
  if (box.classList.contains("era-box")) box.dataset.closed = "closed";
}
/** Removes a line and any boxes it leaves empty; removing a box's closing marker reopens it. */
function removeLine(element) {
  const parent = element.parentElement;
  if (element.classList.contains("era-close-line")) delete parent.dataset.closed;
  element.remove();
  for (let box = parent; box?.classList.contains("era-box") && !box.querySelector(".line"); ) {
    const up = box.parentElement;
    box.remove();
    box = up;
  }
}
const colorContext = document.createElement("canvas").getContext("2d");
function markTextColor(element, color) {
  element.classList.add("has-text-color");
  colorContext.fillStyle = "#000000";
  colorContext.fillStyle = color;
  const hex = /^#([0-9a-f]{6})$/i.exec(colorContext.fillStyle);
  const channels = hex ? hex[1].match(/../g).map((channel) => Number.parseInt(channel, 16)) : [0, 0, 0];
  const chromatic = Math.max(...channels) - Math.min(...channels) > 24;
  element.classList.toggle("text-color-chromatic", chromatic);
  element.classList.toggle("text-color-neutral", !chromatic);
}
function applyStyle(element, style) {
  element.classList.add("output-text");
  element.classList.toggle("font-bold", !!(style.fontStyle & 1));
  element.classList.toggle("font-italic", !!(style.fontStyle & 2));
  element.classList.toggle("font-strikeout", !!(style.fontStyle & 4));
  element.classList.toggle("font-underline", !!(style.fontStyle & 8));
  markTextColor(element, style.color);
  if (style.color.toLowerCase() !== settings.foreground) element.style.setProperty("--output-color", style.color);
  else element.style.removeProperty("--output-color");
  if (style.background.toLowerCase() !== settings.background) element.style.setProperty("--output-background", style.background);
  else element.style.removeProperty("--output-background");
  applyFont(element, style.font);
}
function applyFont(element, font) {
  // Requested fonts fall back to the bundled terminal font when unavailable.
  if (font && !/["\\;{}<>]/.test(font)) element.style.fontFamily = `"${font}", var(--terminal-font)`;
  else element.style.removeProperty("font-family");
}
function applyAlignment(element, alignment) {
  for (const value of ["left", "center", "right"]) element.classList.toggle(`align-${value}`, alignment === value);
}
function applyLineStyle(element, style) {
  applyAlignment(element, style.alignment);
  if (style.background.toLowerCase() !== settings.background) element.style.setProperty("--line-background", style.background);
  else element.style.removeProperty("--line-background");
}
/**
 * When clicking through dialogue reaches a real input, the next click or bare Enter may already be on its way, and
 * would land on whichever choice is now under the pointer (or submit a default value). Those are ignored for a moment.
 * 400ms covers a typical click-through rhythm (clicks ~150-300ms apart) plus the ~250ms it takes to notice the
 * screen has changed, without delaying a deliberate choice, which takes longer to read and aim at.
 */
const SETTLE_MS = 400;
let settleUntil = 0;
let settleTimer = null;
function settle() {
  settleUntil = performance.now() + SETTLE_MS;
  terminal.classList.add("is-settling");
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => terminal.classList.remove("is-settling"), SETTLE_MS);
}
function settling() { return performance.now() < settleUntil; }
function choice(label, value, title = "", checked = null) {
  const activate = (event) => {
    if (event.detail > 0 && settling()) return;
    if (!button.closest(".screen.is-active, .island-root")) return;
    const occupantLabel = button.closest(".era-portrait")?.closest(".era-occupant")
      .querySelector("button.era-occupant-label");
    if (occupantLabel?.getAttribute("aria-pressed") === "true"
      && button.dataset.value === occupantLabel.dataset.value) return;
    if (input?.kind === "mousekey") {
      const numeric = /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value));
      void submitMouseKey([1, MOUSE_BUTTONS[0], ...clientPoint(event), -1, numeric ? Number(value) : 0], numeric ? undefined : value, button);
    } else void submit(input?.kind === "wait" && button.matches(".era-sky-dialog .era-wait-continue") ? "" : value, button);
  };
  const button = checked === null ? document.createElement("button") : createCheckbox(checked, activate);
  if (checked === null) button.type = "button";
  button.classList.add("choice");
  syncGameControllerHints(button);
  button.dataset.value = value;
  (button.querySelector(".checkbox-label") ?? button).textContent = label;
  if (title) describe(button, title);
  decorateLabel(button);
  if (checked === null) button.addEventListener("click", activate);
  return button;
}
function decorateLabel(element) {
  decorateCommandNumbers(element);
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) {
    if (!walker.currentNode.parentElement.closest(".interactive-label, [aria-hidden='true']")) nodes.push(walker.currentNode);
  }
  let inBrackets = false;
  for (const node of nodes) {
    const fragment = document.createDocumentFragment();
    for (const part of node.textContent.split(/([\[\]])/)) {
      if (part === "[") inBrackets = true;
      if (part === "]") inBrackets = false;
      const match = /^(\s*)(.*?)(\s*)$/s.exec(part);
      if (!match || !match[2] || part === "[" || part === "]" || !inBrackets && !element.classList.contains("has-tooltip")) {
        fragment.append(document.createTextNode(part));
        continue;
      }
      const label = document.createElement("span");
      label.className = "interactive-label";
      label.textContent = match[2];
      fragment.append(document.createTextNode(match[1]), label, document.createTextNode(match[3]));
    }
    node.replaceWith(fragment);
  }
}
function appendText(parent, value) {
  // Conventional numeric menu markers are input choices, not executable markup.
  const pattern = /\[[ \t]*(-?\d+)[ \t]*\]/g;
  const matches = [...value.matchAll(pattern)];
  let start = 0;
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    appendCells(parent, value.slice(start, match.index));
    const end = matches[i + 1]?.index ?? value.length;
    const label = value.slice(match.index, end).trimEnd();
    parent.append(choice(label, match[1]));
    start = match.index + label.length;
  }
  appendCells(parent, value.slice(start));
}
/**
 * Block elements (▀▄█…) and the corner triangles ◢◣◤◥ aren't in Shift-JIS, so Emuera counts them as one column and
 * MS Gothic draws them half-width. Our fonts draw them wider, which would push bars (and sliders) out of their columns.
 * Double-line box drawing also falls back to wider glyphs despite counting as one column.
 * Blocks and double lines are clipped to a column; triangles are squeezed so they keep their shape.
 */
function appendCells(parent, value) {
  let start = 0;
  for (const match of value.matchAll(/[\u2550-\u256C]+|[\u2580-\u259F]+|[\u25E2-\u25E5]+/g)) {
    parent.append(document.createTextNode(value.slice(start, match.index)));
    const cells = document.createElement("span");
    cells.style.width = `${match[0].length}ch`;
    if (match[0] >= "\u25E2") {
      // Spaces carry the line's strikeout at its usual height while the glyphs are scaled over them.
      cells.className = "half-cells squeezed";
      cells.textContent = " ".repeat(match[0].length);
      const glyphs = document.createElement("span");
      glyphs.textContent = match[0];
      cells.append(glyphs);
    } else {
      cells.className = "half-cells";
      cells.textContent = match[0];
    }
    parent.append(cells);
    start = match.index + match[0].length;
  }
  parent.append(document.createTextNode(value.slice(start)));
}
/** CSS pixels per Emuera pixel: the game lays images out against its configured line height, so map that onto ours. */
function imageScale() {
  const style = getComputedStyle(terminal);
  const lineHeight = Number.parseFloat(style.lineHeight);
  return (Number.isFinite(lineHeight) ? lineHeight : Number.parseFloat(style.fontSize) * 1.25) / metrics.lineHeight;
}
let mousePosition = null;
for (const name of ["pointermove", "pointerdown", "pointerup", "wheel"]) {
  document.addEventListener(name, (event) => {
    mousePosition = { clientX: event.clientX, clientY: event.clientY };
  }, { capture: true, passive: true });
}
/** Use the same game-pixel coordinates as CBG placement and mouse hit testing. */
function clientState() {
  const scale = imageScale();
  const [mouseX, mouseY] = mousePosition ? clientPoint(mousePosition) : [0, 0];
  return {
    width: Math.max(0, Math.floor(terminal.clientWidth / scale)),
    height: Math.max(0, Math.floor(terminal.clientHeight / scale)),
    active: !document.hidden && document.hasFocus(),
    mouseX, mouseY,
  };
}
/** CSS pixels per Emuera pixel across the line: a column is half the configured font size wide in Emuera. */
function columnScale() {
  const width = Number.parseFloat(getComputedStyle(terminal).getPropertyValue("--logical-width"));
  const columns = Math.max(20, Math.min(1000, metrics.columns));
  return Number.isFinite(width) && width > 0 ? width / (columns * metrics.fontSize / 2) : imageScale();
}
function sizeAttribute(value, fallback, scale) {
  if (value === null) return fallback;
  // Emuera unitless image dimensions are percentages of the configured font size, not pixels.
  const match = /^(-?\d+(?:\.\d+)?)(px)?$/.exec(value.trim());
  if (!match) throw new Error(`Unsupported image dimension: ${value}`);
  const size = (match[2] ? Number(match[1]) : Number(match[1]) * metrics.fontSize / 100) * scale;
  return Math.max(-4096, Math.min(4096, size));
}
async function loadImage(img, url) {
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error("The source image could not be loaded."));
    img.src = url;
  });
  // Browsers may defer decode() indefinitely while the document is hidden.
  // Loaded images are sufficient there: no partially decoded frame is visible.
  if (document.hidden) return;
  let onVisibilityChange;
  const hidden = new Promise((resolve) => {
    onVisibilityChange = () => { if (document.hidden) resolve(); };
    document.addEventListener("visibilitychange", onVisibilityChange);
  });
  try { await Promise.race([img.decode(), hidden]); }
  finally { document.removeEventListener("visibilitychange", onVisibilityChange); }
}
const sourceImages = new LruCache(64 * 1024 * 1024, 256);
function sourceImage(url) {
  return cached(sourceImages, url, async () => {
    const img = new Image();
    await loadImage(img, url);
    return img;
  }, (img) => img.naturalWidth * img.naturalHeight * 4);
}
const paintedPictures = new LruCache(32 * 1024 * 1024, 128);
/** Paints a runtime graphics display list (GCREATE/GDRAWSPRITE/GDRAWG...) onto a canvas. */
function paintPicture(picture) {
  const cacheKey = JSON.stringify(picture);
  return cached(paintedPictures, cacheKey, () => paintOps(picture), (canvas) => canvas.width * canvas.height * 4);
}
function newCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.abs(width));
  canvas.height = Math.max(1, Math.abs(height));
  return canvas;
}
/** GDI+ ColorMatrix on unpremultiplied RGBA: out[j] = sum(in[i] * m[i][j]) + m[4][j]. */
function applyColorMatrix(canvas, m) {
  const context = canvas.getContext("2d");
  const data = context.getImageData(0, 0, canvas.width, canvas.height);
  const p = data.data;
  for (let i = 0; i < p.length; i += 4) {
    const r = p[i] / 255, g = p[i + 1] / 255, b = p[i + 2] / 255, a = p[i + 3] / 255;
    for (let j = 0; j < 4; j++)
      p[i + j] = Math.round(255 * Math.min(1, Math.max(0, r * m[0][j] + g * m[1][j] + b * m[2][j] + a * m[3][j] + m[4][j])));
  }
  context.putImageData(data, 0, 0);
}
/** Draws src rect of image into dest rect; negative sizes mirror like GDI+. */
function drawRect(context, image, [sx, sy, sw, sh], [dx, dy, dw, dh], matrix) {
  if (!sw || !sh || !dw || !dh) return;
  let flipX = false, flipY = false;
  if (sw < 0) { sx += sw; sw = -sw; flipX = !flipX; }
  if (sh < 0) { sy += sh; sh = -sh; flipY = !flipY; }
  if (dw < 0) { dx += dw; dw = -dw; flipX = !flipX; }
  if (dh < 0) { dy += dh; dh = -dh; flipY = !flipY; }
  let target = context, ox = dx, oy = dy;
  let layer;
  if (matrix) {
    layer = newCanvas(dw, dh);
    target = layer.getContext("2d");
    ox = 0; oy = 0;
  }
  target.save();
  target.translate(ox + (flipX ? dw : 0), oy + (flipY ? dh : 0));
  target.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  target.drawImage(image, sx, sy, sw, sh, 0, 0, dw, dh);
  target.restore();
  if (layer) {
    applyColorMatrix(layer, matrix);
    context.drawImage(layer, dx, dy);
  }
}
async function paintOps(picture) {
  const canvas = newCanvas(picture.width, picture.height);
  const context = canvas.getContext("2d");
  const images = await Promise.all(picture.ops.map((op) =>
    op.op === "image" ? sourceImage(op.url)
      : op.op === "graphics" ? paintPicture(op.source)
      : op.op === "mask" ? Promise.all([paintPicture(op.source), paintPicture(op.mask)])
      : null));
  picture.ops.forEach((op, i) => {
    if (op.op === "rotate") {
      // GDI+ MatrixOrder.Append: rotate the existing transform in world coordinates.
      const previous = context.getTransform();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.translate(op.x, op.y);
      context.rotate(op.angle * Math.PI / 180);
      context.translate(-op.x, -op.y);
      context.transform(previous.a, previous.b, previous.c, previous.d, previous.e, previous.f);
    } else if (op.op === "pixels") {
      const data = context.getImageData(0, 0, picture.width, picture.height);
      for (const [index, color] of Object.entries(op.colors)) {
        data.data.set([color >>> 16 & 255, color >>> 8 & 255, color & 255, color >>> 24], Number(index) * 4);
      }
      context.putImageData(data, 0, 0);
    } else if (op.op === "fill") {
      if (op.absolute) { context.save(); context.setTransform(1, 0, 0, 1, 0, 0); }
      const [x, y, width, height] = op.rect;
      if (op.replace) context.clearRect(x, y, width, height);
      context.fillStyle = op.color;
      context.fillRect(x, y, width, height);
      if (op.absolute) context.restore();
    } else if (op.op === "line") {
      if (op.dashStyle === 5) return;
      context.strokeStyle = op.color;
      context.lineWidth = op.width;
      context.setLineDash(([[], [3, 1], [1, 1], [3, 1, 1, 1], [3, 1, 1, 1, 1, 1]][op.dashStyle ?? 0] ?? []).map((n) => n * op.width));
      context.lineCap = op.dashCap === 2 ? "round" : "butt";
      context.beginPath();
      context.moveTo(...op.from);
      context.lineTo(...op.to);
      context.stroke();
    } else if (op.op === "text") {
      const { name, size, style } = op.font;
      context.font = `${style & 2 ? "italic " : ""}${style & 1 ? "bold " : ""}${size}px ${JSON.stringify(name)}, monospace`;
      context.textBaseline = "top";
      context.fillStyle = op.color;
      op.text.split(/\r?\n/).forEach((line, index) => {
        const y = op.y + index * size;
        context.fillText(line, op.x, y);
        const width = context.measureText(line).width;
        if (style & 4) context.fillRect(op.x, y + size / 2, width, Math.max(1, size / 16));
        if (style & 8) context.fillRect(op.x, y + size - 1, width, Math.max(1, size / 16));
      });
    } else if (op.op === "mask") {
      // Emuera GDrawGWithMask: blend source over destination by the mask's blue channel.
      const [source, mask] = images[i];
      const { width, height } = source;
      const destination = context.getImageData(op.x, op.y, width, height);
      const s = source.getContext("2d").getImageData(0, 0, width, height).data;
      const m = mask.getContext("2d").getImageData(0, 0, width, height).data;
      const d = destination.data;
      for (let p = 0; p < d.length; p += 4) {
        const weight = m[p + 2];
        if (weight === 0) continue;
        for (let c = 0; c < 4; c++) d[p + c] = weight === 255 ? s[p + c] : (s[p + c] * (weight + 1) + d[p + c] * (255 - weight)) >> 8;
      }
      context.putImageData(destination, op.x, op.y);
    } else drawRect(context, images[i], op.src, op.dest, op.matrix);
  });
  return canvas;
}
/**
 * Animation sprites: like Emuera's SpriteAnime, each sprite name has one clock that starts the
 * first time it is shown and loops over the summed frame delays; every copy on screen shows
 * the frame for the current time. One requestAnimationFrame loop drives all of them.
 */
const animationClocks = new Map();
const animations = new Set();
let animationLoop = 0;
let animationInterval;
let lastAnimationRefresh = -Infinity;
/** Emuera GetCurrentFrame: the first frame whose cumulative delay reaches the elapsed time. */
function animationFrameIndex(delays, total, start, now) {
  let elapsed = Math.floor(now - start) % total;
  for (let i = 0; i < delays.length; i++) {
    elapsed -= delays[i];
    if (elapsed <= 0) return i;
  }
  return delays.length - 1;
}
function tickAnimations(now) {
  const refresh = animationInterval === undefined || animationInterval > 0 && !busy && input && !input.timeout
    && now - lastAnimationRefresh >= animationInterval;
  if (refresh) lastAnimationRefresh = now;
  for (const animation of animations) {
    const { holder, layers, delays, total, start, token } = animation;
    if (token !== generation || (animation.shown && !holder.isConnected)) { animations.delete(animation); continue; }
    animation.shown ||= holder.isConnected;
    if (!refresh) continue;
    const index = animationFrameIndex(delays, total, start, now);
    if (index === animation.index) continue;
    layers[animation.index].hidden = true;
    layers[index].hidden = false;
    animation.index = index;
  }
  animationLoop = animations.size ? requestAnimationFrame(tickAnimations) : 0;
}
function animate(name, holder, layers, delays, token) {
  const total = delays.reduce((sum, delay) => sum + delay, 0);
  if (layers.length < 2 || total <= 0) return;
  let start = animationClocks.get(name);
  if (start === undefined) animationClocks.set(name, start = performance.now());
  const index = animationFrameIndex(delays, total, start, performance.now());
  layers.forEach((layer, i) => { layer.hidden = i !== index; });
  animations.add({ holder, layers, delays, total, start, token, index, shown: false });
  animationLoop ||= requestAnimationFrame(tickAnimations);
}
const backgroundLayers = { back: document.querySelector("#cbg-back"), front: document.querySelector("#cbg-front") };
const islandRoot = document.querySelector("#html-islands");
let backgroundVersion = 0;
let backgroundMap = null;
let backgroundMapVersion = 0;
let backgroundButtons = [];
let selectedBackground = -1;
async function showBackgroundMap(picture) {
  const version = ++backgroundMapVersion;
  backgroundMap = null;
  try {
    const canvas = picture ? await paintPicture(picture) : null;
    if (version === backgroundMapVersion) backgroundMap = canvas;
  } catch (error) { message(`Could not draw the background hit map: ${error.message}`, true); }
}
function backgroundHit(event) {
  if (!backgroundMap) return -1;
  const [x, y] = clientPoint(event);
  const top = backgroundMap.height + y;
  if (x < 0 || top < 0 || x >= backgroundMap.width || top >= backgroundMap.height) return -1;
  const [r, g, b, a] = backgroundMap.getContext("2d").getImageData(x, top, 1, 1).data;
  return a === 255 ? (r << 16) | (g << 8) | b : -1;
}
function selectBackground(value) {
  if (value === selectedBackground) return;
  selectedBackground = value;
  hideTooltip();
  for (const { canvas, hover, buttonValue } of backgroundButtons) {
    const selected = value >= 0 && value === buttonValue;
    if (hover) { canvas.hidden = selected; hover.hidden = !selected; }
    if (selected) canvas.dispatchEvent(new Event("mouseenter"));
  }
}
/** Puts the CBG layers over the terminal's visible box (Emuera's client area, without the scrollbar). */
function placeBackground() {
  for (const layer of [...Object.values(backgroundLayers), islandRoot]) {
    Object.assign(layer.style, {
      left: `${terminal.offsetLeft + terminal.clientLeft}px`, top: `${terminal.offsetTop + terminal.clientTop}px`,
      width: `${terminal.clientWidth}px`, height: `${terminal.clientHeight}px`,
    });
  }
  const client = terminal.getBoundingClientRect();
  const style = document.documentElement.style;
  style.setProperty("--client-left", `${client.left + terminal.clientLeft}px`);
  style.setProperty("--client-top", `${client.top + terminal.clientTop}px`);
  style.setProperty("--client-height", `${terminal.clientHeight}px`);
  const scale = imageScale();
  for (const canvas of document.querySelectorAll(".cbg-layer canvas")) {
    const { x, y, width, height } = canvas.dataset;
    Object.assign(canvas.style, { left: `${x * scale}px`, bottom: `${-y * scale}px`, width: `${width * scale}px`, height: `${height * scale}px` });
  }
}
/** Shows the CBG layers (back to front; z > 0 behind the text, z < 0 in front), replacing the previous ones. */
async function showBackground(layers) {
  const version = ++backgroundVersion;
  let canvases;
  try {
    canvases = await Promise.all(layers.map(async (layer) => {
      const canvas = await pictureCopy(layer.picture);
      Object.assign(canvas.dataset, { x: layer.x, y: layer.y, width: layer.picture.width, height: layer.picture.height });
      const hover = layer.hover ? await pictureCopy(layer.hover) : null;
      if (hover) {
        Object.assign(hover.dataset, { x: layer.x, y: layer.y, width: layer.hover.width, height: layer.hover.height });
        hover.hidden = true;
      }
      if (layer.tooltip) describe(canvas, layer.tooltip);
      return { canvas, hover, buttonValue: layer.buttonValue, front: layer.z < 0 };
    }));
  } catch (error) {
    message(`Could not draw a background picture: ${error.message}`, true);
    return;
  }
  if (version !== backgroundVersion) return;
  backgroundButtons = canvases;
  selectedBackground = -1;
  backgroundLayers.back.replaceChildren(...canvases.filter((entry) => !entry.front).flatMap((entry) => entry.hover ? [entry.canvas, entry.hover] : [entry.canvas]));
  backgroundLayers.front.replaceChildren(...canvases.filter((entry) => entry.front).flatMap((entry) => entry.hover ? [entry.canvas, entry.hover] : [entry.canvas]));
  terminal.classList.toggle("has-cbg-back", backgroundLayers.back.childElementCount > 0);
  placeBackground();
}
/** A private copy of a painted picture: the painted canvas is cached and shared. */
async function pictureCopy(picture) {
  const painted = await paintPicture(picture);
  const copy = newCanvas(painted.width, painted.height);
  copy.getContext("2d").drawImage(painted, 0, 0);
  return copy;
}
/**
 * Emuera draws an image from the top of its line (offset by ypos) without changing the line's height; scripts print
 * blank lines to make room. So the holder only takes the image's width and the picture overflows downwards.
 */
async function image(source, token, suppliedSprite, scale = imageScale(), suppliedHover, responsive = false, maxHeight = Infinity) {
  const holder = document.createElement("span");
  holder.className = "sprite";
  const name = source.getAttribute("src");
  if (!name) throw new Error("Image has no src");
  holder.dataset.src = name;
  const hover = source.getAttribute("srcb");
  // Builds one clipped picture; src and srcb (the mouse-over picture) share the img's size and ypos.
  const clipFor = async (name, supplied) => {
    const cacheKey = `${runGame}\n${name}`;
    const sprite = supplied ?? await cached(sprites, cacheKey,
      () => api(`/api/sprite?name=${encodeURIComponent(name)}${runGame ? `&game=${encodeURIComponent(runGame)}` : ""}`),
      (value) => JSON.stringify(value).length * 2);
    if (token !== generation) return undefined;
    // img is the whole source (sheet or painted canvas); sprite.x/y/width/height crop it.
    let img, naturalWidth, naturalHeight, layers = [];
    if (sprite.frames?.length) {
      // An animation: every frame is a picture of the sprite's size, stacked and shown in turn.
      layers = await Promise.all(sprite.frames.map((frame) => pictureCopy(frame.picture)));
      [img] = layers;
      [naturalWidth, naturalHeight] = [img.width, img.height];
    } else if (sprite.picture) {
      // A runtime-made sprite (SPRITECREATE), or an animation that has no frames yet.
      img = await pictureCopy(sprite.picture);
      [naturalWidth, naturalHeight] = [img.width, img.height];
    } else {
      const source = await sourceImage(sprite.url);
      img = source.cloneNode();
      img.alt = name;
      [naturalWidth, naturalHeight] = [source.naturalWidth, source.naturalHeight];
    }
    if (token !== generation) return undefined;
    const width = sprite.width || naturalWidth;
    const height = sprite.height || naturalHeight;
    const signedHeight = sizeAttribute(source.getAttribute("height") || null, metrics.fontSize * scale, scale) || metrics.fontSize * scale;
    const signedWidth = sizeAttribute(source.getAttribute("width") || null, 0, scale) || width / height * Math.abs(signedHeight);
    // Negative sizes flip the picture in place.
    const shrink = Math.min(1, maxHeight / Math.abs(signedHeight));
    const targetHeight = Math.abs(signedHeight) * shrink, targetWidth = Math.abs(signedWidth) * shrink;
    const clip = document.createElement("span");
    clip.className = "sprite-clip";
    Object.assign(clip.style, { top: `${sizeAttribute(source.getAttribute("ypos"), 0, scale) * shrink}px`, width: `${targetWidth}px`, height: `${targetHeight}px` });
    if (signedWidth < 0 || signedHeight < 0) clip.style.transform = `scale(${Math.sign(signedWidth)}, ${Math.sign(signedHeight)})`;
    for (const layer of layers.length ? layers : [img]) {
      layer.style.width = `${naturalWidth * targetWidth / width}px`;
      layer.style.height = `${naturalHeight * targetHeight / height}px`;
      layer.style.left = `${-sprite.x * targetWidth / width}px`;
      layer.style.top = `${-sprite.y * targetHeight / height}px`;
      clip.append(layer);
    }
    if (responsive) {
      Object.assign(clip.style, { display: "block", position: "relative", top: "0", width: "100%", height: "100%" });
      Object.assign(img.style, {
        width: `${naturalWidth / width * 100}%`, height: `${naturalHeight / height * 100}%`,
        left: `${-sprite.x / width * 100}%`, top: `${-sprite.y / height * 100}%`,
      });
    }
    return { clip, layers, targetWidth, delays: sprite.frames?.map((frame) => frame.delay) ?? [] };
  };
  const draw = async () => {
    try {
      const [main, over] = await Promise.all([clipFor(name, suppliedSprite), hover ? clipFor(hover, suppliedHover) : undefined]);
      if (!main || token !== generation) return;
      holder.style.width = responsive ? "100%" : `${main.targetWidth}px`;
      if (responsive) holder.style.height = "100%";
      holder.append(main.clip);
      animate(name, holder, main.layers, main.delays, token);
      if (over) {
        // Shown instead of src while the pointer is over the enclosing button (CSS), as Emuera does.
        over.clip.classList.add("sprite-hover");
        main.clip.classList.add("sprite-normal");
        holder.append(over.clip);
        animate(hover, holder, over.layers, over.delays, token);
      }
    } catch (error) {
      if (token !== generation) return;
      holder.className = "missing";
      holder.textContent = `[Image ${name}: ${error.message}]`;
    }
  };
  pendingImages.push(draw());
  return holder;
}
/**
 * Hotpatch extension: area pictures. The main screen's sky (hotpatch/MAIN_SCREEN.ERB, HOTPATCH_SKY) names its area,
 * season and hour in its classes. When web/areas/<area>-<name>/<season>-<day|night>-*.png exist (src/area-art.ts),
 * they replace the area's SVG landmark: left and right ends over the middle one repeated along the header, one art
 * pixel per CSS pixel, the header growing to their height. Dawn and night use the night pictures, or the day ones
 * dimmed when there are none. Bad-weather days partially blend in a complete matching night set.
 */
let areaManifest;
async function prepareAreaArt() {
  const skies = [...outputRoot.querySelectorAll(".era-sky[class*='era-area-']:not([data-area-art])")];
  if (!skies.length) return;
  areaManifest ??= api("/api/areas").catch((error) => { console.warn("Area pictures unavailable:", error); return {}; });
  const manifest = await areaManifest;
  prepareSkyArt(outputRoot, manifest, sourceImage, pendingImages);
}
/**
 * Hotpatch extension: map pictures. The map renderers (hotpatch/MOVE_MAP.ERB) wrap a text map in
 * <era-open class='era-map-art era-map-key-<key>'>. When web/maps/<key>.<ext> exists, the text map is swapped for the
 * picture and its room buttons are laid over it, each where its number sits in the text map (the picture is taken to
 * cover the text map's area), unless web/maps/<key>.json places it: { "width": px, "rooms": { "<number>": [[x%, y%], …] } }.
 * Listing a number there replaces all its automatic positions; [] hides it.
 */
const MAP_TEXT_KEY = "era-typescript.mapText";
let mapManifest = {};
/** Marks new, complete map boxes; the ones with a picture stay hidden while it loads, to be laid out once shown. */
async function prepareMapPictures() {
  const boxes = [...outputRoot.querySelectorAll(".era-map-art:not([data-map])")].filter((box) => box.dataset.closed);
  if (!boxes.length) return;
  // Fetched afresh for each new map so pictures dropped into web/maps show up without reloading.
  try { mapManifest = await api("/api/maps"); } catch (error) { console.warn("Map pictures unavailable:", error); }
  for (const box of boxes) {
    const name = [...box.classList].find((name) => name.startsWith("era-map-key-"))?.slice("era-map-key-".length) ?? "";
    box.dataset.map = name;
    const entry = mapManifest[name];
    if (!entry?.image) continue;
    box.classList.add("era-map-pending");
    box.mapPicture = { entry };
    pendingImages.push(sourceImage(entry.image).then((source) => {
      const img = source.cloneNode();
      img.alt = `Map (${name})`;
      box.mapPicture.img = img;
    }).catch((error) => { box.mapPicture.error = `${entry.image}: ${error.message}`; }));
  }
}
/** Lays the room buttons over each pending map's picture, measuring where they sit in the (hidden) text map. */
function layoutMapPictures() {
  for (const box of terminal.querySelectorAll(".era-map-art.era-map-pending")) {
    box.classList.remove("era-map-pending");
    const { img, entry, error } = box.mapPicture;
    const rows = [...box.children].filter((child) => child.matches(".line:not(.era-marker)"));
    if (error) {
      const note = document.createElement("div");
      note.className = "missing";
      note.textContent = `[Map picture ${error}]`;
      box.append(note);
      continue;
    }
    if (!rows.length) continue;
    const area = box.getBoundingClientRect();
    const top = rows[0].getBoundingClientRect().top, height = rows.at(-1).getBoundingClientRect().bottom - top;
    const picture = document.createElement("div");
    picture.className = "era-map-picture";
    const layout = entry.layout && typeof entry.layout === "object" ? entry.layout : {};
    picture.style.width = `${Number(layout.width) > 0 ? Number(layout.width) : box.offsetWidth}px`;
    picture.append(img);
    const problems = entry.error ? [entry.error] : [];
    const placed = new Set();
    const badge = (button, x, y) => {
      const label = button.textContent.trim().replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0));
      const copy = choice(label, button.dataset.value, button.dataset.tooltip ?? "");
      copy.classList.add("era-map-room");
      copy.style.color = mapRoomColor(button);
      copy.style.left = `${x}%`;
      copy.style.top = `${y}%`;
      picture.append(copy);
    };
    for (const button of box.querySelectorAll(".line button.choice")) {
      const value = button.dataset.value;
      const fixed = layout.rooms?.[value];
      if (Array.isArray(fixed)) {
        if (placed.has(value)) continue;
        placed.add(value);
        for (const position of fixed)
          if (Array.isArray(position) && position.length === 2 && position.every(Number.isFinite)) badge(button, position[0], position[1]);
          else problems.push(`web/maps/${box.dataset.map}.json: rooms["${value}"] needs [x%, y%] pairs`);
        continue;
      }
      const at = button.getBoundingClientRect();
      badge(button, (at.left + at.width / 2 - area.left) / area.width * 100, (at.top + at.height / 2 - top) / height * 100);
    }
    if (problems.length) {
      const note = document.createElement("div");
      note.className = "missing";
      note.textContent = `[${problems.join("; ")}]`;
      picture.append(note);
    }
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "era-map-switch";
    const show = (text) => {
      box.classList.toggle("is-picture", !text);
      toggle.textContent = text ? "Picture" : "Text map";
      toggle.title = text ? "Show the map's picture" : "Show the game's text map";
    };
    toggle.addEventListener("click", () => {
      const text = box.classList.contains("is-picture");
      if (text) localStorage.setItem(MAP_TEXT_KEY, "1"); else localStorage.removeItem(MAP_TEXT_KEY);
      show(text);
      fitMoveMaps();
    });
    box.append(picture, toggle);
    show(localStorage.getItem(MAP_TEXT_KEY) === "1");
  }
}
const allowedTags = new Set(["P", "BR", "B", "STRONG", "I", "EM", "U", "S", "CODE", "SPAN", "NOBR", "FONT", "NONBUTTON", "DIV", "H1", "H2", "H3", "H4", "H5", "H6"]);
/** A locked HTML position resets the cursor from the line's left edge, including when it moves backwards. */
function layoutHtmlPositions() {
  for (const element of terminal.querySelectorAll(".html-positioned")) {
    const origin = element.closest(".subarea, .line");
    element.style.marginLeft = "0px";
    const offset = element.getBoundingClientRect().left - origin.getBoundingClientRect().left;
    element.style.marginLeft = `${Number(element.dataset.htmlPosition) - offset}px`;
  }
}
let htmlPositionsFrame = 0;
const clockOverhang = document.createElement("div");
clockOverhang.className = "clock-overhang";
clockOverhang.setAttribute("aria-hidden", "true");
clockOverhang.hidden = true;
document.body.append(clockOverhang);
function layoutClockOverhang() {
  const clock = terminal.querySelector(".screen.is-active .era-main-header .era-clock");
  if (!clock || terminal.querySelector(".era-dialog:popover-open")) {
    clockOverhang.hidden = true;
    return;
  }
  const box = clock.getBoundingClientRect(), viewport = terminal.getBoundingClientRect();
  const header = clock.closest(".era-main-header").getBoundingClientRect();
  const visible = Math.max(0, Math.min(box.height, viewport.top - box.top));
  clockOverhang.hidden = visible === 0 || header.top < viewport.top
    || box.right <= viewport.left || box.left >= viewport.right;
  if (clockOverhang.hidden) return;
  Object.assign(clockOverhang.style, {
    left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`,
    clipPath: `inset(0 ${Math.max(0, box.right - viewport.right)}px ${box.height - visible}px ${Math.max(0, viewport.left - box.left)}px)`,
    filter: getComputedStyle(clock, "::before").filter,
    backgroundImage: getComputedStyle(clock, "::before").backgroundImage,
  });
  clockOverhang.style.setProperty("--clock-hover-opacity", getComputedStyle(clock, "::after").opacity);
  if (clock.getAnimations({ subtree: true }).some((animation) => animation.playState === "running"))
    scheduleHtmlPositions();
}
function scheduleHtmlPositions() {
  if (htmlPositionsFrame) return;
  htmlPositionsFrame = requestAnimationFrame(() => {
    htmlPositionsFrame = 0;
    layoutHtmlPositions();
    layoutClockOverhang();
    fitMoveMaps();
    if (clockOverhangTransition) scheduleHtmlPositions();
  });
}
let clockOverhangTransition = false;
terminal.addEventListener("transitionrun", (event) => {
  if (event.target !== terminal || event.propertyName !== "--era-freeze") return;
  clockOverhangTransition = true;
  scheduleHtmlPositions();
});
for (const name of ["transitionend", "transitioncancel"]) terminal.addEventListener(name, (event) => {
  if (event.target !== terminal || event.propertyName !== "--era-freeze") return;
  clockOverhangTransition = false;
  scheduleHtmlPositions();
});
document.addEventListener("scroll", scheduleHtmlPositions, true);
window.addEventListener("resize", scheduleHtmlPositions);
for (const name of ["pointerover", "pointerout", "focusin", "focusout"]) terminal.addEventListener(name, scheduleHtmlPositions);
// Both on-device translation and browser page translators can change widths after rendering.
new MutationObserver(scheduleHtmlPositions).observe(terminal, {
  childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["class"],
});
/**
 * Hotpatch extension (not Emuera HTML): era-* classes are styled by style.css; other class names are ignored so
 * game markup can't pick up the client's own classes.
 */
function applyClasses(element, node) {
  for (const name of (node.getAttribute("class") ?? "").split(/\s+/)) if (/^era-[a-z0-9-]+$/.test(name)) element.classList.add(name);
}
/** Hotpatch extension: an era-clock's data-minutes is game time, not a wall-clock timer. */
function clock(node) {
  const value = node.getAttribute("data-minutes");
  if (!/^-?\d+$/.test(value ?? "") || !Number.isSafeInteger(Number(value)))
    throw new Error(`Unsupported clock minutes: ${value}`);
  const minutes = ((Number(value) % 1440) + 1440) % 1440;
  const label = `${node.getAttribute("title") || "Game time"}: ${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const element = document.createElement("div");
  element.setAttribute("role", "img");
  element.setAttribute("aria-label", label);
  describe(element, label);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 72 72");
  svg.setAttribute("aria-hidden", "true");
  const shape = (tag, attributes, text = "") => {
    const part = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) part.setAttribute(name, String(value));
    part.textContent = text;
    svg.append(part);
  };
  shape("circle", { class: "era-clock-face", cx: 36, cy: 36, r: 36 });
  shape("circle", { class: "era-clock-track", cx: 36, cy: 36, r: 31 });
  shape("circle", { class: "era-clock-inner-ring", cx: 36, cy: 36, r: 18 });
  for (let tick = 0; tick < 60; tick++)
    shape("line", { class: `era-clock-tick${tick % 5 === 0 ? " era-clock-hour-mark" : ""}${tick % 15 === 0 ? " era-clock-quarter" : ""}`,
      x1: 36, y1: 4.5, x2: 36, y2: tick % 5 === 0 ? 8.5 : 7, transform: `rotate(${tick * 6} 36 36)` });
  for (let hour = 1; hour <= 12; hour++) {
    const angle = hour * Math.PI / 6;
    shape("text", { class: "era-clock-numeral", x: 36 + Math.sin(angle) * 24,
      y: 36 - Math.cos(angle) * 24 + 2.5 }, String(hour));
  }
  shape("text", { class: "era-clock-signature", x: 36, y: 48 }, "ERA");
  shape("path", { class: "era-clock-hour", d: "M36 17 L38.4 23 L37 25 L37 34 L38.5 37 L36 41 L33.5 37 L35 34 L35 25 L33.6 23 Z",
    transform: `rotate(${minutes % 720 / 2} 36 36)` });
  shape("path", { class: "era-clock-minute", d: "M36 9 L37.6 15 L36.7 18 L36.7 34 L37.4 37 L36 43 L34.6 37 L35.3 34 L35.3 18 L34.4 15 Z",
    transform: `rotate(${minutes % 60 * 6} 36 36)` });
  shape("circle", { class: "era-clock-pin", cx: 36, cy: 36, r: 1.8 });
  element.append(svg);
  return element;
}
/** Hotpatch extension: <meter value max [min]> is a bar filled to (value - min) / (max - min). */
function meter(node) {
  const number = (name, fallback) => {
    const value = Number(node.getAttribute(name) ?? fallback);
    if (!Number.isFinite(value)) throw new Error(`Unsupported meter ${name}: ${node.getAttribute(name)}`);
    return value;
  };
  const min = number("min", 0), max = number("max", 1), value = number("value", 0);
  const element = document.createElement("span");
  element.className = "era-meter";
  element.setAttribute("role", "meter");
  element.setAttribute("aria-valuemin", String(min));
  element.setAttribute("aria-valuemax", String(max));
  element.setAttribute("aria-valuenow", String(value));
  const fill = document.createElement("span");
  fill.style.width = `${max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) * 100 : 0}%`;
  element.append(fill);
  return element;
}
/**
 * Emuera EM+EE <div> sub-area: drawn at the current print position, offset by xpos/ypos, without taking room in the
 * line (scripts print blank lines to make room, as for images). Sizes are px or percentages of the font size.
 * Games lay sub-areas out against the window width, so they and their images use the column scale: the layout then
 * spans the same columns as in Emuera even though our lines are taller.
 */
const subareaAttributes = ["width", "height", "xpos", "ypos", "size", "rect", "depth", "color", "display", "margin", "padding", "border", "bcolor", "radius", "background_color", "border_width", "border_color"];
function subarea(node, scale) {
  const size = (value) => sizeAttribute(value, 0, scale);
  const list = (name, count = 4, alias) => {
    const value = node.getAttribute(name) ?? (alias ? node.getAttribute(alias) : null);
    if (value === null) return null;
    const parts = value.split(",");
    if (parts.length > count) throw new Error(`Unsupported div ${name}: ${value}`);
    return parts.map((part) => size(part));
  };
  const box = (name, alias) => list(name, 4, alias)?.map((part) => `${Math.max(0, part)}px`).join(" ");
  const rect = list("rect"), pair = list("size", 2);
  const [x, y, width, height] = rect?.length === 4 ? rect : [
    size(node.getAttribute("xpos")), size(node.getAttribute("ypos")),
    pair?.[0] ?? size(node.getAttribute("width")), pair?.[1] ?? size(node.getAttribute("height")),
  ];
  const anchor = document.createElement("span");
  anchor.className = "subarea-anchor";
  const area = document.createElement("div");
  area.className = "subarea";
  const display = node.getAttribute("display")?.toLowerCase() ?? "relative";
  if (!["relative", "absolute", "absolute-lefttop", "absolute-leftbottom"].includes(display))
    throw new Error(`Unsupported div display: ${display}`);
  const absolute = display === "absolute";
  if (absolute) anchor.classList.add("subarea-fixed");
  Object.assign(area.style, {
    left: `${x}px`, [absolute ? "bottom" : "top"]: `${y}px`, width: `${Math.max(0, width)}px`, height: `${Math.max(0, height)}px`,
    margin: box("margin") ?? "", padding: box("padding") ?? "", borderWidth: box("border", "border_width") ?? "", borderRadius: box("radius") ?? "",
  });
  if (!node.hasAttribute("width") && !pair && !rect) area.style.width = "max-content";
  if (!node.hasAttribute("height") && !pair && !rect) area.style.height = "auto";
  if (display === "absolute-lefttop" || display === "absolute-leftbottom") {
    anchor.classList.add("subarea-fixed");
    area.style.left = `calc(var(--client-left) + ${x}px)`;
    area.style.top = `calc(var(--client-top) + ${display === "absolute-leftbottom" ? "var(--client-height) + " : ""}${y}px)`;
  }
  const depth = Number(node.getAttribute("depth") ?? 0);
  if (Number.isFinite(depth) && depth) area.style.zIndex = String(-Math.trunc(depth));
  const colour = /^(?:#[0-9a-f]{6}|[a-z]+)$/i;
  const background = node.getAttribute("color") ?? node.getAttribute("background_color");
  if (background && colour.test(background)) area.style.background = background;
  const borderColours = (node.getAttribute("bcolor") ?? node.getAttribute("border_color"))?.split(",").map((part) => part.trim());
  if (borderColours?.length && borderColours.length <= 4 && borderColours.every((part) => colour.test(part))) area.style.borderColor = borderColours.join(" ");
  anchor.append(area);
  anchor.subareaContent = area;
  return anchor;
}
async function imageSwitch(node, token, sprites, scale) {
  const views = [...node.children];
  if (views.length < 2 || views.length > 3 || views.some(view => view.tagName !== "IMG" || !view.getAttribute("src")))
    throw new Error("Image switches require two or three image views");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "choice era-image-switch";
  syncGameControllerHints(button);
  const label = node.getAttribute("title") || "Image";
  const pictures = await Promise.all(views.map(view =>
    image(view, token, sprites?.[view.getAttribute("src")], scale, sprites?.[view.getAttribute("srcb")])));
  const imageSizeScale = scale ?? imageScale();
  button.style.height = `${Math.max(...views.map(view =>
    Math.abs(sizeAttribute(view.getAttribute("height"), metrics.fontSize * imageSizeScale, imageSizeScale))))}px`;
  let current = 0;
  const show = () => {
    pictures.forEach((picture, index) => { picture.hidden = index !== current; });
    button.dataset.view = String(current);
    const view = views[current].getAttribute("title") || `view ${current + 1} of ${pictures.length}`;
    const next = views[(current + 1) % pictures.length].getAttribute("title") || "next view";
    button.setAttribute("aria-label", `${label}: ${view}`);
    button.title = `${label}: ${view} (${current + 1}/${pictures.length}). Next: ${next}`;
  };
  button.append(...pictures);
  show();
  button.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    if (button.disabled || busy || previewDisabled || !button.closest(".screen.is-active, .island-root")) return;
    current = (current + 1) % pictures.length;
    button.classList.add("era-image-switch-selected");
    show();
  });
  for (const event of ["pointerleave", "focusout"])
    button.addEventListener(event, () => button.classList.remove("era-image-switch-selected"));
  return button;
}
async function renderHtml(markup, parent, sprites) {
  // Parse inertly, then rebuild an allowlisted DOM. Never attach game HTML directly.
  // The explicit <body> keeps leading spaces, which the parser otherwise drops before the body starts (Emuera keeps them).
  const documentNode = new DOMParser().parseFromString(`<body>${markup}`, "text/html");
  if (documentNode.head.children.length)
    throw new Error(`Unsupported HTML tag: <${documentNode.head.firstElementChild.tagName.toLowerCase()}>`);
  const token = generation;
  async function copy(node, destination, scale) {
    if (node.nodeType === Node.TEXT_NODE) { appendCells(destination, node.textContent); return; }
    if (!(node instanceof Element)) return;
    if (node.tagName === "SPAN" && node.classList.contains("era-image-switch")) {
      destination.append(await imageSwitch(node, token, sprites, scale));
      return;
    }
    let element;
    if (node.tagName === "IMG") {
      const maxHeight = destination.closest(".era-room-stage .era-portrait") ? 216 : Infinity;
      element = await image(node, token, sprites?.[node.getAttribute("src")], scale, sprites?.[node.getAttribute("srcb")],
        !!destination.closest(".era-info-head .era-info-face"), maxHeight);
    }
    else if (node.tagName === "SHAPE") {
      const type = node.getAttribute("type")?.toLowerCase();
      const fontSize = Number.parseFloat(getComputedStyle(terminal).fontSize);
      const params = (node.getAttribute("param") ?? "").split(",").map((part) => {
        const match = /^\s*(-?\d+(?:\.\d+)?)\s*(px)?\s*$/i.exec(part);
        if (!match) throw new Error(`Unsupported shape parameter: ${part}`);
        return Math.max(-4096, Math.min(4096, match[2] ? Number(match[1]) : Number(match[1]) * fontSize / 100));
      });
      element = document.createElement("span");
      element.style.display = "inline-block";
      if (type === "space" && params.length === 1) element.style.width = `${Math.max(0, params[0])}px`;
      else if (type === "rect" && (params.length === 1 && params[0] > 0 || params.length === 4 && params[0] >= 0 && params[2] > 0 && params[3] > 0)) {
        // Emuera ConsoleRectangleShapePart: x, y, width, height from the line top; one value is a full-height bar.
        const [x, y, width, height] = params.length === 1 ? [0, 0, params[0], fontSize] : params;
        element.className = "shape-rect";
        element.style.width = `${x + width}px`;
        const fill = document.createElement("span");
        Object.assign(fill.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${Math.max(1, height)}px` });
        const color = node.getAttribute("color");
        if (color && /^#[0-9a-f]{6}$/i.test(color)) fill.style.background = color;
        element.append(fill);
      } else throw new Error(`Unsupported HTML shape: ${type} ${node.getAttribute("param")}`);
    }
    else if (node.tagName === "DIV" && node.classList.contains("era-relationship-timeline")) element = relationshipTimeline(node);
    else if (node.tagName === "METER") element = meter(node);
    else if (node.tagName === "DIV" && node.classList.contains("era-clock") && node.hasAttribute("data-minutes")) element = clock(node);
    else if (node.tagName === "DIV" && subareaAttributes.some((name) => node.hasAttribute(name)))
      element = subarea(node, scale = /^absolute-left(?:top|bottom)$/i.test(node.getAttribute("display") ?? "") ? imageScale() : scale ?? columnScale());
    else if (node.tagName === "BUTTON") {
      const value = node.getAttribute("value");
      const checked = node.getAttribute("aria-checked");
      const checkbox = node.getAttribute("role") === "checkbox";
      if (checkbox && !["true", "false", "mixed"].includes(checked)) throw new Error(`Unsupported checkbox state: ${checked}`);
      if (node.getAttribute("data-app-action") === "llm-settings" && runGame === "eratohotw-aisekai-v0-6" && value === null) {
        element = document.createElement("button");
        element.type = "button";
        element.className = "ui-button ui-button--small";
        element.addEventListener("click", () => {
          if (!element.closest(".screen.is-active") || busy || input?.kind !== "integer") return;
          const current = generation, currentStep = step, previousLlm = JSON.stringify(activeLlm());
          if (!openLlmConfig()) return;
          llmConfig.addEventListener("close", () => {
            if (previousLlm !== JSON.stringify(activeLlm()) && current === generation && currentStep === step
              && !busy && element.closest(".screen.is-active")) void submit("14");
          }, { once: true });
        });
      }
      else if (value !== null) element = choice("", value, node.classList.contains("era-dialog-close") ? "" : node.getAttribute("title") ?? "", checkbox ? checked === "mixed" ? "mixed" : checked === "true" : null);
      else element = document.createElement("span");
      if (node.getAttribute("role") === "radio") {
        if (value === null) throw new Error("Radio choices require a command value");
        setupRadio(element, checked);
      }
    } else if (node.tagName === "A") {
      const href = node.getAttribute("href") ?? "";
      if (!/^https?:\/\//i.test(href)) throw new Error(`Unsupported link target: ${href}`);
      const url = new URL(href);
      if (url.username || url.password) throw new Error("Links containing credentials are not allowed");
      element = document.createElement("a");
      element.classList.add("game-controller-link");
      syncGameControllerHints(element);
      element.href = url.href;
      element.target = "_blank";
      element.rel = "noopener noreferrer";
    } else if (allowedTags.has(node.tagName)) {
      element = document.createElement(["NOBR", "FONT", "NONBUTTON"].includes(node.tagName) ? "span" : node.tagName.toLowerCase());
      if (node.tagName === "NOBR") element.style.whiteSpace = "nowrap";
      const alignment = node.getAttribute("align")?.toLowerCase();
      if (["left", "center", "right"].includes(alignment)) element.style.textAlign = alignment;
      const face = node.getAttribute("face");
      if (face) applyFont(element, face);
      const color = node.getAttribute("color")?.replace(/^#0x([0-9a-f]{6})$/i, "#$1");
      if (color && /^(?:#[0-9a-f]{6}|[a-z]+)$/i.test(color)) {
        element.style.color = color;
        markTextColor(element, color);
      }
    } else throw new Error(`Unsupported HTML tag: <${node.tagName.toLowerCase()}>`);
    if (["BUTTON", "NONBUTTON"].includes(node.tagName) && node.hasAttribute("pos")) {
      const position = node.getAttribute("pos").trim();
      if (!/^-?\d+$/.test(position)) throw new Error(`Unsupported HTML position: ${position}`);
      element.classList.add("html-positioned");
      element.dataset.htmlPosition = String(sizeAttribute(position, 0, scale ?? imageScale()));
    }
    applyClasses(element, node);
    if (element.matches(".era-tooltip-avatar")) element.setAttribute("aria-hidden", "true");
    if (element.matches(".choice")) syncGameControllerHints(element);
    if (node.tagName === "DIV" && element.classList.contains("era-sky") && node.hasAttribute("data-minutes")) sky(node, element);
    if (element.matches(".era-occupant-label, .era-chip-button")
      || element.matches(".era-radio") && node.getAttribute("role") !== "radio")
      element.setAttribute("aria-pressed", String(node.getAttribute("aria-pressed") === "true"));
    if (node.tagName === "DIV" && node.getAttribute("role") === "radiogroup") {
      element.setAttribute("role", "radiogroup");
      if (node.hasAttribute("aria-label")) element.setAttribute("aria-label", node.getAttribute("aria-label"));
    }
    if (node.tagName === "BUTTON" || element.matches(".era-radio, .era-setup-step, .era-setup-trait"))
      element.setAttribute("aria-disabled", String(node.hasAttribute("disabled") || node.getAttribute("aria-disabled") === "true"));
    if (node.tagName === "BUTTON") {
      if (element.matches(".era-section-toggle"))
        element.setAttribute("aria-expanded", String(node.getAttribute("aria-expanded") === "true"));
      for (const attribute of ["data-command-number", "data-suffix"]) {
        if (node.hasAttribute(attribute)) element.setAttribute(attribute, node.getAttribute(attribute));
      }
    }
    // Hotpatch extension: data-room links a non-button element to the map's room buttons with that value.
    const room = node.getAttribute("data-room");
    if (room !== null && /^-?\d+$/.test(room)) element.dataset.room = room;
    const title = node.getAttribute("title");
    if (element.matches(".era-dialog-close")) element.setAttribute("aria-label", title || "Close dialog");
    else if ((title || element.matches(".era-setup-trait")) && !element.dataset.tooltip) describe(element, title ?? "");
    destination.append(element);
    if (node.tagName !== "IMG" && node.tagName !== "METER") for (const child of node.childNodes) await copy(child, node.tagName === "SHAPE" ? destination : element.querySelector(":scope > .checkbox-label") ?? element.subareaContent ?? element, scale);
  }
  for (const child of documentNode.body.childNodes) await copy(child, parent, undefined);
  parent.querySelectorAll("button.era-button").forEach(button => describeActionDirection(button, describe));
  parent.querySelectorAll(".choice, .has-tooltip").forEach(decorateLabel);
}
async function showIslands(islands) {
  const elements = [];
  for (const island of [...islands].sort((a, b) => a.layer - b.layer)) {
    const element = document.createElement("div");
    element.className = "html-island";
    element.dataset.layer = String(island.layer);
    applyStyle(element, island.style);
    element.style.background = "transparent";
    try { await renderHtml(island.text, element, island.sprites); }
    catch (error) {
      element.classList.add("missing");
      element.textContent = `[HTML island renderer: ${error.message}]`;
      message(`Could not draw HTML island: ${error.message}`, true);
    }
    elements.push(element);
  }
  islandRoot.replaceChildren(...elements);
  placeBackground();
}
// A browser's page translator (Chrome/Edge mark <html> with translated-ltr/-rtl and wrap
// translated text in <font>, which our renderer never emits) only notices nodes added
// to the live page, so while one is active updates are rendered in place.
function pageTranslated() {
  return /\btranslated-(ltr|rtl)\b/.test(document.documentElement.className) || terminal.querySelector("font") !== null;
}
function render(snapshot, advanceScreen = false, fresh = false, keepFocus = false, toBottom = fresh) {
  return renderSteps([{ snapshot, advanceScreen }], fresh, keepFocus, toBottom);
}
let pendingScreen = null;
async function deferScreen(snapshot, advanceScreen, automatic) {
  if (!automatic || !autoAdvanceToggle.checked || snapshot.error) return false;
  const hasText = [...terminal.querySelectorAll(".screen.is-active .line:not(.era-marker)")].some(line =>
    !line.closest(".era-layout, .era-dialog") && line.textContent.trim());
  const boundary = screenTransitionIndex(snapshot.output, hasText,
    output => output.type === "html"
      && !!new DOMParser().parseFromString(output.text, "text/html").body.querySelector(".era-dialog, .era-layout, .era-main"),
    output => output.type === "text" ? !!output.text.trim() : output.type === "html"
      && !!new DOMParser().parseFromString(output.text, "text/html").body.textContent.trim());
  if (boundary < 0) return false;
  pendingScreen = { snapshot: { ...snapshot, output: snapshot.output.slice(boundary) },
    advanceScreen: boundary > 0 ? false : advanceScreen };
  autoAdvance.pause();
  clearTimedWait();
  continueQueued = false;
  skipRequested = false;
  queuedSubmit = null;
  input = { kind: "wait" };
  if (snapshot.step !== undefined) step = snapshot.step;
  if (boundary > 0) await render({ ...snapshot, output: snapshot.output.slice(0, boundary), input }, advanceScreen);
  return true;
}
async function revealPendingScreen() {
  const pending = pendingScreen;
  busy = true;
  updateControls();
  try {
    await render(pending.snapshot, pending.advanceScreen, false, false, true);
    pendingScreen = null;
    autoAdvance.observeResult(pending.snapshot, false);
  } catch (error) {
    input = { kind: "wait" };
    if (!staleTab(error)) message(error.message, true);
  } finally {
    busy = false;
    updateControls();
    if (input) keyboardNavigation.focusInput();
  }
  if (!pendingScreen) {
    runQueuedContinue();
    void reactToEncounters();
  }
}
/** Renders steps in order and shows the result at once; several steps rebuild a reloaded run's output. */
async function renderSteps(steps, fresh = false, keepFocus = false, toBottom = fresh) {
  qaRender++;
  const totalStarted = profileStart();
  let phaseStarted = totalStarted;
  if (fresh) {
    layoutDiagnostics.reset();
    if (layoutDiagnosticPanel) layoutDiagnosticPanel.hidden = true;
  }
  if (fresh) disposeCharacterChats(terminal);
  const clickingThrough = input?.kind === "wait";
  const dialogScroll = fresh ? [] : captureDialogScroll(terminal);
  const scrollTop = terminal.scrollTop;
  const scrollLeft = terminal.scrollLeft;
  const followBottom = toBottom || terminal.scrollHeight - terminal.clientHeight - scrollTop < 2;
  // Moving an open popover into the staging tree closes it; keep the sky dialog
  // in place across its narration and final command-result wait.
  const live = pageTranslated() || !!terminal.querySelector(".screen.is-active .era-sky-dialog:popover-open");
  const staged = live ? terminal : document.createElement("div");
  if (live && fresh) terminal.replaceChildren();
  // Keep a visual copy on screen while the original nodes (and their listeners)
  // are updated off-screen. Commit only after HTML and new images are ready.
  if (!fresh && !live) {
    const visible = terminal.cloneNode(true);
    const checkboxes = terminal.querySelectorAll("input[type=checkbox]");
    visible.querySelectorAll("input[type=checkbox]").forEach((copy, i) => { copy.indeterminate = checkboxes[i].indeterminate; });
    // Cloned canvases are blank; copy their pixels so pictures don't blink out while the update is prepared.
    const originals = terminal.querySelectorAll("canvas");
    visible.querySelectorAll("canvas").forEach((copy, i) => {
      if (originals[i].width && originals[i].height) copy.getContext("2d").drawImage(originals[i], 0, 0);
    });
    staged.append(...terminal.childNodes);
    terminal.replaceChildren(...visible.childNodes);
    syncDialogs();
    restoreDialogScroll(terminal, dialogScroll);
  }
  outputRoot = staged;
  pendingImages = [];
  terminal.setAttribute("aria-busy", "true");
  profileEnd("render.stage", phaseStarted);
  try {
    phaseStarted = profileStart();
    for (const { snapshot, advanceScreen } of steps) await renderSnapshot(snapshot, advanceScreen);
    profileEnd("render.snapshots", phaseStarted);
    phaseStarted = profileStart();
    await Promise.all(pendingImages);
    for (const portrait of outputRoot.querySelectorAll(".era-room-stage .era-portrait:not([data-portrait-height])")) {
      const clip = portrait.querySelector(".sprite-clip");
      if (!clip) continue;
      const height = parseFloat(clip.style.height);
      if (!Number.isFinite(height) || height <= 0)
        throw new Error("Portrait has an invalid rendered height");
      portrait.dataset.portraitHeight = String(height);
      portrait.style.setProperty("--portrait-height", `${height}px`);
    }
    profileEnd("render.images", phaseStarted);
  } finally {
    phaseStarted = profileStart();
    protectMapTranslation(staged);
    if (!live) terminal.replaceChildren(...staged.childNodes);
    outputRoot = terminal;
    syncMainSidebarSizing();
    pendingImages = [];
    syncDialogs();
    profileEnd("render.commit", phaseStarted);
    phaseStarted = profileStart();
    layoutHtmlPositions();
    layoutMapPictures();
    restoreDialogScroll(terminal, dialogScroll, toBottom);
    revealSelectedOccupants();
    organizeMovePlaces();
    fitMoveMaps();
    markMapLabels();
    markMapCleanliness();
    profileEnd("render.layout", phaseStarted);
    phaseStarted = profileStart();
    const printed = gameOutputText(steps.flatMap(({ snapshot }) => snapshot.output ?? []));
    if (!componentSample && (printed || fresh)) outputTools.publish(printed);
    translation.translateTree(terminal);
    profileEnd("render.translation", phaseStarted);
    phaseStarted = profileStart();
    terminal.removeAttribute("aria-busy");
    showTimeState(steps.at(-1)?.snapshot.timeStopped, fresh);
    updateControls();
    if (followBottom) terminal.scrollTop = terminal.scrollHeight;
    else terminal.scrollTop = scrollTop;
    terminal.scrollLeft = fresh || steps.some(({ advanceScreen }) => advanceScreen)
      || terminal.querySelector(".screen.is-active .era-layout") ? 0 : scrollLeft;
    scheduleTimedWait();
    if (clickingThrough && input && input.kind !== "wait") settle();
    profileEnd("render.controls", phaseStarted);
  }
  if (input && !keepFocus) keyboardNavigation.focusInput();
  if (profiling) profileEnd("render.total", totalStarted, {
    step: steps.at(-1)?.snapshot.step,
    elements: terminal.querySelectorAll("*").length,
    historyLines: terminal.querySelectorAll(".screen.is-history .line").length,
    imageCacheBytes: sourceImages.bytes, canvasCacheBytes: paintedPictures.bytes, spriteCacheBytes: sprites.bytes,
  });
}
// TINPUT/TWAIT timers run in the browser; expiry asks the runtime to apply the timeout.
const FRAME_INTERVAL = 1000 / 60;
function clearTimedWait() {
  if (!timedWait) return;
  clearTimeout(timedWait.handle);
  clearInterval(timedWait.tick);
  timedWait = null;
}
function scheduleTimedWait() {
  clearTimedWait();
  if (qaMode || agentConnected && !isAutomaticWait()) return;
  if (!input?.timeout) return;
  const delay = input.kind === "mousekey" ? Math.max(input.timeout, FRAME_INTERVAL) : input.timeout;
  const deadline = performance.now() + delay;
  const counter = input.countdown ? lastOutputLine() : null;
  const tick = counter && setInterval(() => {
    counter.textContent = `残り ${Math.max(0, Math.floor((deadline - performance.now()) / 100)) / 10}`;
  }, 100);
  timedWait = { handle: setTimeout(() => { void expire(); }, delay), tick };
}
async function expire() {
  const current = generation;
  if (busy) {
    // An input is in flight; if it is rejected, the wait is still pending.
    timedWait = { handle: setTimeout(() => { void expire(); }, 50), tick: timedWait?.tick };
    return;
  }
  clearTimedWait();
  const automatic = isAutomaticWait();
  if (automatic && !automaticWaitActive) {
    automaticWaitActive = true;
    beginActivity();
  }
  busy = true;
  expiring = !automatic;
  try {
    const snapshot = await api("/api/timeout", { session, step, columns: terminalColumns(), display: displaySettings(), client: clientState() });
    if (current === generation && !await deferScreen(snapshot, false, true))
      await render(snapshot, false, false, true);
  } catch (error) { if (!staleTab(error)) message(error.message, true); }
  finally {
    busy = false;
    expiring = false;
    endRequestActivity();
    scheduleTimedWait();
    updateControls();
    const queued = queuedSubmit;
    queuedSubmit = null;
    if (queued) {
      const selected = queued.choice === undefined ? null : [...terminal.querySelectorAll(".screen.is-active .choice")]
        .find((button) => button.dataset.value === queued.choice) ?? null;
      void submit(queued.value, selected);
    }
  }
}
/**
 * The game only recolours the selected character's name. Its picture buttons send 1000 + character index
 * (IMAGE.ERB, USERCOM.ERB), so the picture of the current TARGET is marked for styling.
 */
const TARGET_BUTTON_BASE = 1000;
function markTarget(target) {
  for (const button of outputRoot.querySelectorAll("button.choice:is(.is-target, .is-not-target)"))
    button.classList.remove("is-target", "is-not-target");
  if (!Number.isInteger(target) || target < 0) return;
  const value = String(TARGET_BUTTON_BASE + target);
  const pictures = [...outputRoot.querySelectorAll(".screen.is-active button.choice:has(.sprite)")]
    .filter((button) => Math.floor(Number(button.dataset.value) / TARGET_BUTTON_BASE) === 1
      && (!button.closest(".era-occupants") || button.closest(".era-portrait")));
  // Layered pictures (effects drawn over the body) are further buttons with the same value; mark only the base.
  const selected = pictures.find((button) => button.dataset.value === value);
  if (!selected) return;
  selected.classList.add("is-target");
  // Other characters' pictures (all their layers) are dimmed so the selection stands out.
  for (const button of pictures) if (button.dataset.value !== value) button.classList.add("is-not-target");
}
function revealSelectedOccupants() {
  for (const occupant of terminal.querySelectorAll('.screen.is-active .era-occupant:has(.era-occupant-label[aria-pressed="true"])')) {
    const lineup = occupant.closest(".era-occupant-list");
    lineup.scrollLeft += occupant.getBoundingClientRect().left - lineup.getBoundingClientRect().left
      - Math.max(0, (lineup.clientWidth - occupant.offsetWidth) / 2);
  }
}
let backgroundAudio = null;
let musicLibrary = [];
let musicLibraryGeneration = 0;
let bgmVolume = 100;
let bgmStopId;
const soundAudio = new Set();
const blockedAudio = new Set();
const bgmToggle = document.querySelector("#bgm-toggle");
const bgmControls = document.querySelector(".bgm-controls");
const bgmPrevious = document.querySelector("#bgm-previous");
const bgmNext = document.querySelector("#bgm-next");
const bgmIcon = bgmToggle.querySelector("path");
const mediaTrackActions = [
  { action: "previoustrack", handler: previousBgmTrack, enabled: false, supported: true },
  { action: "nexttrack", handler: nextBgmTrack, enabled: false, supported: true },
];
function syncBgmToggle() {
  const active = !!backgroundAudio;
  const paused = !active || backgroundAudio.element.paused;
  bgmControls.hidden = !active && !musicLibrary.length;
  const enableNavigation = active && backgroundAudio.tracks.length >= 2;
  bgmPrevious.hidden = bgmNext.hidden = !enableNavigation;
  for (const action of mediaTrackActions) {
    if (!navigator.mediaSession || !action.supported || enableNavigation === action.enabled) continue;
    try {
      navigator.mediaSession.setActionHandler(action.action, enableNavigation ? action.handler : null);
      action.enabled = enableNavigation;
    } catch (error) {
      if (error.name !== "NotSupportedError") throw error;
      action.supported = false;
    }
  }
  bgmToggle.setAttribute("aria-label", paused ? "Play music" : "Pause music");
  bgmToggle.setAttribute("title", paused ? "Play music" : "Pause music");
  bgmToggle.setAttribute("aria-pressed", String(!paused));
  bgmIcon.setAttribute("d", paused ? "M5 3v10l8-5z" : "M4 3h3v10H4zm5 0h3v10H9z");
}
function stopAudio(element) {
  element.pause();
  element.removeAttribute("src");
  element.load();
  soundAudio.delete(element);
  blockedAudio.delete(element);
}
function playAudio(element) {
  element.play().catch((error) => {
    if (backgroundAudio?.element !== element && !soundAudio.has(element)) return;
    if (error.name === "NotAllowedError") {
      if (!blockedAudio.has(element)) message("Audio is blocked by the browser. Click or press a key to enable playback.", true);
      blockedAudio.add(element);
    } else message(`Could not play audio: ${error.message}`, true);
    if (backgroundAudio?.element === element) syncBgmToggle();
  });
}
function retryAudio(event) {
  if (event?.target?.closest?.(".bgm-controls")) return;
  for (const element of blockedAudio) playAudio(element);
  blockedAudio.clear();
}
document.addEventListener("pointerdown", retryAudio);
document.addEventListener("keydown", retryAudio);
const audioTypes = { mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac", m4a: "audio/mp4", aac: "audio/aac" };
function playableTracks(tracks, audio = new Audio()) {
  return tracks.filter((url) => {
    const extension = url.split(".").pop().toLowerCase();
    return audioTypes[extension] && audio.canPlayType(audioTypes[extension]);
  });
}
async function loadMusicLibrary(game) {
  const generation = ++musicLibraryGeneration;
  try {
    const data = await api(`/api/music-library?game=${encodeURIComponent(game)}`);
    if (generation !== musicLibraryGeneration) return;
    if (![data.local, data.fallback, data.shared].every((list) => Array.isArray(list) && list.every((url) => typeof url === "string")))
      throw new Error("Invalid music library");
    const local = playableTracks(data.local);
    const fallback = local.length ? [] : playableTracks(data.fallback);
    musicLibrary = local.length ? local : fallback.length ? fallback : playableTracks(data.shared);
    syncBgmToggle();
  } catch (error) {
    if (generation === musicLibraryGeneration) message(`Could not list music: ${error.message}`, true);
  }
}
async function loadBgmTracks(track) {
  try {
    const data = await api(`/api/bgm-tracks?url=${encodeURIComponent(track.url)}`);
    if (backgroundAudio !== track) return;
    if (!Array.isArray(data.tracks) || data.tracks.some((url) => typeof url !== "string"))
      throw new Error("Invalid track list");
    track.tracks = playableTracks(data.tracks, track.element);
    syncBgmToggle();
  } catch (error) {
    if (backgroundAudio === track) message(`Could not list music tracks: ${error.message}`, true);
  }
}
function setBgmTrack(track, url) {
  if (track.element) stopAudio(track.element);
  const element = new Audio(url);
  element.loop = true;
  element.volume = track.volume;
  track.element = element;
  track.currentUrl = url;
  element.addEventListener("play", syncBgmToggle);
  element.addEventListener("pause", syncBgmToggle);
  element.addEventListener("error", () => {
    if (backgroundAudio === track && track.element === element) {
      message(`Could not load background audio: ${url}`, true);
      syncBgmToggle();
    }
  });
  playAudio(element);
}
function resetAudio() {
  musicLibraryGeneration++;
  musicLibrary = [];
  bgmVolume = 100;
  bgmStopId = undefined;
  if (backgroundAudio) stopAudio(backgroundAudio.element);
  backgroundAudio = null;
  for (const element of soundAudio) stopAudio(element);
  syncBgmToggle();
}
function useAudioSettings(settings) {
  if (settings.stopSounds) for (const element of soundAudio) stopAudio(element);
  bgmVolume = settings.bgmVolume;
  const stopped = settings.bgmStopId !== undefined && settings.bgmStopId !== bgmStopId;
  bgmStopId = settings.bgmStopId;
  if (settings.bgm ? backgroundAudio?.id !== settings.bgm.id : backgroundAudio && (backgroundAudio.id !== null || stopped)) {
    if (backgroundAudio) stopAudio(backgroundAudio.element);
    backgroundAudio = null;
    if (settings.bgm) {
      const track = { id: settings.bgm.id, url: settings.bgm.url, currentUrl: settings.bgm.url,
        element: null, volume: settings.bgmVolume / 100, tracks: [] };
      backgroundAudio = track;
      setBgmTrack(track, track.url);
      void loadBgmTracks(track);
    }
  }
  syncBgmToggle();
  if (backgroundAudio) backgroundAudio.element.volume = backgroundAudio.volume = settings.bgmVolume / 100;
  for (const element of soundAudio) element.volume = settings.soundVolume / 100;
  for (const track of settings.sounds) {
    if (soundAudio.size >= 10) stopAudio(soundAudio.values().next().value);
    const element = new Audio(track.url);
    element.volume = settings.soundVolume / 100;
    soundAudio.add(element);
    let remaining = track.repeat;
    element.addEventListener("ended", () => {
      if (!soundAudio.has(element)) return;
      if (--remaining > 0) { element.currentTime = 0; playAudio(element); }
      else stopAudio(element);
    });
    element.addEventListener("error", () => {
      if (!soundAudio.has(element)) return;
      message(`Could not load sound: ${track.url}`, true);
      stopAudio(element);
    });
    playAudio(element);
  }
}
bgmToggle.addEventListener("click", () => {
  if (!backgroundAudio && musicLibrary.length) {
    const url = musicLibrary[Math.floor(Math.random() * musicLibrary.length)];
    backgroundAudio = { id: null, url, currentUrl: url, element: null, volume: bgmVolume / 100, tracks: musicLibrary };
    setBgmTrack(backgroundAudio, url);
    syncBgmToggle();
    return;
  }
  const element = backgroundAudio?.element;
  if (!element) return;
  if (element.paused) playAudio(element);
  else element.pause();
  syncBgmToggle();
});
function changeBgmTrack(direction) {
  const track = backgroundAudio;
  if (!track || track.tracks.length < 2) return;
  const index = track.tracks.indexOf(track.currentUrl);
  const next = index < 0 ? (direction > 0 ? 0 : track.tracks.length - 1)
    : (index + direction + track.tracks.length) % track.tracks.length;
  const url = track.tracks[next];
  setBgmTrack(track, url);
  syncBgmToggle();
}
function previousBgmTrack() { changeBgmTrack(-1); }
function nextBgmTrack() { changeBgmTrack(1); }
bgmPrevious.addEventListener("click", previousBgmTrack);
bgmNext.addEventListener("click", nextBgmTrack);
/** advanceScreen: true after a submitted input (retires the screen), "continue" after a click-to-continue wait. */
async function renderSnapshot(snapshot, advanceScreen) {
  qaSnapshot = snapshot;
  midday = snapshot.midday ?? null;
  continueAvailable = snapshot.continueAvailable ?? false;
  lastCommand = snapshot.lastCommand ?? "";
  if (snapshot.animationTimer !== undefined) animationInterval = snapshot.animationTimer ?? undefined;
  hideTooltip();
  document.title = snapshot.title || "Emuera.ts";
  showDebugOutput(snapshot);
  await Promise.all([
    snapshot.cbg ? showBackground(snapshot.cbg) : undefined,
    snapshot.cbgMap !== undefined ? showBackgroundMap(snapshot.cbgMap) : undefined,
    snapshot.islands !== undefined ? showIslands(snapshot.islands) : undefined,
  ]);
  if (snapshot.tooltip) useTooltipSettings(snapshot.tooltip);
  if (snapshot.audio) useAudioSettings(snapshot.audio);
  if (snapshot.textbox !== undefined) {
    command.value = snapshot.textbox;
    showCommandHint();
  }
  const previousScreen = currentScreen;
  const previousLine = currentLine;
  const editorBody = currentScreen?.querySelector(".era-config.era-setup-editor:not([data-closed]) .era-setup-body:not([data-closed])");
  const submittedDialogPrompt = advanceScreen === true && editorBody ? retireDialogPrompt(editorBody) : null;
  let revivedDialogPrompt = false;
  layoutDiagnostics.record(`snapshot step=${snapshot.step ?? "unknown"} status=${snapshot.status} input=${snapshot.input?.kind ?? "none"} advance=${advanceScreen}`);
  // Dialog submenus and main-screen events can wait for input before their layout boxes close.
  if (advanceScreen && currentScreen?.querySelector(".era-dialog:not([data-closed]), .era-layout:not([data-closed])")) advanceScreen = false;
  if (advanceScreen === "continue") {
    // An unfinished line keeps printing into its screen; otherwise the continued output starts a new screen.
    if (currentScreen && !currentLine) {
      continuedScreens.push(currentScreen);
      currentScreen = null;
    }
  } else if (advanceScreen) {
    for (const screen of continuedScreens) if (screen !== currentScreen && screen.parentElement === outputRoot) retireScreen(screen);
    continuedScreens = [];
    retireScreen();
    currentScreen = null;
    currentLine = null;
  }
  if (previousScreen && previousScreen !== currentScreen) layoutDiagnostics.abandon(previousScreen);
  for (const output of snapshot.output) {
    if (revivedDialogPrompt && output.type !== "clear" && output.type !== "input") {
      retireDialogPrompt(editorBody);
      revivedDialogPrompt = false;
    }
    if (output.type === "input")
      layoutDiagnostics.record(`input ${/^-?\d{1,12}$/.test(output.text) ? output.text : "(text omitted)"}`);
    else if (output.type === "clear") layoutDiagnostics.record(`clear ${output.count}`);
    if (output.browserLaunch) {
      const { id, url } = output.browserLaunch;
      const parsed = new URL(url);
      if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password)
        throw new Error("Unsupported browser launch URL");
      const key = `era-browser-launch:${id}`;
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, "1");
        window.open(parsed.href, "_blank", "noopener,noreferrer");
      }
    }
    // Input echoes complete the submitted screen, including unfinished prompts.
    if (advanceScreen && output.type === "input" && previousScreen?.parentElement === outputRoot) {
      currentScreen = previousScreen;
      currentLine = previousLine;
    }
    if (output.type === "clear") {
      let remaining = output.count;
      let reachedHistory = false;
      while (remaining > 0 && outputRoot.lastElementChild) {
        const group = outputRoot.lastElementChild;
        restoreHistoryScreen(group);
        const last = [...group.querySelectorAll(".line")].at(-1);
        if (!last) {
          group.remove();
          continue;
        }
        if (group.classList.contains("is-history")) reachedHistory = true;
        const lines = Number(last.dataset.logicalLines ?? 1);
        if (lines > remaining) {
          const retained = lines - remaining;
          last.dataset.logicalLines = String(retained);
          if (last.dataset.lineHeight) last.style.height = `${retained * Number(last.dataset.lineHeight)}px`;
          break;
        }
        removeLine(last);
        remaining -= lines;
        if (!group.querySelector(".line")) group.remove();
      }
      currentLine = null;
      const last = outputRoot.lastElementChild;
      if (reachedHistory && last?.classList.contains("is-history")) reviveScreen(last);
      if (editorBody && outputRoot.contains(editorBody) && reviveDialogPrompt(editorBody)) revivedDialogPrompt = true;
      continue;
    }
    if (output.type === "title-image") {
      currentLine = null;
      const target = line();
      applyStyle(target, output.style);
      applyAlignment(target, "center");
      target.classList.add("title-image");
      const lineHeight = Number.parseFloat(getComputedStyle(terminal).fontSize);
      target.dataset.logicalLines = String(output.lines);
      target.dataset.lineHeight = String(lineHeight);
      target.style.height = `${output.lines * lineHeight}px`;
      const launchArtwork = !!target.closest(".era-launch-art");
      if (launchArtwork) {
        target.style.height = "auto";
        target.style.aspectRatio = `${output.sprite.width} / ${output.sprite.height}`;
      }
      const source = document.createElement("span");
      source.setAttribute("src", "TW title");
      source.setAttribute("height", `${output.lines * lineHeight}px`);
      target.append(await image(source, generation, output.sprite, 1, undefined, launchArtwork));
      currentLine = null;
      continue;
    }
    const target = line();
    applyLineStyle(target, output.style);
    if (output.type === "text") {
      const parts = output.text.split("\n");
      for (let i = 0; i < parts.length; i++) {
        if (i) currentLine = null;
        const textLine = line();
        applyLineStyle(textLine, output.style);
        if (output.single || ruleTail.test(parts[i])) textLine.classList.add("single-line");
        const fragment = document.createElement("span");
        applyStyle(fragment, output.style);
        if (!parts[i].trim()) fragment.classList.add("is-empty");
        // A PRINTC button item is padded to a fixed width and wraps only as a whole, so a row of them lines up like a grid.
        if (output.cell) fragment.classList.add("print-cell");
        if (output.plain) fragment.textContent = parts[i];
        else appendText(fragment, parts[i]);
        if (output.cell && fragment.querySelector("button.choice")) fragment.classList.add("era-command-tile");
        textLine.append(fragment);
      }
      if (output.newline) currentLine = null;
      continue;
    }
    const marker = output.type === "html" && parseBoxMarker(output.text);
    if (marker) {
      const shared = target.childNodes.length > 0;
      if (!shared) target.remove();
      if (marker.closing) closeBox(shared);
      else openBox(marker.classes, shared, marker.attributes);
      continue;
    }
    const span = document.createElement("span");
    applyStyle(span, output.style);
    target.append(span);
    if (output.breaks) target.dataset.logicalLines = String(Number(target.dataset.logicalLines ?? 1) + output.breaks);
    if (output.type === "html") {
      try {
        await renderHtml(output.text, span, output.sprites);
      }
      catch (error) {
        span.className = "missing";
        span.textContent = `[HTML renderer: ${error.message}]`;
      }
    } else if (output.type === "button") span.append(choice(output.text, output.value));
    else if (output.type === "input") {
      span.classList.add("scrollback-input");
      span.textContent = output.text;
      if (submittedDialogPrompt && editorBody.contains(target)) {
        target.dataset.dialogPrompt = submittedDialogPrompt;
        target.classList.add("dialog-prompt-history");
        target.inert = true;
      }
    }
    if (output.newline) currentLine = null;
    if (advanceScreen && output.type === "input") {
      retireScreen();
      currentScreen = null;
      currentLine = null;
    }
  }
  outputRoot.querySelectorAll("button.choice").forEach(decorateCommandNumbers);
  const layoutReport = layoutDiagnostics.inspect(outputRoot, {
    game: runGame ?? runMode, title: snapshot.title, step: snapshot.step,
    input: snapshot.input?.kind, status: snapshot.status,
  });
  if (layoutReport) showLayoutDiagnostic(layoutReport);
  markTarget(snapshot.target);
  for (const main of outputRoot.querySelectorAll(".screen.is-active .era-main")) setupMainSidebar(main);
  for (const scene of outputRoot.querySelectorAll(".screen.is-active .era-scene")) syncSceneLines(scene);
  lastCharacterHistory = snapshot.characterHistory ?? null;
  showCharacterHistory(lastCharacterHistory);
  await prepareMapPictures();
  await prepareAreaArt();
  const revived = outputRoot.querySelectorAll(".screen.is-active .choice.is-revived");
  if (revived.length && outputRoot.querySelector(".screen.is-active .choice:not(.is-revived)")) {
    revived.forEach((button) => { button.classList.replace("is-revived", "is-stale"); });
    splitStaleOutput();
  }
  session = snapshot.session;
  input = snapshot.input;
  if (snapshot.step !== undefined) step = snapshot.step;
  pendingEncounters = snapshot.encounters?.length || snapshot.gossip?.length || snapshot.memoriesDue?.length
    ? { session, step, encounters: snapshot.encounters ?? [], gossip: snapshot.gossip ?? [], memories: snapshot.memoriesDue ?? [] } : null;
  rememberRun();
  if (snapshot.error) {
    const { file, line: sourceLine, message: reason, trace = [], context } = snapshot.error;
    message(`Stopped at ${file}:${sourceLine}: ${reason}`, true);
    currentLine = null;
    const report = [
      `ERROR ${file}:${sourceLine} - ${reason}`,
      ...trace.map((caller) => `  called from ${caller}`),
      ...(context ? [
        `Game: ${context.game} | Version: ${context.gameVersion} | Debug: ${context.debug ? "on" : "off"} | JIT: ${context.jit ? "on" : "off"}`,
        ...(context.server ? [`Server: ${context.server.game} | Session: ${context.server.session} | Step: ${context.server.step} | Action: ${context.server.action}`] : []),
        `Action: ${context.action} | Last loaded save: ${context.lastLoadedSlot === "-1" ? "none" : context.lastLoadedSlot}`,
        ...(context.instruction ? [`Instruction: ${context.instruction}`] : []),
        `Instructions: ${context.instructions} / ${context.instructionLimit}`,
        `Output: ${context.outputCharacters} / ${context.outputLimit} serialized characters (${context.outputEvents} events, ${context.deferredEvents} deferred)`,
        ...context.routines.map((routine) => `  active ${routine}`),
      ] : []),
    ].join("\n");
    line().textContent = report;
    currentLine.classList.add("missing");
    currentLine = null;
    const copy = document.createElement("button");
    copy.className = "ui-button ui-button--small";
    copy.type = "button";
    copy.textContent = "Copy debug report";
    copy.addEventListener("click", async (event) => {
      event.stopPropagation();
      try {
        await navigator.clipboard.writeText(report);
        message("Debug report copied.");
      } catch (error) { message(`Could not copy debug report: ${error.message}`, true); }
    });
    line().append(copy);
    currentLine = null;
  } else message(snapshot.status !== "waiting" ? "Execution finished."
    : isAutomaticWait() ? "Working..."
    : input.kind === "wait" ? "Click or press Enter to continue."
    : input.kind === "mousekey" ? "Click, scroll or press a key." : `Waiting for ${input.kind} input.`);
  if (snapshot.quicksaveError) message(`Could not automatically quicksave: ${snapshot.quicksaveError}`, true);
  if (snapshot.quicksavePending) void watchQuicksave(session);
  trimScrollback();
}
function showCharacterHistory(history) {
  if (!characterHistoryEnabled()) {
    for (const root of new Set([terminal, outputRoot])) {
      disposeCharacterChats(root);
      root.querySelectorAll(".era-main-chat").forEach((host) => host.remove());
    }
    return;
  }
  if (history) {
    for (const parent of outputRoot.querySelectorAll(".screen.is-active .era-main[data-closed='closed']:not(:has(.era-main-chat))"))
      setupInlineChat(parent, history, () => api("/api/character-history", {
        session, step, character: history.character.id,
      }), { input: command, gameId: runGame ?? runMode, gameTitle: gameTitle(runGame),
        runTool: (name, args) => api("/api/character-tool", { session, step, character: history.character.id, name, arguments: args }),
        record: (text) => api("/api/character-chat", { session, step, character: history.character.id, text }),
        undo: (lines) => api("/api/character-chat/undo", { session, step, character: history.character.id, lines }),
        voice: () => api("/api/character-voice", { session, step, character: history.character.id }),
        saveVoice: (voice) => api("/api/character-voice/save", { session, character: history.character.id, voice }),
        downloadCard: async () => {
          const query = new URLSearchParams({ session, character: history.character.id });
          const response = await fetch(`/api/character-card?${query}`);
          if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error ?? `Could not download the card (${response.status})`);
          }
          return response.blob();
        },
        remember: (text, covers) => api("/api/character-memory", { session, character: history.character.id, text, covers }),
        writeMemory: (history, signal) => writeMemory({ llm: activeLlm(), history, gameId: runGame ?? runMode, gameTitle: gameTitle(runGame), signal }),
        refresh: refreshScreen });
  }
}
function showReport(visible) {
  document.querySelector("#demo-tools").hidden = runMode !== "demo";
  report.hidden = !visible;
  const mode = document.querySelector("#mode");
  mode.hidden = !runMode;
  mode.textContent = (runMode === "demo" ? "Demo" : gameTitle(runGame)) + (runDebug ? " · Debug" : "");
  debugButton.checked = runDebug;
  debugPanel.hidden = !runDebug;
  document.querySelector("#report").setAttribute("aria-expanded", String(visible));
  demoButton.setAttribute("aria-pressed", String(!visible && runMode === "demo"));
  for (const button of startButtons.slice(1))
    button.setAttribute("aria-pressed", String(!visible && runMode === "game" && (button.dataset.game ?? "") === (runGame ?? "")));
  restartButton.textContent = runMode === "demo" ? "Restart demo…" : "Restart game…";
}
function terminalColumns() {
  const probe = document.createElement("span");
  probe.textContent = "0".repeat(100);
  probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre;min-width:0";
  terminal.append(probe);
  const cellWidth = probe.getBoundingClientRect().width / 100;
  probe.remove();
  // The game's configured window width is the narrowest layout; a thinner browser scrolls sideways instead.
  const minimum = Math.max(20, Math.min(1000, metrics.columns));
  terminal.style.setProperty("--logical-width", `${Math.ceil(minimum * cellWidth)}px`);
  // The scrollbar sits in main's right padding (see --scrollbar-width in style.css).
  terminal.style.setProperty("--scrollbar-width", `${terminal.offsetWidth - terminal.clientWidth}px`);
  const style = getComputedStyle(terminal);
  const width = terminal.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
  return Math.max(minimum, Math.min(1000, Math.floor(width / cellWidth)));
}
/**
 * A click (or Enter) made while a step is running continues the next wait, so clicking ahead isn't lost.
 * Only one is kept, and it is dropped if the step ends anywhere other than a click-to-continue wait.
 */
let continueQueued = false;
let skipRequested = false;
let skipRunning = false;
function queueContinue() {
  continueQueued = true;
  message("Will continue when ready...");
}
function skipText() {
  skipRequested = true;
  continueQueued = false;
  void continueSkipping();
}
async function continueSkipping() {
  if (skipRunning) return;
  skipRunning = true;
  try {
    while (skipRequested && input?.kind === "wait" && !busy) {
      const previousStep = step;
      await submit("");
      if (step === previousStep) {
        skipRequested = false;
        break;
      }
    }
    if (input?.kind !== "wait") skipRequested = false;
  } finally {
    skipRunning = false;
    if (skipRequested && !busy && input?.kind === "wait") void continueSkipping();
  }
}
function runQueuedContinue() {
  if (pendingScreen) return;
  if (skipRequested) { void continueSkipping(); return; }
  const queued = continueQueued;
  continueQueued = false;
  if (busy || input?.kind !== "wait" || input.blocking) return;
  if (queued) void submit("");
  else if (input.timeout == null && !qaMode && !agentConnected) {
    // Let the server run the next step while the player reads, so the click is answered at once.
    void fetch("/api/prefetch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session, client: clientState() }) }).catch(() => {});
  }
}
/** Waits for the settings and the terminal font, which terminal measurements depend on. */
async function terminalReady() {
  await settingsLoaded;
  await document.fonts.load(`${getComputedStyle(terminal).fontSize} "BIZ UD Gothic"`);
  if (!document.fonts.check(`${getComputedStyle(terminal).fontSize} "BIZ UD Gothic"`))
    throw new Error("The bundled terminal font could not be loaded.");
}
/** Clears the run's client state before a new or resumed run is shown. */
function resetRun() {
  automaticWaitActive = false;
  pendingScreen = null;
  midday = null;
  autoAdvance.reset();
  resetAudio();
  lastCommand = "";
  showTimeState(undefined);
  continueQueued = false;
  skipRequested = false;
  encounterRun?.abort();
  pendingEncounters = null;
  hideTooltip();
  busy = true;
  input = null;
  clearTimedWait();
  generation++;
  sprites.clear();
  sourceImages.clear();
  paintedPictures.clear();
  animationClocks.clear();
  animationInterval = undefined;
  lastAnimationRefresh = -Infinity;
  updateControls();
  beginActivity();
  currentScreen = null;
  continuedScreens = [];
  command.value = "";
  showCommandHint();
  currentLine = null;
  void showBackground([]);
  void showIslands([]);
  void showBackgroundMap(null);
  useTooltipSettings(null);
}
async function start(mode, game = runGame, debug = qaMode || debugPreferred()) {
  if (busy) return;
  library.hide();
  runMode = mode;
  runDebug = debug;
  debugLog.textContent = "";
  resetRun();
  try {
    await settingsLoaded;
    runGame = componentSample ? "tw" : mode === "game" && games.some((entry) => entry.id === game) ? game : games[0]?.id ?? null;
    showReport(false);
    message(`Starting ${runName(mode, runGame)}${debug ? " in debug mode" : ""}...`);
    useGameDisplay(runGame);
    showRunInUrl();
    await terminalReady();
    const columns = terminalColumns();
    const snapshot = await api("/api/start", { mode, game: runGame ?? undefined, debug, previousSession: session, columns, display: displaySettings(), client: clientState(),
      ...(componentSample ? { component: componentSample } : {}) });
    activityResponded();
    await render(snapshot, false, true);
    if (runGame) void loadMusicLibrary(runGame);
  }
  catch (error) { message(error.message, true); }
  finally { busy = false; endRequestActivity(); updateControls(); if (input) keyboardNavigation.focusInput(); runQueuedContinue(); }
}
/**
 * Reattaches to a session still running on the server (after a page reload, or when another tab moved it on) by
 * replaying the steps it has shown. Returns false if the session is gone, e.g. expired or the server restarted.
 */
async function resume(id) {
  if (busy) return false;
  library.hide();
  resetRun();
  message("Restoring the current run...");
  let restored = false;
  try {
    await terminalReady();
    const data = await api("/api/resume", { session: id });
    activityResponded();
    runMode = data.mode;
    runGame = data.game ?? games[0]?.id ?? null;
    runDebug = !!data.debug;
    debugLog.textContent = "";
    useGameDisplay(runGame);
    showRunInUrl();
    showReport(false);
    const advance = { start: false, timeout: false, continue: "continue", input: true };
    await renderSteps(data.history.map(({ advance: how, snapshot }, i) =>
      ({ snapshot: { ...snapshot, session: id, audio: undefined }, advanceScreen: i === 0 ? false : advance[how] })), true);
    // The trimmed history may have lost the step that set them.
    await Promise.all([showBackground(data.cbg ?? []), showBackgroundMap(data.cbgMap ?? null), showIslands(data.islands ?? [])]);
    useTooltipSettings(data.tooltip ?? null);
    if (data.audio) useAudioSettings(data.audio);
    if (runGame) void loadMusicLibrary(runGame);
    command.value = data.textbox ?? "";
    showCommandHint();
    step = data.step;
    restored = true;
  } catch (error) {
    if (error.status !== 404) message(`Could not restore the current run: ${error.message}`, true);
  } finally {
    busy = false;
    endRequestActivity();
    updateControls();
    if (input) keyboardNavigation.focusInput();
    if (restored) runQueuedContinue();
  }
  return restored;
}
/** A 409 means a duplicate of this tab continued the run; catch up with it instead of reporting an error. */
function staleTab(error) {
  if (error.status !== 409) return false;
  const id = session;
  // After the caller's finally block has cleared busy.
  setTimeout(() => { void resume(id).then((ok) => { if (ok) message("This run was continued in another tab; caught up with it."); }); });
  return true;
}
function sizeMainSidebar(sidebar) {
  const stats = sidebar.querySelector(".era-stats");
  const right = sidebar.querySelector(".era-main-right");
  if (!stats || !right) return;
  sidebar.style.removeProperty("--player-preferred-height");
  if (getComputedStyle(stats).overflowY !== "auto") return;
  const naturalHeight = right.getBoundingClientRect().height;
  // A content-height cap leaves spare space outside Stats, not in its scroll area.
  const gap = parseFloat(getComputedStyle(sidebar).rowGap);
  const available = sidebar.clientHeight - naturalHeight - gap;
  const extra = available - stats.getBoundingClientRect().height;
  sidebar.style.setProperty("--player-preferred-height", `${naturalHeight + Math.max(0, extra)}px`);
}

const sidebarSizingObservers = new Map();
function syncMainSidebarSizing() {
  const active = new Set(terminal.querySelectorAll(".screen.is-active .era-main-sidebar"));
  for (const [sidebar, observer] of sidebarSizingObservers) {
    if (active.has(sidebar)) continue;
    observer.disconnect();
    sidebarSizingObservers.delete(sidebar);
  }
  for (const sidebar of active) {
    const stats = sidebar.querySelector(".era-stats");
    const player = sidebar.querySelector(".era-player");
    if (!stats || !player) continue;
    if (!sidebarSizingObservers.has(sidebar)) {
      const observer = new ResizeObserver(() => {
        if (sidebar.isConnected) sizeMainSidebar(sidebar);
      });
      observer.observe(sidebar);
      observer.observe(stats);
      observer.observe(player);
      for (const content of [...player.children, ...stats.querySelectorAll(".era-palam-grid")])
        observer.observe(content);
      sidebarSizingObservers.set(sidebar, observer);
    }
    sizeMainSidebar(sidebar);
  }
}

function setupMainSidebar(main) {
  if (main.dataset.closed !== "closed" || main.querySelector(".era-main-sidebar")) return;
  const sidebar = document.createElement("div");
  sidebar.className = "era-main-sidebar";
  const player = main.querySelector(".era-player");
  const management = main.querySelector(".era-actions-panel");
  const stats = main.querySelector(".era-stats");
  if (stats) stats.tabIndex = 0;
  if (player && management) player.append(management);
  const config = main.querySelector(".era-settings button[data-value='809']");
  if (config) {
    const row = document.createElement("div");
    row.className = "era-quicksave-row";
    const button = choice("Quicksave", "quicksave");
    button.classList.add("era-button", "era-button-block", "era-quicksave");
    row.append(button);
    config.after(row);
  }
  for (const selector of [".era-main-left", ".era-main-right"]) {
    const panel = main.querySelector(selector);
    if (panel) sidebar.append(panel);
  }
  main.append(sidebar);
  for (const line of main.querySelectorAll(".era-info-body .era-look > .line:not(.era-marker)"))
    line.title = line.textContent.trim();
}

function syncSceneLines(scene) {
  for (const line of scene.querySelectorAll(".line:not(.era-marker)")) {
    // Keep logical lines for CLEARLINE, including unfinished lines that may receive more text.
    line.hidden = /^\s*◆?\s*$/u.test(line.textContent)
      && !line.querySelector("button, a, img, canvas, svg, input, select, textarea, meter, table, .sprite-clip");
    if (/^\s*◆\S/u.test(line.textContent)) {
      const text = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      for (let node = text.nextNode(); node; node = text.nextNode()) {
        if (!node.nodeValue.trim()) continue;
        node.nodeValue = node.nodeValue.replace(/^(\s*◆)/u, "$1 ");
        break;
      }
    }
  }
}

function mainChatInput(request, host) {
  return !!host && !!activeLlm() && request?.kind === "integer" && !request.singleCharacter && !request.blocking;
}

function routesToCharacter(value, selectedChoice, request, host) {
  return !selectedChoice && mainChatInput(request, host) && value.trim() !== "" && !/^[+-]?\d+$/.test(value.trim());
}

async function submit(value, selectedChoice = null, automatic = false) {
  // Input made while an animation frame is loading is sent once that frame is shown.
  if (expiring) { queuedSubmit = { value, choice: selectedChoice?.dataset.value }; return; }
  if (busy || automaticWaitActive || !input || input.blocking) return;
  if (pendingScreen) {
    if (!automatic) await revealPendingScreen();
    return;
  }

  if (selectedChoice?.matches(".era-quicksave")) {
    await saveMidday();
    return;
  }
  if (componentSample !== "buttons" && value === "2" && terminal.querySelector(".screen.is-active .era-title-continue")) {
    if (continueAvailable) await continueGame();
    return;
  }
  rememberCommand(value, selectedChoice);
  const chat = terminal.querySelector(".screen.is-active .era-main-chat");
  if (routesToCharacter(value, selectedChoice, input, chat)) {
    hideTooltip();
    encounterRun?.abort();
    busy = true;
    beginActivity();
    updateControls();
    let result;
    try {
      result = await sendInlineChat(chat);
      activityResponded();
    } catch (error) {
      message(`Could not chat: ${error.message}`, true);
    } finally {
      busy = false;
      endRequestActivity();
      updateControls();
      if (input) keyboardNavigation.focusInput();
    }
    if (result?.changed) await refreshScreen();
    return;
  }
  const numberFields = [...terminal.querySelectorAll(".screen.is-active .era-setup-number-input")];
  if (numberFields.some((field) => !field.reportValidity())) return;
  const numberEdits = numberFields.filter((field) => field.value !== field.defaultValue)
    .map((field) => String(160000 + Number(field.dataset.control) * 10000 + Number(field.value)));
  hideTooltip();
  encounterRun?.abort();
  busy = true;
  const nameFields = [...terminal.querySelectorAll(".screen.is-active .era-player-name-input")];
  const names = nameFields.some((field) => field.value !== field.defaultValue) ? nameFields.map((field) => field.value) : null;
  const nameFocus = document.activeElement?.matches(".era-player-name-input, .era-setup-number-input") ? {
    label: document.activeElement.getAttribute("aria-label"),
    start: document.activeElement.selectionStart,
    end: document.activeElement.selectionEnd,
  } : null;
  const waiting = input.kind === "wait";
  // Typed input that matches a visible choice highlights that choice too.
  const pending = selectedChoice ?? (value === "" ? null : [...terminal.querySelectorAll(".screen.is-active .choice")]
    .find((button) => button.dataset.value === value) ?? null);
  pending?.classList.add("is-pending");
  message(input.kind === "wait" ? "Continuing..." : input.kind === "mousekey" ? "Sending input..." : `Sending ${JSON.stringify(pending?.textContent.replace(/\s+/g, " ").trim() || value)}...`);
  beginActivity();
  updateControls();
  try {
    for (const edit of numberEdits) {
      const edited = await api("/api/input", { session, step, value: edit, columns: terminalColumns(), display: displaySettings(), client: clientState() });
      await render(edited, false, false, true);
      if (edited.error || edited.status !== "waiting") throw new Error(edited.error?.message ?? "Number update did not return to setup");
    }
    if (names) {
      for (const edit of ["5002", ...names]) {
        const edited = await api("/api/input", { session, step, value: edit, columns: terminalColumns(), display: displaySettings(), client: clientState() });
        await render(edited, false, false, true);
        if (edited.error || edited.status !== "waiting") throw new Error(edited.error?.message ?? "Player name update did not return to setup");
      }
    }
    const snapshot = await api("/api/input", { session, step, value, columns: terminalColumns(), display: displaySettings(), client: clientState() });
    autoAdvance.observeResult(snapshot, automatic);
    activityResponded();
    selectedChoice?.classList.add("is-selected");
    command.value = "";
    // Anything the player sends (typed or clicked) jumps to the newest output.
    if (!await deferScreen(snapshot, waiting ? "continue" : true, automatic))
      await render(snapshot, waiting ? "continue" : true, false, false, true);
  } catch (error) { if (!staleTab(error)) message(error.message, true); }
  finally {
    busy = false;
    pending?.classList.remove("is-pending");
    endRequestActivity();
    updateControls();
    const nameField = nameFocus && terminal.querySelector(`.screen.is-active input[aria-label="${nameFocus.label}"]`);
    if (nameField) {
      nameField.focus({ preventScroll: true });
      nameField.setSelectionRange(nameFocus.start, nameFocus.end);
    } else if (input) keyboardNavigation.focusInput();
    if (skipRequested) void continueSkipping();
    runQueuedContinue();
    void reactToEncounters();
  }
}
/**
 * After the command screen is shown, lets the LLM play the characters in the background: those the player ran into
 * (after the game's own intro for them) may say or do something, then the room is redrawn once to show it; characters
 * who met elsewhere may pass on news about the player; and on a new day, memories are brought up to date. Sending new
 * input cancels it.
 */
async function reactToEncounters() {
  if (qaMode || agentConnected) return;
  if (componentSample) return;
  if (pendingScreen) return;
  const pendingRun = pendingEncounters;
  pendingEncounters = null;
  if (!pendingRun || pendingRun.session !== session || pendingRun.step !== step || busy || !input) return;
  const encounters = encountersEnabled() ? pendingRun.encounters : [];
  const gossip = gossipEnabled() ? pendingRun.gossip : [];
  const memories = memoriesEnabled() ? pendingRun.memories : [];
  if (!encounters.length && !gossip.length && !memories.length) return;
  const controller = new AbortController();
  encounterRun = controller;
  const { session: id, step: at } = pendingRun;
  let changed = false, shown = "";
  const common = { gameId: runGame ?? runMode, gameTitle: gameTitle(runGame), signal: controller.signal,
    onStatus: (text) => { if (!controller.signal.aborted) message(shown = text); } };
  const history = (character) => api("/api/character-history", { session: id, step: at, character });
  try {
    if (encounters.length) changed = await runEncounters({ ...common, encounters, game: {
      history, runTool: (character, name, args) => api("/api/character-tool", { session: id, step: at, character, name, arguments: args }),
    } });
    if (gossip.length) await runGossip({ ...common, gossip, game: {
      history, runTool: (character, name, args) => api("/api/character-tool", { session: id, step: at, character, name, arguments: args, aside: true }),
    } });
    if (memories.length) await runMemories({ ...common, characters: memories, game: {
      history, remember: (character, text, covers) => api("/api/character-memory", { session: id, character, text, covers }),
    } });
  } finally { if (encounterRun === controller) encounterRun = null; }
  if (controller.signal.aborted || session !== id || step !== at) return;
  if (status.textContent === shown) message("");
  if (changed) await refreshScreen();
}
/** Redraws a supported prompt after character actions or script reload. */
async function refreshScreen(notice = "Updating the room...") {
  if (busy || !input || pendingScreen) return false;
  busy = true;
  message(notice);
  beginActivity();
  updateControls();
  try {
    const snapshot = await api("/api/refresh", { session, step });
    activityResponded();
    await render(snapshot, true, false, false, true);
    return snapshot.status === "waiting";
  } catch (error) {
    if (!staleTab(error)) message(error.message, true);
    return false;
  }
  finally {
    busy = false;
    endRequestActivity();
    updateControls();
    if (input) keyboardNavigation.focusInput();
    if (skipRequested) void continueSkipping();
    runQueuedContinue();
  }
}
/** Emuera's MouseButtons values for the left, middle and right buttons (event.button 0, 1, 2). */
const MOUSE_BUTTONS = [0x100000, 0x400000, 0x200000];
/** A pointer position in Emuera client pixels: from the client area's bottom-left, so y is negative. */
function clientPoint(event) {
  const rect = terminal.getBoundingClientRect();
  const scale = imageScale();
  if (event.detail === 0 && event.clientX === 0 && event.clientY === 0) return [0, 0];
  return [Math.round((event.clientX - rect.left - terminal.clientLeft) / scale), Math.round((event.clientY - (rect.top + terminal.clientTop + terminal.clientHeight)) / scale)];
}
/** Answers INPUTMOUSEKEY with RESULT:0-5 (and RESULTS for a string button). */
function submitMouseKey(result, results, button = null) {
  if (input?.kind !== "mousekey") return;
  void submit(JSON.stringify(results === undefined ? { result } : { result, results }), button);
}
function clickToContinue(event) {
  if (input?.kind === "mousekey" && event) {
    if ((!busy || expiring) && !settling()) submitMouseKey([1, MOUSE_BUTTONS[event.button] ?? MOUSE_BUTTONS[0], ...clientPoint(event), -1, 0]);
    return;
  }
  if (busy && !expiring) { if (session) queueContinue(); return; }
  if (input?.kind !== "wait") return;
  void submit("");
}
document.querySelector("#continue-hint").addEventListener("click", () => clickToContinue());
// A click continues unless it was a drag that selected text. Selection state alone can't decide: a double click
// leaves a word selected, and clicks inside an existing selection keep it, so later clicks would never count.
const DRAG_DISTANCE = 4;
let press = null;
terminal.addEventListener("pointerdown", (event) => {
  press = event.button === 0 ? {
    x: event.clientX,
    y: event.clientY,
    // Browsers dispatch no click at all for disabled buttons (every choice while waiting, and those on older
    // screens), so a press and release on the same disabled button counts as a click on the terminal.
    disabled: event.target instanceof Element ? event.target.closest("button:disabled") : null,
  } : null;
});
function dragged(event) {
  return !!press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > DRAG_DISTANCE;
}
// macOS counts clicks at the same spot within the system double-click interval as double/triple clicks, which
// select a word or line. While a click would continue, skip that selection and drop any earlier one.
terminal.addEventListener("mousedown", (event) => {
  if (event.detail > 1 && event.button === 0 && ((busy && !expiring) || input?.kind === "wait")) {
    event.preventDefault();
    getSelection()?.removeAllRanges();
  }
});
terminal.addEventListener("click", (event) => {
  if (event.defaultPrevented) return;
  const label = event.target instanceof Element ? event.target.closest(".screen.is-active .era-map-label") : null;
  const labelled = label && labelButtons.get(label);
  if (labelled) {
    if (!dragged(event) && !labelled.disabled && !settling()) labelled.click();
    return;
  }
  if (event.target instanceof Element) {
    if (event.target.closest("button, a[href]")) return;
    const portrait = event.target.closest(".screen.is-active .era-occupant .era-portrait");
    const occupantLabel = portrait?.closest(".era-occupant").querySelector("button.era-occupant-label");
    if (occupantLabel && !occupantLabel.disabled) {
      if (occupantLabel.getAttribute("aria-pressed") !== "true" && !dragged(event) && !settling())
        occupantLabel.click();
      return;
    }
    const checkbox = event.target.closest(".checkbox-control");
    if (checkbox && !choiceControl(checkbox).disabled) return;
  }
  const selection = getSelection();
  if (selection && !selection.isCollapsed) {
    if (dragged(event)) return;
    if ((busy && !expiring) || input?.kind === "wait") selection.removeAllRanges();
  }
  clickToContinue(event);
});
terminal.addEventListener("pointermove", (event) => selectBackground(backgroundHit(event)));
terminal.addEventListener("pointerleave", () => selectBackground(-1));
terminal.addEventListener("click", (event) => {
  const value = backgroundHit(event);
  if (value < 0 || input?.kind !== "mousekey") return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if ((!busy || expiring) && !settling()) submitMouseKey([1, MOUSE_BUTTONS[event.button] ?? MOUSE_BUTTONS[0], ...clientPoint(event), value, 0]);
}, true);
terminal.addEventListener("contextmenu", (event) => {
  if (event.target instanceof Element && event.target.closest("a[href]")) return;
  event.preventDefault();
  if (input?.kind === "mousekey") {
    if ((!busy || expiring) && !settling()) submitMouseKey([1, MOUSE_BUTTONS[2], ...clientPoint(event), backgroundHit(event), 0]);
  } else if (input?.kind === "wait") skipText();
});
terminal.addEventListener("auxclick", (event) => {
  if (input?.kind === "mousekey" && event.button === 1 && (!busy || expiring) && !settling()) submitMouseKey([1, MOUSE_BUTTONS[1], ...clientPoint(event), backgroundHit(event), 0]);
});
// While INPUTMOUSEKEY waits the wheel is input (one notch of 120 per event, up positive), not scrolling.
terminal.addEventListener("wheel", (event) => {
  if (input?.kind !== "mousekey" || event.ctrlKey || !event.deltaY) return;
  event.preventDefault();
  if ((!busy || expiring) && !settling()) submitMouseKey([2, event.deltaY < 0 ? 120 : -120, ...clientPoint(event)]);
}, { passive: false });
terminal.addEventListener("pointerup", (event) => {
  const pressed = press?.disabled;
  if (!pressed || event.button !== 0 || dragged(event) || !(event.target instanceof Element) || event.target.closest("button:disabled") !== pressed) return;
  clickToContinue(event);
});
// On the map screens a room's number on the map, its label beside it, its legend entry, its "Walk to" entry and
// "You are here" are separate elements for the same room; pointing at (or focusing) one highlights the others.
const roomLinkTarget = "button.choice, [data-room]";
function roomOf(element) { return element.dataset.room ?? element.dataset.value; }
function linkRooms(target) {
  const element = target instanceof Element ? target.closest(roomLinkTarget) : null;
  const scope = element?.closest(".screen.is-active .era-move");
  const value = scope && !element.closest(".era-move-tabs, .era-move-header") ? roomOf(element) : undefined;
  terminal.querySelectorAll(".is-linked").forEach((other) => other.classList.remove("is-linked"));
  if (value === undefined) return;
  const matches = [...scope.querySelectorAll(roomLinkTarget)].filter((other) => roomOf(other) === value && !other.closest(".era-move-tabs, .era-move-header"));
  if (matches.length > 1) matches.forEach((other) => other.classList.add("is-linked"));
}
terminal.addEventListener("pointerover", (event) => linkRooms(event.target));
terminal.addEventListener("pointerleave", () => linkRooms(null));
terminal.addEventListener("focusin", (event) => linkRooms(event.target));
terminal.addEventListener("focusout", (event) => linkRooms(event.relatedTarget));
// Maps print a room's name after its number ("16：Worn-out Hut") one character at a time, outside the button.
// Mark that text as the room's label so it highlights with the room and clicking it presses the number.
const labelButtons = new WeakMap();
function markMapLabels() {
  for (const button of terminal.querySelectorAll(".screen.is-active .era-map-art button.choice:not([data-labelled])")) {
    button.dataset.labelled = "";
    const run = [];
    let started = false;
    for (let node = button.nextElementSibling; node && !node.matches("button"); node = node.nextElementSibling) {
      const text = node.textContent;
      if (!started) {
        if (!/^[：:]$/.test(text)) break;
        started = true;
      } else if (/^[\u2500-\u257f|｜　]$/.test(text) || (text === " " && node.nextElementSibling?.textContent === " ")) break;
      run.push(node);
    }
    while (run.length && /^\s*$/.test(run.at(-1).textContent)) run.pop();
    if (run.length < 2) continue;
    for (const node of run) {
      node.classList.add("era-map-label");
      node.dataset.room = roomOf(button);
      labelButtons.set(node, button);
    }
  }
}
function fitMoveMaps() {
  for (const card of terminal.querySelectorAll(".screen.is-active .era-move-map")) {
    const art = card.querySelector(".era-map-art:not(.is-picture)");
    if (!art || !card.clientWidth || !card.clientHeight) continue;
    const rows = [...art.querySelectorAll(":scope > .line:not(.era-marker)")];
    if (!rows.length) continue;
    const base = parseFloat(getComputedStyle(terminal).fontSize);
    art.style.fontSize = `${base}px`;
    const style = getComputedStyle(card);
    const width = card.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const siblings = [...card.children].filter((child) => child !== art);
    const height = card.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
      - siblings.reduce((total, child) => {
        const css = getComputedStyle(child);
        return total + child.getBoundingClientRect().height + parseFloat(css.marginTop) + parseFloat(css.marginBottom);
      }, 0);
    const textWidth = Math.max(art.getBoundingClientRect().width, art.scrollWidth, ...rows.map((row) => {
      const range = document.createRange();
      range.selectNodeContents(row);
      return range.getBoundingClientRect().width;
    }));
    const textHeight = art.getBoundingClientRect().height;
    if (textWidth && textHeight) {
      // Leave a pixel for rounding and outlines; tiny cards retain readable, scrollable text.
      const scale = Math.min(1, (width - 2) / textWidth, (height - 2) / textHeight);
      art.style.fontSize = `${Math.max(8, Math.floor(base * scale * 100) / 100)}px`;
    }
  }
}
function mapRoomColor(button) {
  const children = [...button.querySelectorAll("*")];
  const colored = children.find((node) => node.style.color && node.textContent.trim());
  const inked = colored ?? children.find((node) => node.textContent.trim());
  const ink = inked ?? button;
  return ink.style.color || button.style.color || getComputedStyle(ink).color;
}
function markMapCleanliness() {
  for (const list of terminal.querySelectorAll(".screen.is-active .era-move-dests, .screen.is-active .era-move-more-list")) {
    const scope = list.closest(".era-move");
    for (const button of list.querySelectorAll("button.choice")) {
      const mapRoom = [...(scope?.querySelectorAll(".era-map-art button.choice") ?? [])]
        .find((candidate) => roomOf(candidate) === roomOf(button));
      const cleanliness = mapRoom?.dataset.tooltip?.match(/Cleanliness: (High|Medium|Low|Garbage Mountain)/)?.[1];
      if (!cleanliness || button.querySelector(".era-move-cleanliness")) continue;
      const marker = document.createElement("span");
      marker.className = `era-move-cleanliness era-move-cleanliness-${cleanliness.toLowerCase().replaceAll(" ", "-")}`;
      marker.textContent = "●";
      marker.setAttribute("aria-hidden", "true");
      button.append(marker);
      describe(button, `Cleanliness: ${cleanliness}`);
    }
  }
}
function organizeMovePlaces() {
  for (const side of terminal.querySelectorAll(".screen.is-active .era-move-side")) {
    const map = side.closest(".era-move")?.querySelector(".era-map-art");
    const mapPlaces = [...(map?.querySelectorAll("button.choice") ?? [])];
    const current = side.querySelector(".era-move-current");
    const currentRoom = current?.dataset.room;
    if (currentRoom !== undefined) {
      const area = Math.floor(Number(currentRoom) / 100) * 100;
      for (const place of mapPlaces) {
        place.dataset.room = String(area + Number(place.dataset.value));
        place.classList.toggle("era-map-current-room", roomOf(place) === currentRoom);
      }
      current.hidden = !mapPlaces.some((place) => roomOf(place) === currentRoom);
    }
    for (const row of side.querySelectorAll("[data-room]")) {
      const mapPlace = mapPlaces.find((candidate) => roomOf(candidate) === roomOf(row));
      const number = row.querySelector(".era-move-num");
      if (mapPlace && number) number.style.setProperty("--era-move-room-color", mapRoomColor(mapPlace));
    }
    const nearby = side.querySelector(".era-move-dests");
    const more = side.querySelector(".era-move-more-list");
    if (!nearby || !more) continue;
    const nearbyList = document.createElement("div");
    nearbyList.className = "era-move-place-list";
    const moreList = document.createElement("div");
    moreList.className = "era-move-place-list";
    for (const button of side.querySelectorAll("button.choice.era-move-nearby, button.choice.era-move-more")) {
      (button.classList.contains("era-move-nearby") ? nearbyList : moreList).append(button);
    }
    moreList.append(...[...moreList.children].sort((a, b) =>
      a.querySelector(".era-move-place-name").textContent.localeCompare(b.querySelector(".era-move-place-name").textContent, "en", { sensitivity: "base" })));
    nearby.replaceChildren(nearbyList);
    more.replaceChildren(moreList);
    nearby.hidden = !nearbyList.childElementCount;
    const nearbyTitle = side.querySelector(".era-move-places-title");
    if (nearbyTitle) nearbyTitle.hidden = nearby.hidden;
    const moreTitle = side.querySelector(".era-move-more-title");
    if (moreTitle) moreTitle.hidden = !moreList.childElementCount;
    side.querySelectorAll(".line").forEach((line) => {
      if (!line.textContent.trim() && !line.querySelector("button")) line.remove();
    });
  }
}
const commandHistory = [];
let commandHistoryIndex = 0;
let commandDraft = "";
const commandHint = document.querySelector("#command-hint");
const commandHintPrefix = document.querySelector("#command-hint-prefix");
function showCommandHint(label = "") {
  updateSendAppearance();
  commandHintPrefix.textContent = label ? command.value : "";
  commandHintPrefix.style.marginLeft = `${-command.scrollLeft}px`;
  commandHint.textContent = label ? ` [${label}]` : "";
}
function rememberCommand(value, selectedChoice) {
  if (value !== "" && input.kind !== "wait" && input.kind !== "mousekey") {
    const button = selectedChoice ?? [...terminal.querySelectorAll(".screen.is-active .choice")]
      .find((button) => button.dataset.value === value);
    const labeledControl = button?.closest(".print-cell") ?? button;
    let label = labeledControl?.textContent.replace(/\s+/g, " ").split(`[${value}]`).join("").trim() ?? "";
    if (label.startsWith("[") && label.endsWith("]")) label = label.slice(1, -1).trim();
    commandHistory.push({ value, label: label === value ? "" : label });
  }
  commandHistoryIndex = commandHistory.length;
  commandDraft = "";
  showCommandHint();
}
command.addEventListener("keydown", (event) => {
  if (touchInput()) return;
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
    || (event.key !== "ArrowUp" && event.key !== "ArrowDown") || !commandHistory.length) return;
  event.preventDefault();
  if (commandHistoryIndex === commandHistory.length) commandDraft = command.value;
  commandHistoryIndex = Math.max(0, Math.min(commandHistory.length, commandHistoryIndex + (event.key === "ArrowUp" ? -1 : 1)));
  const entry = commandHistory[commandHistoryIndex];
  command.value = entry ? entry.value : commandDraft;
  command.setSelectionRange(command.value.length, command.value.length);
  showCommandHint(entry?.label);
});
command.addEventListener("scroll", () => {
  commandHintPrefix.style.marginLeft = `${-command.scrollLeft}px`;
});
document.querySelector("#input-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (command.value === "" && settling()) return;
  void submit(command.value);
});
function submitCharacter() {
  if ((busy && !expiring) || !input?.singleCharacter || !command.value) return;
  const first = Array.from(command.value)[0];
  if (input.kind === "integer" && !/^[0-9]$/.test(first)) return;
  void submit(first);
}
command.addEventListener("input", (event) => {
  commandHistoryIndex = commandHistory.length;
  commandDraft = command.value;
  showCommandHint();
  if (!event.isComposing) submitCharacter();
});
command.addEventListener("compositionend", submitCharacter);
document.addEventListener("keydown", (event) => {
  if (document.body.classList.contains("is-home")) return;
  if (busy && !expiring && session && event.key === "Enter" && !event.repeat && !event.isComposing && !event.defaultPrevented
    && !(event.target instanceof Element && event.target.closest("input:not(#command), textarea, select, button, a[href], .menu, dialog"))) {
    event.preventDefault();
    queueContinue();
    return;
  }
  if (input?.kind === "mousekey" && !event.defaultPrevented && !event.isComposing && !event.metaKey && !event.ctrlKey
    && !["Shift", "Control", "Alt", "Meta", "Tab"].includes(event.key) && event.keyCode
    && !(event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false']), .menu, dialog"))
    && !((event.key === "Enter" || event.key === " ") && event.target instanceof Element && event.target.closest("button, a[href]"))) {
    // RESULT:1 is the Windows key code (keyCode); RESULT:2 adds Shift 0x10000 and Alt 0x40000.
    event.preventDefault();
    if ((!busy || expiring) && !settling()) submitMouseKey([3, event.keyCode, event.keyCode | (event.shiftKey ? 0x10000 : 0) | (event.altKey ? 0x40000 : 0)]);
    return;
  }
  if ((busy && !expiring) || !input || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target;
  if (target !== command && target instanceof Element && target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false']), .menu, dialog")) return;
  if (event.repeat && input.singleCharacter) {
    event.preventDefault();
    return;
  }
  if (target === command) return;
  if ((event.key === "Enter" || event.key === " ") && target instanceof Element && target.closest("button, a[href]")) return;
  if (event.key === "Enter") {
    event.preventDefault();
    if (command.value === "" && settling()) return;
    void submit(command.value);
  } else if (Array.from(event.key).length === 1) {
    event.preventDefault();
    command.focus({ preventScroll: true });
    command.setRangeText(event.key, command.selectionStart, command.selectionEnd, "end");
    command.dispatchEvent(new Event("input", { bubbles: true }));
  } else if (["Backspace", "Delete", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
    command.focus({ preventScroll: true });
  }
});
const menuToggle = document.querySelector("#menu-toggle");
const menuPanel = document.querySelector("#menu-panel");
function positionMenu() {
  const top = Math.min(menuToggle.getBoundingClientRect().bottom + 6, window.innerHeight - 48);
  menuPanel.style.setProperty("--menu-top", `${Math.max(8, top)}px`);
}
function setMenu(open, { restoreFocus = false } = {}) {
  positionMenu();
  menuPanel.hidden = !open;
  menuToggle.setAttribute("aria-expanded", String(open));
  if (open) menuPanel.querySelector("button")?.focus({ preventScroll: true });
  else if (restoreFocus) menuToggle.focus({ preventScroll: true });
}
window.addEventListener("resize", () => {
  if (!menuPanel.hidden) positionMenu();
});
menuToggle.addEventListener("click", () => setMenu(menuPanel.hidden));
// Choosing an action closes the menu; the font slider keeps it open so it can be dragged.
menuPanel.addEventListener("click", (event) => { if (event.target.closest("button, a[href]")) setMenu(false); });
document.addEventListener("pointerdown", (event) => {
  if (!menuPanel.hidden && !event.target.closest(".menu")) setMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !menuPanel.hidden) {
    event.preventDefault();
    event.stopImmediatePropagation();
    setMenu(false, { restoreFocus: true });
  }
}, true);
const confirmation = document.querySelector("#confirm");
/** Asks with the confirmation dialog; resolves true only if the action button was chosen. */
function confirmAction(title, text, action) {
  confirmation.querySelector("#confirm-title").textContent = title;
  confirmation.querySelector("#confirm-text").textContent = text;
  confirmation.querySelector("#confirm-ok").textContent = action;
  confirmation.returnValue = "";
  confirmation.showModal();
  return new Promise((resolve) => {
    confirmation.addEventListener("close", () => {
      resolve(confirmation.returnValue === "ok");
      if (input) command.focus({ preventScroll: true });
    }, { once: true });
  });
}
// A click on the backdrop (outside the dialog box) cancels.
confirmation.addEventListener("click", (event) => { if (event.target === confirmation) confirmation.close(); });
// Escape cancels natively, but some embedded browsers (VS Code's) swallow it before the dialog sees it.
confirmation.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  event.preventDefault();
  confirmation.close();
});
function runName(mode, game) { return mode === "demo" ? "the conformance demo" : gameTitle(game); }
/** Starting a run discards one in progress, so that is confirmed first. */
async function chooseRun(mode, game = games[0]?.id) {
  if (busy) return;
  const active = !!(session && input);
  const same = mode === runMode && (mode === "demo" || game === runGame);
  if (active && same && !report.hidden) { showReport(false); return; }
  if (active && !await confirmAction(same ? `Restart ${runName(mode, game)}?` : `Switch to ${runName(mode, game)}?`,
    `Progress in the current run of ${runName(runMode, runGame)} that has not been saved in the game will be lost.`,
    same ? "Restart" : "Switch")) return;
  void start(mode, game);
}
demoButton.addEventListener("click", () => { void chooseRun("demo"); });
startButtons[1].addEventListener("click", () => { void chooseRun("game", games[0]?.id); });
restartButton.addEventListener("click", () => { void chooseRun(runMode, runGame); });
async function saveMidday() {
  if (busy || !midday?.available) return;
  busy = true;
  updateControls();
  try {
    await api("/api/midday/save", { session, step });
    message("Quicksaved.");
  } catch (error) {
    if (!staleTab(error)) message(`Could not quicksave: ${error.message}`, true);
  } finally { busy = false; updateControls(); }
}
const watchedQuicksaves = new Set();
async function watchQuicksave(id) {
  if (watchedQuicksaves.has(id)) return;
  watchedQuicksaves.add(id);
  try {
    const result = await api("/api/quicksave/status", { session: id });
    if (id === session && result.error) message(`Could not automatically quicksave: ${result.error}`, true);
  } catch (error) {
    if (id === session) message(`Could not check automatic quicksave: ${error.message}`, true);
  } finally { watchedQuicksaves.delete(id); }
}
async function loadMidday() {
  if (busy || !session) return;
  if (!await confirmAction("Quickload?", "Unsaved progress in this run will be lost.", "Load")) return;
  busy = true;
  updateControls();
  let id;
  try {
    const data = await api("/api/midday/load", { session, step });
    id = data.session;
  } catch (error) {
    if (!staleTab(error)) message(`Could not quickload: ${error.message}`, true);
  } finally { busy = false; updateControls(); }
  if (id) await resume(id);
}
async function continueGame() {
  const pending = terminal.querySelector(".screen.is-active .era-title-continue");
  pending?.classList.add("is-pending");
  busy = true;
  beginActivity();
  message("Continuing...");
  updateControls();
  try {
    let result;
    try {
      result = await api("/api/continue", { session, step });
      activityResponded();
      if (result.status && result.status !== "waiting") {
        await render(result, false, true);
        result = null;
      }
    } catch (error) {
      if (!staleTab(error)) message(`Could not continue: ${error.message}`, true);
    } finally { busy = false; endRequestActivity(); updateControls(); }
    if (result) await resume(result.session);
  } finally { pending?.classList.remove("is-pending"); }
}
for (const button of middaySaveButtons) button.addEventListener("click", () => {
  document.querySelector("#controller-menu").close();
  void saveMidday();
});
for (const button of middayLoadButtons) button.addEventListener("click", () => {
  document.querySelector("#controller-menu").close();
  void loadMidday();
});
// Debug mode changes what the game loads ([IF_DEBUG]), so switching it restarts the run.
debugButton.addEventListener("click", async (event) => {
  event.preventDefault();
  if (busy) return;
  const debug = !runDebug;
  if (session && input && !await confirmAction(debug ? "Turn on debug mode?" : "Turn off debug mode?",
    `${runName(runMode, runGame)} restarts${debug ? " in Emuera's debug mode" : ""}. Progress in the current run that has not been saved in the game will be lost.`,
    "Restart")) return;
  localStorage.setItem(DEBUG_KEY, debug ? "1" : "0");
  void start(runMode, runGame, debug);
});
document.querySelector("#debug-clear").addEventListener("click", () => { debugLog.textContent = ""; });
document.querySelector("#debug-minimize").addEventListener("click", (event) => {
  debugLog.hidden = !debugLog.hidden;
  event.currentTarget.setAttribute("aria-expanded", String(!debugLog.hidden));
  event.currentTarget.textContent = debugLog.hidden ? "Expand" : "Minimize";
});
const translateToggle = document.querySelector("#translate-toggle");
const translateState = document.querySelector("#translate-state");
function showTranslation({ state, detail, enabled, supported }) {
  translateToggle.checked = enabled;
  translateToggle.disabled = !supported;
  const labels = { starting: "starting", waiting: "click to download", downloading: `downloading ${detail}`, unavailable: "unavailable" };
  translateState.textContent = !supported ? "(needs Chrome or Edge)" : enabled && labels[state] ? `(${labels[state].trim()})` : "";
  translateToggle.closest("label").title = detail && state !== "downloading" ? `Translate Japanese: ${detail}` : "Translate the game's Japanese text on this device as it is printed";
}
showTranslation(translation.status());
translateToggle.addEventListener("click", () => {
  translation.setEnabled(!translation.enabled());
  translation.translateTree(terminal);
});
const llmConfig = document.querySelector("#llm-config");
const showLlmConfig = setupLlmConfig(llmConfig);
const smallLlmScreen = matchMedia("(max-width: 1280px) and (max-height: 800px)");
function openLlmConfig() {
  if (smallLlmScreen.matches) {
    message("LLM configuration requires a viewport larger than 1280×800.", true);
    return false;
  }
  showLlmConfig();
  return true;
}
smallLlmScreen.addEventListener("change", () => {
  if (smallLlmScreen.matches && llmConfig.open) llmConfig.close();
});
function showLlmState() {
  const llm = activeLlm();
  document.querySelector("#llm-state").textContent = llm ? `(${PROVIDERS[llm.provider].label}: ${llm.model})` : "(not set up)";
}
showLlmState();
document.querySelector("#llm-toggle").addEventListener("click", openLlmConfig);
// The Interaction History chat asks for this when no model is configured yet.
document.addEventListener("era-llm-configure", openLlmConfig);
llmConfig.addEventListener("close", () => {
  showLlmState();
  updateControls();
  document.dispatchEvent(new Event("era-llm-changed"));
});
function showOutputTools({ config, text, translating, error }) {
  if (config) {
    document.querySelector("#clipboard-toggle").checked = config.clipboard;
    document.querySelector("#local-translate-toggle").checked = config.local;
    document.querySelector("#local-translate-configure").disabled = !config.local;
    document.querySelector("#local-translation").hidden = !config.local;
  }
  if (text !== undefined) document.querySelector("#local-translation-text").textContent = text;
  document.querySelector("#local-translation-status").textContent = error ?? (translating ? "Translating..." : "");
  if (error) message(error, true);
}
showOutputTools({ config: outputTools.config() });
document.querySelector("#clipboard-toggle").addEventListener("click", () => {
  outputTools.configure({ clipboard: !outputTools.config().clipboard });
});
const translationConfig = document.querySelector("#translation-config");
const translationFields = translationConfig.querySelector("form").elements;
const translationConfigStatus = document.querySelector("#translation-config-status");
function openTranslationConfig() {
  const config = outputTools.config();
  for (const name of ["provider", "endpoint", "apiKey", "model", "language"]) translationFields[name].value = config[name];
  translationFields.apiKey.placeholder = config.provider === "local" ? "Optional" : "Required";
  translationConfigStatus.textContent = "";
  translationConfig.showModal();
}
translationFields.provider.addEventListener("change", () => {
  const provider = translationFields.provider.value;
  translationFields.endpoint.value = provider === "openrouter"
    ? "https://openrouter.ai/api/v1" : "http://127.0.0.1:1234/v1";
  translationFields.apiKey.value = "";
  translationFields.apiKey.placeholder = provider === "local" ? "Optional" : "Required";
  translationFields.model.value = "";
});
document.querySelector("#local-translate-toggle").addEventListener("click", () => {
  if (!outputTools.config().model.trim()) { showOutputTools({ config: outputTools.config() }); openTranslationConfig(); return; }
  const local = !outputTools.config().local;
  if (local && translation.enabled()) translation.setEnabled(false);
  outputTools.configure({ local });
});
document.querySelector("#local-translate-configure").addEventListener("click", openTranslationConfig);
document.querySelector("#translation-load-models").addEventListener("click", async (event) => {
  event.currentTarget.disabled = true;
  translationConfigStatus.textContent = "Loading models...";
  try {
    const provider = translationFields.provider.value;
    const url = new URL(translationFields.endpoint.value);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("Use an http or https API base URL");
    if (provider === "local" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      throw new Error("Local translation requires a localhost API base URL");
    if (provider === "openrouter" && !translationFields.apiKey.value.trim()) throw new Error("Enter an OpenRouter API key");
    const ids = await listModels({
      provider, endpoint: translationFields.endpoint.value, apiKey: translationFields.apiKey.value.trim(),
    });
    document.querySelector("#translation-models").replaceChildren(...ids.map((id) => Object.assign(document.createElement("option"), { value: id })));
    translationConfigStatus.textContent = ids.length ? `Found ${ids.length} models.` : "The server listed no models.";
  } catch (error) { translationConfigStatus.textContent = `Could not load models: ${error.message}`; }
  finally { document.querySelector("#translation-load-models").disabled = false; }
});
translationConfig.querySelector("form").addEventListener("submit", (event) => {
  if (event.submitter?.value !== "save") return;
  try {
    const provider = translationFields.provider.value;
    const endpoint = translationFields.endpoint.value.trim();
    const url = new URL(endpoint);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("Use an http or https API base URL");
    if (provider === "local" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      throw new Error("Local translation requires a localhost API base URL");
    const apiKey = translationFields.apiKey.value.trim();
    if (provider === "openrouter" && !apiKey) throw new Error("Enter an OpenRouter API key");
    const model = translationFields.model.value.trim(), language = translationFields.language.value.trim();
    if (!model || !language) throw new Error("Choose a translation model and target language");
    outputTools.configure({ provider, endpoint, apiKey, model, language });
  } catch (error) { event.preventDefault(); translationConfigStatus.textContent = error.message; }
});
translationConfig.addEventListener("keydown", (event) => event.stopPropagation());
const settingsPanel = document.querySelector("#settings");
const controllerMenu = setupControllerMenu({
  onY: () => { if (!busy && input && !input.blocking) activateControllerAction(); },
  onX: () => { if (!busy && input && !input.blocking) activateControllerAction(".era-repeat"); },
  restart: () => chooseRun(runMode, runGame),
  library: () => document.querySelector("#library-toggle").click(),
  settings: () => settingsPanel.showModal(),
  canRestart: () => !!session && !busy,
  canExit: typeof globalThis.eraDesktop?.quit === "function",
  exit: async () => {
    if (session && !await confirmAction("Exit Era?", "Progress that has not been saved in the game will be lost.", "Exit")) return;
    await globalThis.eraDesktop.quit();
  },
  onError: (error) => message(`Menu action failed: ${error.message}`, true),
});
document.querySelector("#settings-toggle").addEventListener("click", () => {
  settingsPanel.showModal();
});
document.querySelector("#settings-close").addEventListener("click", () => settingsPanel.close());
document.querySelector("#menu-library").addEventListener("click", () => document.querySelector("#library-toggle").click());
const artDemo = document.querySelector("#art-demo");
const loadArtworkDemo = setupArtworkDemo();
document.querySelector("#art-demo-toggle").addEventListener("click", () => {
  artDemo.showModal();
  loadArtworkDemo();
});
document.querySelector("#art-demo-close").addEventListener("click", () => artDemo.close());
document.querySelector("#settings-form").addEventListener("input", (event) => {
  const { name, value } = event.target;
  if (name === "font" && /["\\;{}<>]/.test(value)) return;
  if (name) updateSetting(name, name === "font" ? value.trim() || undefined : value.toLowerCase());
});
async function resetSettings() {
  const restartDebug = session && input && runDebug;
  if (restartDebug) {
    if (busy) {
      message("Wait for the current command to finish before resetting debug mode.", true);
      return;
    }
    if (!await confirmAction("Reset settings?",
      `${runName(runMode, runGame)} restarts without debug mode. Progress in the current run that has not been saved in the game will be lost.`,
      "Reset and restart")) return;
  }
  localStorage.removeItem(SETTINGS_KEY);
  settings = { ...gameDefaults };
  controllerMenu.reset();
  localStorage.removeItem(AUTO_ADVANCE_KEY);
  autoAdvanceToggle.checked = false;
  autoAdvance.update();
  characterHistory.reset();
  outputTools.configure({ clipboard: false, local: false });
  translation.setEnabled(undefined);
  localStorage.removeItem(DEBUG_KEY);
  debugButton.checked = false;
  if (!restartDebug) {
    runDebug = false;
    debugPanel.hidden = true;
  }
  applySettings(true);
  if (restartDebug) await start(runMode, runGame, false);
}
document.querySelector("#settings-reset").addEventListener("click", () => {
  void resetSettings().catch((error) => message(`Could not reset settings: ${error.message}`, true));
});
document.querySelector("#report").addEventListener("click", async () => {
  if (!report.hidden) {
    showReport(false);
    return;
  }
  try {
    const reportGame = runGame;
    const data = await api(`/api/compatibility${runGame ? `?game=${encodeURIComponent(runGame)}` : ""}`);
    report.replaceChildren();
    const heading = document.createElement("h2");
    heading.textContent = `${gameTitle(runGame)}: compatibility inventory`;
    const summary = document.createElement("p");
    summary.textContent = `${data.scriptFiles} scripts / ${data.functions} functions / ${data.csvTables} CSV tables / ${data.sprites} sprites`;
    const note = document.createElement("p");
    note.textContent = data.note;
    const table = document.createElement("table");
    const header = document.createElement("tr");
    for (const value of ["Unsupported feature", "Occurrences", "Example source locations"]) {
      const cell = document.createElement("th"); cell.textContent = value; header.append(cell);
    }
    table.append(header);
    for (const gap of data.gaps) {
      const row = document.createElement("tr");
      for (const value of [gap.feature, String(gap.count), gap.examples.map((example) => `${example.file}:${example.line}`).join("\n")]) {
        const cell = document.createElement("td"); cell.textContent = value; row.append(cell);
      }
      table.append(row);
    }
    const diagnostics = document.createElement("pre");
    const renderDiagnostics = (element, summary, items) => {
      element.textContent = summary;
      for (const d of items) {
        const line = document.createElement("span");
        if (d.severity === "info") line.className = "diagnostic-info";
        line.textContent = `\n${d.severity === "info" ? "\u2139 " : ""}${d.file}:${d.line}: ${d.message}`;
        element.append(line);
      }
    };
    renderDiagnostics(diagnostics, `Loader diagnostics: ${data.diagnosticCount}`, data.diagnostics);
    const syntaxButton = document.createElement("button");
    syntaxButton.className = "ui-button";
    syntaxButton.textContent = "Check syntax";
    const syntaxResults = document.createElement("pre");
    syntaxResults.setAttribute("role", "status");
    syntaxButton.addEventListener("click", async () => {
      syntaxButton.disabled = true;
      syntaxResults.textContent = "Checking syntax...";
      try {
        const result = await api("/api/compatibility/syntax", reportGame ? { game: reportGame } : {});
        const infos = result.diagnostics.filter((d) => d.severity === "info").length;
        const references = result.references ?? [];
        const summary = `${result.routines} routines / ${result.lines} lines / ${result.diagnostics.length - infos} errors`
          + (infos ? ` / ${infos} info` : "")
          + (references.length ? ` / ${references.length} reference warnings` : "")
          + (result.skippedLines ? ` / ${result.skippedLines} unsupported lines not checked` : "");
        renderDiagnostics(syntaxResults, summary, [
          ...result.diagnostics,
          ...references.map((d) => ({ ...d, message: `Reference: ${d.message}` })),
        ]);
      } catch (error) {
        syntaxResults.textContent = `Syntax check failed: ${error.message}`;
        message(error.message, true);
      } finally { syntaxButton.disabled = false; }
    });
    report.append(heading, summary, note, syntaxButton, syntaxResults, table, diagnostics);
    showReport(true);
    report.scrollIntoView({ block: "start" });
  } catch (error) { message(error.message, true); }
});
const library = createLibrary({
  api, launch: (id) => { void chooseRun("game", id); }, confirmAction,
  gamesChanged: async () => {
    const runtime = await api("/api/runtime");
    games = runtime.games ?? [];
    showGames();
  },
});
document.querySelector("#library-toggle").addEventListener("click", async () => {
  if (busy) return;
  if (session && input && !await confirmAction("Return to your library?",
    "Progress that has not been saved in the game will be lost.", "Return to library")) return;
  try {
    if (session) await api("/api/stop", { session });
    resetAudio();
    clearTimedWait();
    generation++;
    input = null;
    session = null;
    sessionStorage.removeItem(RUN_KEY);
    const url = new URL(location.href);
    url.searchParams.delete("game");
    url.searchParams.delete("demo");
    window.history.replaceState(window.history.state, "", url);
    updateControls();
    await library.show();
    document.querySelector("#installed-tab").focus();
  } catch (error) { message(error.message, true); }
});
// Fresh visits open the library; explicit game links and reloads retain the existing run behavior.
void (async () => {
  await settingsLoaded;
  if (componentSample) {
    await start("demo", "tw", false);
    return;
  }
  const requested = urlRun();
  let saved = savedRun();
  // An address naming a different game than this tab's run (edited or pasted) starts that game instead.
  if (saved && requested && (requested.mode !== saved.mode || (requested.mode === "game" && requested.game !== (saved.game ?? games[0]?.id)))) saved = null;
  if (saved && await resume(saved.session)) return;
  if (!requested && !saved) { await library.show(); return; }
  if (requested?.mode !== "demo" && !games.length) { await library.show(); return; }
  await start(requested?.mode ?? saved?.mode ?? "game", requested?.game ?? saved?.game);
  if (saved && session) message(`The previous run had ended or expired (or the server restarted), so a new run started. ${status.textContent}`);
})();
if (componentSample) window.addEventListener("pagehide", () => {
  if (session) void fetch("/api/stop", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session }), keepalive: true,
  }).catch((error) => console.error("Could not close component preview session:", error));
});
