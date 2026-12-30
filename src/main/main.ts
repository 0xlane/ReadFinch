import { ToolbarHover, toolbarHoverRegions } from "../core/toolbar-hover";
import { MacPanels } from "./macos-panel";
import { readPanelImage } from "./panel-image";
import { isTranslationOnly, requiresApiKey } from "../shared/provider-presets";
import { modelKind } from "../shared/model-capabilities";
import { catalogKey, providerCanServe, supportsImages } from "../shared/models";
import {
  FOLLOW_UP_FILE_BYTES,
  FollowUpSchema,
  followUpMessages,
} from "../shared/follow-up";
import { capturePixels } from "../shared/capture";
import { textPrefix } from "../shared/text";
import { PublicModelDirectory } from "../core/public-model-directory";
import { APP_NAME, APP_ID } from "../shared/brand";
import { OnlineVoiceIdSchema, onlineVoices, speechTag } from "../shared/tts";
import {
  app,
  BrowserWindow,
  ipcMain,
  clipboard,
  screen,
  globalShortcut,
  desktopCapturer,
  nativeImage,
  nativeTheme,
  dialog,
  shell,
  session,
  Menu,
  Notification,
  Tray,
  systemPreferences,
} from "electron";
import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { LocalNotes } from "../core/local-notes";
import { DeviceFile } from "../core/device-file";
import {
  suggestionBinding,
  suggestionMessages,
  parseSuggestions,
  type SuggestedNote,
} from "../core/note-suggestions";
import { sameDraft } from "../shared/draft";
import { CompletionCache } from "../core/completion-cache";
import { providerFetch } from "./provider-network";
import { ConfigStore, readJson, atomicWrite, digest } from "../core/store";
import { listConfigBackups, readConfigBackup } from "../core/config-backups";
import {
  DavSettingsSchema,
  DavSync,
  davIdentity,
  davUrl,
  type DavSettings,
} from "../core/sync";
import {
  complete,
  listModels,
  synthesizeSpeech,
  actionMessages,
  recognizeVision,
  JobGate,
  setProviderTransport,
} from "../core/providers";
import {
  hasAuthHeader,
  missingProviderKey,
  parseHeaders,
} from "../shared/headers";
import {
  createNotebase,
  connectedBook,
  notebaseLabel,
} from "../shared/notebases";
import {
  MAX_SUGGESTIONS,
  noteSourceApp,
  NoteInputSchema,
  mapNoteToBook,
  type NoteInput,
} from "../shared/notes";
import {
  actionLabel,
  getLocale,
  resolveLocale,
  setLocale,
  t,
} from "../shared/i18n";
import { providerName } from "../shared/provider-labels";
import { uniqueName } from "../shared/names";
import {
  canonicalizeBuiltinConfig,
  localizeBuiltinConfig,
  matchingBuiltinOutput,
} from "../shared/action-language";
import {
  resultLanguageName,
  translationTarget,
  withPrimaryLanguage,
} from "../shared/languages";
import { createToolbarEditor } from "../core/toolbar-edits";
import {
  appExclusion,
  toolbarEnabled,
  toolbarInactiveReason,
  toolbarItems,
  type ToolbarMenu,
  type ToolbarSpeech,
  type ToolbarView,
} from "../shared/toolbar";
import {
  toolbarAnchor,
  toolbarWindowLayout,
  toolbarSurfaces,
} from "../core/toolbar-placement";
import {
  basicLanguage,
  detectLanguage,
  detectLanguageWithSource,
  parseDetectedLanguage,
} from "../core/language";
import { jsonContract } from "../shared/action-output";
import { canReplaceWith, validateActionResult } from "../shared/result-text";
import { promptVariables } from "../shared/config";
import { assetsReady, offlineRecognize } from "../core/ocr";
import { SilentOcr } from "../core/silent-ocr";
import {
  OFFLINE_OCR_ID,
  SourceLanguageSchema,
  TargetLanguageSchema,
  mergeConfig,
  shortcutPreview,
  ocrProfiles,
  type Config,
} from "../shared/config";
import { MAX_INPUT_LENGTH } from "../shared/api";
import type {
  Snapshot,
  Selection,
  Capture,
  CaptureMode,
  JobEvent,
  EventMap,
  CallMap,
  Interaction,
  CompletedResult,
  SettingsTab,
  SettingsLocation,
} from "../shared/api";
import {
  planPanel,
  comparisonPanels,
  panelBounds,
  type PanelPlacement,
  type Point,
} from "../core/placement";
import { ShortcutRegistry, ShortcutRepeatGuard } from "../core/shortcuts";
import { shortcutBindings } from "../shared/shortcuts";
import { SelectionService } from "./native";
import { Diagnostics } from "../core/diagnostics";
import { release as osRelease } from "node:os";
import {
  LOGIN_ARG,
  loginEnabled,
  setLoginEnabled,
  startsInTray,
} from "./login-startup";
import { Secrets } from "./secrets";
import { DesktopUpdates } from "./updates";
import { projectLinks, type UpdateState } from "../shared/updates";

const dataArg = process.argv.find((a) => a.startsWith("--data-dir="));
if (dataArg) app.setPath("userData", path.resolve(dataArg.slice(11)));
else app.setPath("userData", path.join(app.getPath("appData"), APP_NAME));
app.setName(APP_NAME);
if (process.platform === "win32") app.setAppUserModelId(APP_ID);
app.commandLine.appendSwitch("enable-features", "GlobalShortcutsPortal");
if (process.platform === "linux") app.setDesktopName(APP_ID + ".desktop");
const root = app.getAppPath();
const resource = app.isPackaged ? process.resourcesPath : root;
const nativeRoot = path.join(resource, "native");
const dataDir = app.getPath("userData");
function providerModelListFile(scope: string) {
  return path.join(dataDir, "provider-model-lists", digest(scope) + ".json");
}
const publicModelDirectory = new PublicModelDirectory(dataDir, (url, init) =>
  session.defaultSession.fetch(url.toString(), init),
);
const store = new ConfigStore(dataDir, canonicalizeBuiltinConfig, () =>
  app.getPreferredSystemLanguages(),
);
const saveToolbarEdit = createToolbarEditor(store, configChanged);
const notesFile = path.join(dataDir, "local-notes.sqlite");
const localNotes = new LocalNotes(notesFile);
let notesReady: Promise<void> | undefined;
const secrets = new Secrets(dataDir);
const diagnostics = new Diagnostics(path.join(dataDir, "logs"));
const native = new SelectionService(nativeRoot, {
  diagnostic: (event) =>
    diagnostics.record({ appVersion: app.getVersion(), ...event }),
});
const macPanels = new MacPanels(nativeRoot);
const jobs = new JobGate();
const resultCache = new CompletionCache();
const updates = new DesktopUpdates((state) => {
  broadcast("update", state);
});
setProviderTransport(providerFetch);
const cachedComplete = resultCache.run.bind(resultCache);
// Cache only an actionable tag. A local fallback should get a fresh
// detection attempt on retry, even if the provider returned HTTP 200.
const cachedDetection: typeof complete = (...args) =>
  cachedComplete(...args, false, parseDetectedLanguage);
let main: BrowserWindow;
let pill: BrowserWindow | undefined;
let toolbarPopup: BrowserWindow | undefined;
let toolbarPopupFrame = "";
let toolbarPopupSignature = "";
let toolbarPopupEpoch = 0;
let toolbarPopupPainted = 0;
let toolbarPopupFocus = false;
let toolbarPopupView: ToolbarView | null = null;
let toolbarSpeech: ToolbarSpeech = { status: "idle" };
let panel: BrowserWindow | undefined;
// Keep an interrupted input in its renderer, including the caret and undo stack.
let suspendedInput: BrowserWindow | undefined;
let overlay: BrowserWindow | undefined;
let tray: Tray | undefined;
const silentOcr = new SilentOcr();
let activeCapture: (Capture & { mode: CaptureMode }) | null = null;
let captureDisplay: Electron.Display | undefined;
let captureBusy = false;
let quitting = false;
let speechOwner:
  { win: BrowserWindow; id: string; controller: AbortController } | undefined;
let settingsLocation: SettingsLocation = { tab: "general", request: 0 };
let toolbarFrame = "";
let toolbarReady = false;
let toolbarBarEpoch = 0;
let toolbarBarPainted = 0;
let toolbarRequested = false;
let toolbarMenu: ToolbarMenu = "none";
const toolbarHover = new ToolbarHover();
let toolbarHoverTimer: ReturnType<typeof setInterval> | undefined;
let toolbarRegions: ReturnType<typeof toolbarHoverRegions> | undefined;
let toolbarTestPointer: Point | undefined;
let toolbarPausedUntil = 0;
let resumeTimer: ReturnType<typeof setTimeout> | undefined;
const toolbarPauseDuration = 60 * 60 * 1000;
const pausePath = path.join(dataDir, "device-toolbar.json");
const pauseFile = new DeviceFile(pausePath, (raw) =>
  z.object({ until: z.number().nonnegative() }).parse(raw),
);
type PanelState = {
  interaction: Interaction;
  inputState?: "blank" | "draft" | "submitted";
  hiddenOnBlur?: boolean;
  lastSuggestions?: PendingSuggestion;
  resultOrder?: number;
  pinned: boolean;
  placedByUser: boolean;
  placement: PanelPlacement;
  frame: string;
  height: number;
  dialog: boolean;
  hadKeyFocus: boolean;
};
const panels = new Map<BrowserWindow, PanelState>();
// Start order is important when a slow pinned window finishes after a newer one.
let resultOrder = 0;
let lastCompletedOrder = 0;
let lastResult: (CompletedResult & { sourceApp: string }) | undefined;
let focusedPanel: BrowserWindow | undefined;
let panelFocusTimer: ReturnType<typeof setInterval> | undefined;
type PendingSuggestion = {
  win: BrowserWindow;
  id: string;
  bindingKey: string;
  controller: AbortController;
  translated: boolean;
  notes: SuggestedNote[];
};
const pendingSuggestions = new Map<BrowserWindow, PendingSuggestion>();
let triggerAnchor: Point = { x: 0, y: 0 };
let captureReturn: BrowserWindow | undefined;
let captureHidden: BrowserWindow[] = [];
const syncFile = new DeviceFile(
  path.join(dataDir, "device-sync.json"),
  (raw) => {
    const value = DavSettingsSchema.parse(raw);
    if (value.enabled) davUrl(value);
    return value;
  },
);
let settings: DavSettings = {
  enabled: false,
  url: "",
  username: "",
  remotePath: "ReadFinch/config.json",
};
let shortcutErrors: Snapshot["shortcutErrors"] = [];
let shortcutRecording = "";
let selectionReadCount = 0;
let shortcutGeneration = 0;
let shortcutTestTarget: "external" | "panel" | "settings" | undefined;
let nextSelectionForTest:
  { value: Selection | undefined; delay: number } | undefined;
const repeatGuard = new ShortcutRepeatGuard();
const shortcutRegistry = new ShortcutRegistry(
  globalShortcut,
  (id) => void dispatchShortcut(id),
  process.platform,
);
let pendingImport:
  ({ token: string } & ReturnType<ConfigStore["previewImport"]>) | undefined;
let importRequest = 0;
function davScope(value: DavSettings) {
  return value.url.replace(/\/+$/, "") + "|" + value.username;
}
function credentialScope(id: string, providers = store.config.providers) {
  const [kind, profileId] = id.split(":");
  if (id === "webdav") return davScope(settings);
  const profile =
    kind === "text" || kind === "headers"
      ? providers.find((p) => p.id === profileId)
      : undefined;
  return profile?.endpoint.replace(/\/+$/, "") ?? "missing";
}
const owners = new Map<
  string,
  { webContentsId: number; kind: JobEvent["kind"] }
>();
async function credentials(provider: { id: string; endpoint: string }) {
  const scope = provider.endpoint.replace(/\/+$/, "");
  const [key, raw] = await Promise.all([
    secrets.get("text:" + provider.id, scope),
    secrets.get("headers:" + provider.id, scope),
  ]);
  return { key, headers: parseHeaders(raw ?? "") };
}
// Windows lets users choose a display language independently of their preferred language list.
let windowsDisplayLanguage: string | undefined;
async function readWindowsDisplayLanguage() {
  if (process.platform !== "win32") return;
  try {
    const { stdout } = await promisify(execFile)(
      path.join(nativeRoot, "bin", "readfinch-selection.exe"),
      ["--display-language"],
      { windowsHide: true, timeout: 2000, maxBuffer: 1024, encoding: "utf8" },
    );
    const tag = stdout.trim();
    if (tag) windowsDisplayLanguage = tag;
  } catch {
    // A missing helper leaves the last known language or Chromium's UI locale available.
  }
}
function interfaceLocale() {
  const language = store.config.appearance.language;
  if (language !== "system") return language;
  const displayLanguage =
    process.platform === "win32"
      ? (windowsDisplayLanguage ?? app.getLocale())
      : undefined;
  return resolveLocale(
    language,
    app.getPreferredSystemLanguages(),
    displayLanguage,
  );
}
function runtimeConfig() {
  return localizeBuiltinConfig(store.config, interfaceLocale());
}
const dav = new DavSync(
  store,
  () => settings,
  () => secrets.get("webdav", davScope(settings)),
);
const windows = new Set<BrowserWindow>();
const safeText = z.string().max(MAX_INPUT_LENGTH);
// Completions and saved results may be longer than an input selection.
const clipboardText = z.string().max(1_000_000);
const jobId = z.string().regex(/^[\w-]{1,100}$/);
function send<K extends keyof EventMap>(
  win: BrowserWindow | undefined,
  key: K,
  value: EventMap[K],
) {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed())
    win.webContents.send("readfinch:" + key, value);
}
function broadcast<K extends keyof EventMap>(key: K, value: EventMap[K]) {
  for (const win of windows) send(win, key, value);
}
async function assetDir() {
  return path.join(resource, app.isPackaged ? "ocr" : "assets/ocr");
}
async function configuredCredentialIds(providers: Config["providers"]) {
  const scopeFor = (id: string) => credentialScope(id, providers);
  const credentialIds: string[] = [];
  for (const id of secrets.ids(scopeFor)) {
    const value = await secrets.get(id, scopeFor(id));
    if (!value) continue;
    if (id.startsWith("headers:")) {
      try {
        if (!hasAuthHeader(new Headers(parseHeaders(value)))) continue;
      } catch {
        // A malformed local header must not prevent opening settings to fix it.
        continue;
      }
    }
    credentialIds.push(id);
  }
  return credentialIds;
}
function configChecks(config: Config, local: Config, ids: string[]) {
  return {
    shortcuts: shortcutPreview(config, process.platform, local),
    missingProviderIds: config.providers
      .filter((p) => p.enabled && missingProviderKey(p, ids))
      .map((p) => p.id),
  };
}
async function snapshot(): Promise<Snapshot> {
  const baseline = await dav.state();
  let lastSync: string | undefined;
  try {
    if (
      baseline.status === "saved" &&
      baseline.accountId === davIdentity(settings).accountId
    )
      lastSync = baseline.lastSync;
  } catch {}
  const credentialIds = await configuredCredentialIds(store.config.providers);
  return {
    permissions: readPermissions(),
    version: app.getVersion(),
    updates: updates.state,
    toolbarPausedUntil,
    toolbarPauseEstimated: pauseFile.unavailable && toolbarPausedUntil > 0,
    interfaceLocale: interfaceLocale(),
    config: runtimeConfig(),
    revision: store.revision,
    credentialIds,
    credentialIssue: secrets.unavailable,
    ocrReady: await assetsReady(await assetDir()),
    platform:
      process.platform +
      (process.env.XDG_SESSION_TYPE === "wayland" ? " / Wayland" : ""),
    nativeStatus: t(native.status),
    nativeState: native.state,
    effectiveTheme: nativeTheme.shouldUseDarkColors ? "dark" : "light",
    shortcutErrors,
    sync: {
      ...settings,
      lastSync,
      historyUnavailable: baseline.status === "unreadable",
      settingsUnavailable: syncFile.unavailable,
      hasPassword:
        !secrets.unavailable &&
        !!(await secrets.get("webdav", davScope(settings))),
    },
    recovery: store.recovery,
  };
}
let permissionsTimer: ReturnType<typeof setInterval> | undefined;
let previousPermissions = "";
function readPermissions(): Snapshot["permissions"] {
  if (process.platform !== "darwin") return null;
  return {
    accessibility: systemPreferences.isTrustedAccessibilityClient(false),
    screen: systemPreferences.getMediaAccessStatus("screen"),
  };
}
function refreshPermissions() {
  const value = readPermissions();
  const key = JSON.stringify(value);
  if (key !== previousPermissions) {
    previousPermissions = key;
    broadcast("permissions", value);
  }
  return value;
}
function requirePermission(permission: "accessibility" | "screen") {
  const value = refreshPermissions();
  if (
    !value ||
    (permission === "accessibility"
      ? value.accessibility
      : value.screen === "granted")
  )
    return true;
  openSettings(permission === "accessibility" ? "general" : "ocr");
  return false;
}
async function configChanged() {
  const bindingKey = panels.size
    ? suggestionBinding(runtimeConfig())?.key
    : undefined;
  for (const [win, run] of pendingSuggestions)
    if (bindingKey !== run.bindingKey) cancelSuggestion(win);
  for (const state of panels.values())
    if (
      state.lastSuggestions &&
      state.lastSuggestions.bindingKey !== bindingKey
    )
      state.lastSuggestions = undefined;
  resultCache.configure(store.config.cache);
  setLocale(interfaceLocale());
  for (const win of BrowserWindow.getAllWindows()) win.setTitle(t("伴读雀"));
  nativeTheme.themeSource = store.config.appearance.theme;
  applyTheme();
  const selection = allowedSelection();
  if (native.current && !selection) native.invalidate();
  else if (
    !selection ||
    !toolbarEnabled(store.config, selection.app, toolbarPausedUntil)
  )
    hideToolbar();
  else if (pill?.isVisible()) {
    if (toolbarMenu === "more")
      toolbarHover.rebase(toolbarPointer(), toolbarRegions);
    updateToolbar();
  }
  registerShortcuts();
  updateTray();
  return publishSnapshot();
}
async function publishSnapshot() {
  const state = await snapshot();
  broadcast("config", state);
  return state;
}
function applyTheme() {
  const effective = nativeTheme.shouldUseDarkColors ? "dark" : "light";
  for (const win of windows)
    if (
      !isToolbarWindow(win) &&
      !panels.has(win) &&
      win !== overlay &&
      !win.isDestroyed()
    )
      win.setBackgroundColor(effective === "dark" ? "#202020" : "#ffffff");
  broadcast("theme", { preference: store.config.appearance.theme, effective });
}
function cancelWindowJobs(win: BrowserWindow | undefined) {
  if (!win || win.isDestroyed()) return;
  const state = panels.get(win);
  if (state) state.lastSuggestions = undefined;
  cancelSuggestion(win);
  for (const [id, owner] of owners)
    if (owner.webContentsId === win.webContents.id) {
      jobs.cancel(id);
      owners.delete(id);
    }
}
function dismissPanel(win = panel, reason: "dismiss" | "blur" = "dismiss") {
  shortcutGeneration++;
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  cancelWindowJobs(win);
  send(win, "hidden", undefined);
  const state = panels.get(win);
  if (state) {
    state.pinned = false;
    state.interaction.pinned = false;
  }
  if (win === panel) win.hide();
  else win.destroy();
  if (state) state.hiddenOnBlur = reason === "blur";
}
function contextError(error: Error, source: "context" | "capture" = "context") {
  const current = currentInputPanel();
  if (current) {
    showInputError(current, { source, message: error.message });
    return;
  }
  openPanel({
    id: randomUUID(),
    source: "empty",
    text: "",
    error: error.message,
  });
}
function trayIcon() {
  const base = path.join(root, "dist/renderer/brand");
  if (process.platform === "darwin") {
    const image = nativeImage.createFromPath(
      path.join(base, "trayTemplate.png"),
    );
    image.setTemplateImage(true);
    return image;
  }
  const name = toolbarInactiveReason(store.config, toolbarPausedUntil)
    ? "tray-paused"
    : "tray";
  return path.join(
    base,
    name + (process.platform === "win32" ? ".ico" : "-24.png"),
  );
}
function updateTray() {
  if (!tray || tray.isDestroyed()) return;
  const inactive = toolbarInactiveReason(store.config, toolbarPausedUntil);
  const description = inactive
    ? t(inactive)
    : native.state === "ready"
      ? t("自动划词已开启")
      : t(native.status);
  tray.setImage(trayIcon());
  tray.setToolTip(`${t("伴读雀")} · ${description}`);
  const menu = Menu.buildFromTemplate([
    {
      label: t("划词工具栏"),
      type: "checkbox",
      checked: !inactive,
      click: () => {
        if (
          toolbarPausedUntil > Date.now() &&
          store.config.selection.automatic
        ) {
          void saveToolbarPause(0).catch((error) =>
            dialog.showErrorBox(t("无法恢复划词工具栏"), error.message),
          );
          return;
        }
        const config = store.config;
        config.selection.automatic = !config.selection.automatic;
        void savePreferences(config, store.revision).catch((error) => {
          updateTray();
          dialog.showErrorBox(t("无法更改划词状态"), error.message);
        });
      },
    },
    {
      label: t("输入翻译"),
      accelerator: store.config.shortcuts.input || undefined,
      click: openInput,
    },
    {
      label: t("打开上次结果"),
      accelerator: store.config.shortcuts.lastResult || undefined,
      click: openLastResult,
    },
    {
      label: t("截图翻译"),
      accelerator: store.config.shortcuts.captureTranslate || undefined,
      click: () =>
        void capture(undefined, "captureTranslate").catch((e) =>
          contextError(e, "capture"),
        ),
    },
    {
      label: t("框选屏幕文字（OCR）"),
      accelerator: store.config.shortcuts.capture || undefined,
      click: () => void capture().catch((e) => contextError(e, "capture")),
    },
    {
      label: t("静默截图 OCR"),
      accelerator: store.config.shortcuts.captureCopy || undefined,
      click: () =>
        void capture(undefined, "captureCopy").catch((e) =>
          contextError(e, "capture"),
        ),
    },
    {
      label: t("读取剪贴板"),
      accelerator: store.config.shortcuts.clipboard || undefined,
      click: () => void openClipboard().catch(contextError),
    },
    {
      label: t("剪贴板翻译"),
      accelerator: store.config.shortcuts.clipboardTranslate || undefined,
      click: () => void openClipboard(true).catch(contextError),
    },
    { type: "separator" },
    {
      label: t("设置…"),
      click: () => {
        openSettings("general");
      },
    },
    {
      id: "launch-at-login",
      label: t("开机自启"),
      type: "checkbox",
      click: (item) => {
        try {
          setLoginEnabled(item.checked);
        } catch (error) {
          dialog.showErrorBox(t("无法更改开机自启"), (error as Error).message);
        }
        updateTray();
      },
    },
    {
      label: t("检查更新"),
      click: () => {
        openSettings("about");
        void updates.service?.check();
      },
    },
    { label: t("关于伴读雀"), click: () => openSettings("about") },
    { label: `${t("伴读雀")} ${app.getVersion()}`, enabled: false },
    { type: "separator" },
    {
      id: "restart-app",
      label: t("重启应用"),
      click: () => {
        if (quitting || updates.state.status === "installing") return;
        if (
          updates.state.status === "downloaded" &&
          (updates.state.installMode === "automatic" ||
            updates.state.installMode === "restart")
        ) {
          // Let the installer relaunch the updated app, without racing it by
          // starting the old executable as the installer replaces its files.
          void updates.service!.install().then((state) => {
            if (state.status !== "installing") openSettings("about");
          });
          return;
        }
        try {
          // Relaunch keeps the original arguments and profile. Portable builds
          // must restart their launcher rather than a temporary extracted exe.
          const launcher = app.isPackaged
            ? process.platform === "win32"
              ? process.env.PORTABLE_EXECUTABLE_FILE
              : process.platform === "linux"
                ? process.env.APPIMAGE
                : undefined
            : undefined;
          app.relaunch(launcher ? { execPath: launcher } : undefined);
          quitting = true;
          app.quit();
        } catch {
          quitting = false;
          dialog.showErrorBox(t("无法重启应用"), t("请退出伴读雀后重新打开。"));
        }
      },
    },
    {
      label: t("退出伴读雀"),
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]);
  const startupItem = menu.getMenuItemById("launch-at-login")!;
  const refreshStartup = () => {
    try {
      startupItem.checked = loginEnabled();
      startupItem.enabled = true;
    } catch {
      startupItem.enabled = false;
    }
  };
  refreshStartup();
  menu.on("menu-will-show", refreshStartup);
  tray.setContextMenu(menu);
}
function createWindow(
  mode: "main" | "panel" | "pill" | "toolbar-menu" | "capture",
  options: Electron.BrowserWindowConstructorOptions = {},
) {
  const nativeMacControls = process.platform === "darwin" && mode === "main";
  const win = new BrowserWindow({
    width: 940,
    height: 740,
    minWidth: 760,
    minHeight: 560,
    show: false,
    frame: nativeMacControls,
    ...(nativeMacControls
      ? {
          titleBarStyle: "hidden" as const,
          trafficLightPosition: { x: 16, y: 15 },
        }
      : {}),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#202020" : "#ffffff",
    title: t("伴读雀"),
    icon: path.join(
      root,
      "dist/renderer",
      process.platform === "win32" ? "icon.ico" : "icon.png",
    ),
    autoHideMenuBar: true,
    ...(process.platform === "darwin" &&
    (mode === "pill" || mode === "toolbar-menu" || mode === "panel")
      ? { type: "panel", acceptFirstMouse: true }
      : {}),
    ...options,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      ...(mode === "toolbar-menu" || mode === "pill"
        ? { backgroundThrottling: false }
        : {}),
    },
  });
  if (mode === "pill" || mode === "toolbar-menu" || mode === "panel")
    macPanels.prepare(win);
  if (
    (mode === "pill" || mode === "toolbar-menu") &&
    process.platform === "darwin"
  ) {
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
  }
  const ownerId = win.webContents.id;
  windows.add(win);
  function releaseSpeech() {
    if (speechOwner?.win === win) {
      speechOwner.controller.abort();
      speechOwner = undefined;
    }
  }
  win.webContents.on("render-process-gone", releaseSpeech);
  win.on("closed", () => {
    releaseSpeech();
    windows.delete(win);
    cancelSuggestion(win);
    for (const [id, owner] of owners)
      if (owner.webContentsId === ownerId) {
        jobs.cancel(id);
        owners.delete(id);
      }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  void win.loadFile(path.join(__dirname, "../renderer/index.html"), {
    query: { mode, uiLanguage: interfaceLocale() },
  });
  return win;
}
function openMain() {
  hideToolbar();
  if (main.isMinimized()) main.restore();
  main.show();
  main.focus();
}
function openSettings(
  tab: SettingsTab = "general",
  target?: SettingsLocation["target"],
  noteId?: string,
  actionId?: string,
  provider?: SettingsLocation["provider"],
  origin?: BrowserWindow,
) {
  shortcutGeneration++;
  // Keep the draft in its renderer. Only a panel that opened setup can return.
  let { setupSessionId } = settingsLocation;
  if (origin !== main) {
    const state = origin && panels.get(origin);
    if (tab === "general" && state?.interaction.excludedApp)
      target = { exclusion: state.interaction.excludedApp.rule };
    setupSessionId =
      (tab === "text" || tab === "ocr" || tab === "tts") &&
      origin === panel &&
      state &&
      !state.pinned &&
      origin?.isVisible()
        ? state.interaction.id
        : undefined;
  }
  settingsLocation = {
    tab,
    target,
    noteId,
    actionId,
    provider,
    setupSessionId,
    request: settingsLocation.request + 1,
  };
  hideToolbar();
  if (panel && !panels.get(panel)?.pinned) dismissPanel();
  openMain();
  send(main, "settings", settingsLocation);
}
function endSetup() {
  const id = settingsLocation.setupSessionId;
  if (id) {
    delete settingsLocation.setupSessionId;
    send(main, "setupEnded", undefined);
  }
  return id;
}
function resumeSetupPanel() {
  const id = endSetup();
  if (!id || !panel || panel.isDestroyed() || panel.isVisible() || captureBusy)
    return;
  const state = panels.get(panel);
  if (!state || state.interaction.id !== id || state.pinned) return;
  focusPanel(panel, state);
}
function focusPanel(win: BrowserWindow, state: PanelState) {
  state.hiddenOnBlur = false;
  macPanels.show(win);
  focusedPanel = win;
  state.hadKeyFocus = win.isFocused();
  watchPanelFocus();
}
function isToolbarWindow(win: BrowserWindow) {
  return win === pill || win === toolbarPopup;
}
function hideToolbarPopup() {
  toolbarPopupSignature = "";
  toolbarPopupPainted = 0;
  toolbarPopupFocus = false;
  toolbarPopupView = null;
  if (toolbarPopup && !toolbarPopup.isDestroyed()) {
    toolbarPopup.hide();
    send(toolbarPopup, "toolbarState", null);
  }
}
function hideToolbar() {
  toolbarRequested = false;
  toolbarSpeech = { status: "idle" };
  hideToolbarPopup();
  stopToolbarHover();
  native.setToolbarBounds();
  if (pill?.isVisible()) pill.hide();
}
function toolbarPointer() {
  return toolbarTestPointer ?? screen.getCursorScreenPoint();
}
function stopToolbarHover() {
  clearInterval(toolbarHoverTimer);
  toolbarHoverTimer = undefined;
  toolbarRegions = undefined;
  toolbarHover.reset();
}
function setToolbarMenu(mode: ToolbarMenu, focus = false) {
  toolbarMenu = mode;
  toolbarPopupFocus = focus && mode !== "none";
  updateToolbar();
  if (toolbarPopupFocus && toolbarPopup?.isVisible()) {
    toolbarPopup.setFocusable(true);
    if (process.platform === "win32") toolbarPopup.setSkipTaskbar(true);
    toolbarPopup.focus();
    toolbarPopupFocus = false;
  }
}
function startToolbarHover() {
  if (toolbarHoverTimer) return;
  toolbarHoverTimer = setInterval(() => {
    if (
      !toolbarRequested ||
      !pill ||
      pill.isDestroyed() ||
      !pill.isVisible() ||
      !native.current ||
      !toolbarRegions
    )
      return;
    const next = toolbarHover.update(
      toolbarPointer(),
      toolbarRegions,
      toolbarMenu,
      performance.now(),
    );
    if (next !== undefined) setToolbarMenu(next);
  }, 25);
  toolbarHoverTimer.unref();
}
function selectionAnchor(selection: Selection) {
  const cursor = screen.getCursorScreenPoint();
  if (process.platform === "darwin") {
    // The AX helper chooses the pointer for mouse selections and the text
    // bounds for distant or keyboard selections, in the same units as Electron.
    const point = { x: Math.round(selection.x), y: Math.round(selection.y) };
    return toolbarAnchor(
      cursor,
      point,
      screen.getDisplayNearestPoint(point).bounds,
      true,
    );
  }
  if (process.platform !== "win32") return cursor;
  const point = screen.screenToDipPoint({ x: selection.x, y: selection.y });
  return toolbarAnchor(
    cursor,
    point,
    screen.getDisplayNearestPoint(point).bounds,
    store.config.selection.toolbarPosition !== "auto",
  );
}
function currentToolbarLayout() {
  const items = toolbarItems(store.config);
  return toolbarWindowLayout(
    triggerAnchor,
    screen.getDisplayNearestPoint(triggerAnchor).workArea,
    items.filter((i) => i.pinned).length,
    items.length,
    toolbarMenu,
    false,
    store.config.selection.toolbarPosition,
  );
}
function updateToolbar(): ToolbarView | null {
  const selection = native.current;
  if (!toolbarRequested || !selection || !pill || pill.isDestroyed())
    return null;
  const layout = currentToolbarLayout();
  const surfaces = toolbarSurfaces(layout);
  toolbarRegions = toolbarHoverRegions(layout);
  native.setToolbarBounds(
    process.platform === "win32"
      ? screen.dipToScreenRect(pill, layout.bounds)
      : layout.bounds,
  );
  const frame = JSON.stringify(surfaces.bar.bounds);
  if (frame !== toolbarFrame) {
    pill.setBounds(surfaces.bar.bounds);
    toolbarFrame = frame;
  }
  const state: ToolbarView = {
    token: selection.token,
    app: selection.app,
    mode: toolbarMenu,
    bar: surfaces.bar.bar,
    speech: toolbarSpeech,
    paintEpoch: toolbarBarEpoch,
  };
  send(pill, "toolbarState", state);
  if (!surfaces.menu || toolbarMenu === "none") {
    hideToolbarPopup();
    return state;
  }
  ensureToolbarPopup();
  const menu = surfaces.menu;
  const menuFrame = JSON.stringify(menu.bounds);
  if (menuFrame !== toolbarPopupFrame) {
    const before = toolbarPopup!.getBounds();
    if (
      before.width !== menu.bounds.width ||
      before.height !== menu.bounds.height
    )
      toolbarPopup!.hide();
    toolbarPopup!.setBounds(menu.bounds);
    toolbarPopupFrame = menuFrame;
  }
  const signature = JSON.stringify([
    selection.token,
    toolbarMenu,
    menuFrame,
    store.revision,
  ]);
  if (signature !== toolbarPopupSignature) {
    toolbarPopupSignature = signature;
    toolbarPopupEpoch++;
    toolbarPopupPainted = 0;
  }
  toolbarPopupView = {
    ...state,
    bar: menu.bar,
    popup: menu.popup,
    paintEpoch: toolbarPopupEpoch,
  };
  send(toolbarPopup, "toolbarState", toolbarPopupView);
  return state;
}
function ensureToolbarPopup() {
  if (toolbarPopup && !toolbarPopup.isDestroyed()) return;
  toolbarPopupFrame = "";
  toolbarPopup = createWindow("toolbar-menu", {
    width: 240,
    height: 240,
    minWidth: 1,
    minHeight: 1,
    resizable: false,
    transparent: true,
    backgroundColor: "#00000000",
    focusable: process.platform === "win32",
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    thickFrame: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
  });
  toolbarPopup.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      setToolbarMenu("none");
    }
  });
  toolbarPopup.on("blur", () => {
    if (toolbarMenu === "disable" && toolbarPopup?.isVisible())
      setToolbarMenu("none");
  });
}
function showPaintedToolbar() {
  if (
    !toolbarRequested ||
    quitting ||
    captureBusy ||
    !native.current ||
    !pill ||
    pill.isDestroyed() ||
    toolbarBarPainted !== toolbarBarEpoch
  )
    return;
  if (!pill.isVisible()) pill.showInactive();
  // A source editor may itself be topmost. Showing an existing HWND does not
  // consistently raise it above that editor after the editor is reactivated.
  if (process.platform === "win32") pill.moveTop();
  startToolbarHover();
  showPaintedToolbarPopup();
}
function showPaintedToolbarPopup() {
  if (
    !toolbarRequested ||
    !pill?.isVisible() ||
    toolbarMenu === "none" ||
    !toolbarPopupView ||
    !toolbarPopup ||
    toolbarPopup.isDestroyed() ||
    toolbarPopupPainted !== toolbarPopupEpoch
  )
    return;
  if (!toolbarPopup.isVisible()) {
    toolbarPopup.showInactive();
    if (process.platform === "win32") toolbarPopup.moveTop();
    // Keep the strip's controls above overlapping transparent shadow margins.
    pill.moveTop();
  }
  if (toolbarPopupFocus) {
    toolbarPopup.setFocusable(true);
    if (process.platform === "win32") toolbarPopup.setSkipTaskbar(true);
    toolbarPopup.focus();
    toolbarPopupFocus = false;
  }
}
function armToolbarResume() {
  clearTimeout(resumeTimer);
  const delay = toolbarPausedUntil - Date.now();
  if (delay <= 0) {
    toolbarPausedUntil = 0;
    return;
  }
  resumeTimer = setTimeout(() => {
    toolbarPausedUntil = 0;
    updateTray();
    void snapshot().then((s) => broadcast("config", s));
  }, delay);
  resumeTimer.unref();
}
async function saveToolbarPause(until: number) {
  try {
    await pauseFile.save({ until });
  } catch (error) {
    // Restore the tray checkmark and publish any preference already saved.
    await configChanged();
    throw error;
  }
  toolbarPausedUntil = until;
  armToolbarResume();
  return configChanged();
}
async function savePreferences(input: unknown, revision: string) {
  const wasEnabled = store.config.selection.automatic;
  const saved = await store.save(input, revision);
  // Only a local off-to-on action overrides this device's timed pause.
  // A failed save, an import or a sync must leave the pause intact.
  if (
    !wasEnabled &&
    saved.selection.automatic &&
    toolbarPausedUntil > Date.now()
  )
    return saveToolbarPause(0);
  return configChanged();
}
function ensureToolbarWindow() {
  if (pill && !pill.isDestroyed()) return;
  const { bounds } = toolbarSurfaces(currentToolbarLayout()).bar;
  toolbarFrame = JSON.stringify(bounds);
  toolbarReady = false;
  pill = createWindow("pill", {
    ...bounds,
    minWidth: 1,
    minHeight: 1,
    resizable: false,
    transparent: true,
    backgroundColor: "#00000000",
    // Show without activating; allow an actual click to activate Chromium.
    // Windows needs the complete press/release sequence to generate a click.
    // The selection snapshot survives activation of either toolbar surface.
    focusable: process.platform === "win32",
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    thickFrame: false,
    maximizable: false,
    fullscreenable: false,
  });
  ensureToolbarPopup();
  if (process.platform === "win32") {
    const win = pill;
    win.hookWindowMessage(0x02e0, () => {
      // Let Windows apply WM_DPICHANGED before checking its suggested size.
      setImmediate(() => {
        if (quitting || !toolbarRequested || win.isDestroyed()) return;
        const desired = toolbarSurfaces(currentToolbarLayout()).bar.bounds;
        const actual = win.getBounds();
        if (
          (["x", "y", "width", "height"] as const).some(
            (key) => Math.abs(desired[key] - actual[key]) > 1,
          )
        ) {
          toolbarFrame = "";
          updateToolbar();
        }
      });
    });
  }
  pill.on("hide", () => {
    hideToolbarPopup();
    stopToolbarHover();
    native.setToolbarBounds();
    toolbarMenu = "none";
    send(pill, "toolbarState", null);
  });
  pill.on("blur", () => {
    if (toolbarMenu === "disable" && pill?.isVisible()) {
      toolbarMenu = "none";
      updateToolbar();
    }
  });
  pill.once("ready-to-show", () => {
    toolbarReady = true;
    showLoadedToolbar();
  });
}
function showLoadedToolbar(): ToolbarView | null {
  if (
    !toolbarReady ||
    !toolbarRequested ||
    quitting ||
    captureBusy ||
    selectionReadCount ||
    !pill ||
    pill.isDestroyed() ||
    !native.current ||
    !toolbarEnabled(store.config, native.current.app, toolbarPausedUntil)
  )
    return null;
  if (process.platform !== "win32") pill.setFocusable(false);
  const state = updateToolbar();
  if (state) showPaintedToolbar();
  return state;
}
function showPill(selection: Selection, anchor = selectionAnchor(selection)) {
  if (quitting || captureBusy || selectionReadCount) return;
  if (!toolbarEnabled(store.config, selection.app, toolbarPausedUntil)) {
    hideToolbar();
    return;
  }
  toolbarHover.reset();
  toolbarSpeech = { status: "idle" };
  toolbarBarEpoch++;
  toolbarBarPainted = 0;
  toolbarRequested = true;
  triggerAnchor = anchor;
  toolbarMenu = "none";
  ensureToolbarWindow();
  showLoadedToolbar();
}
// Pausing the toolbar still allows a manual command. An application exclusion
// also blocks reading the selection or writing a result back to its source.
function allowedSelection() {
  const selection = native.current;
  return selection && !appExclusion(store.config, selection.app)
    ? selection
    : null;
}
function openSelection(
  actionId?: string,
  current?: Selection | null,
  javaBridgeUnavailable = false,
) {
  if (captureBusy) return;
  if (!requirePermission("accessibility")) return;
  if (
    actionId &&
    !store.config.actions.some(
      (action) => action.id === actionId && action.enabled,
    )
  )
    return;
  const s = current === undefined ? native.current : current;
  const rule = s && appExclusion(store.config, s.app);
  if (!s || rule) {
    const issue = {
      excludedApp: s && rule ? { name: s.app, rule } : undefined,
      javaBridgeUnavailable,
    };
    const active = currentInputPanel();
    const source = active?.state.interaction.source;
    if (
      active &&
      (active.state.inputState === "draft" ||
        active.state.inputState === "submitted" ||
        (source !== "empty" && source !== "selection-unavailable"))
    ) {
      showInputError(active, { source: "selection", ...issue });
      return;
    }
    openPanel({
      id: randomUUID(),
      source: "selection-unavailable",
      text: "",
      ...issue,
    });
    return;
  }
  openPanel(
    {
      id: randomUUID(),
      source: "selection",
      text: s.text,
      selection: s,
      actionId,
    },
    screen.getCursorScreenPoint(),
  );
}
function clipboardFallback(clipboardNotice: string): Interaction {
  return {
    id: randomUUID(),
    source: "empty",
    actionId: "translate",
    text: "",
    clipboardNotice,
  };
}
async function clipboardInteraction(): Promise<Interaction> {
  const raw = await clipboard.readText();
  const text = textPrefix(raw, 100000);
  if (text.trim())
    return {
      id: randomUUID(),
      source: "clipboard",
      text,
      clipboardNotice:
        text.length < raw.length
          ? t("剪贴板内容过长，仅保留了开头的部分。")
          : undefined,
    };

  // Prefer plain text when an app also puts a preview image on the clipboard.
  for (const item of await clipboard.read()) {
    const type = (["image/png", "image/jpeg"] as const).find((mime) =>
      item.types.includes(mime),
    );
    if (!type) continue;
    const blob = await item.getType(type);
    if (!blob.size || blob.size > 24_000_000)
      return clipboardFallback(t("图片为空或尺寸过大"));
    try {
      const capture = imageCapture(
        nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer())),
      );
      if (capture.dataUrl.length > 32_000_000)
        return clipboardFallback(t("图片为空或尺寸过大"));
      return { id: randomUUID(), source: "clipboard", text: "", capture };
    } catch {
      return clipboardFallback(t("图片格式或大小无效"));
    }
  }
  return clipboardFallback(t("剪贴板中没有文字或图片。"));
}
function currentInputPanel() {
  const win = panel;
  if (!win || win.isDestroyed()) return;
  const state = panels.get(win);
  if (!state || state.pinned) return;
  if (win.isVisible() || (state.inputState === "draft" && state.hiddenOnBlur))
    return { win, state };
}
function showInputError(
  { win, state }: { win: BrowserWindow; state: PanelState },
  issue: EventMap["inputReadError"] | { source: "capture"; message: string },
) {
  hideToolbar();
  focusPanel(win, state);
  if (issue.source === "capture") send(win, "captureError", issue.message);
  else send(win, "inputReadError", issue);
}
function startInputRead() {
  const generation = ++shortcutGeneration;
  // A slow clipboard or selection lookup can reuse the current window.
  // The first edit supersedes it without sending draft text or every keystroke.
  const current = currentInputPanel();
  if (current?.win.isVisible())
    send(current.win, "inputReadStarted", generation);
  return generation;
}
async function openClipboard(translate = false) {
  if (quitting || captureBusy) return;
  const generation = startInputRead();
  const value = await clipboardInteraction().catch(() =>
    clipboardFallback(t("无法读取剪贴板。")),
  );
  if (generation !== shortcutGeneration || quitting || captureBusy) return;
  // An unsuccessful read must not cancel a translation or replace a draft.
  const current = currentInputPanel();
  if (current && value.source === "empty" && value.clipboardNotice) {
    showInputError(current, {
      source: "clipboard",
      message: value.clipboardNotice,
    });
    return;
  }
  // A truncated or failed read needs review, even for the explicit translate command.
  if (translate && value.source === "clipboard" && !value.clipboardNotice)
    value.actionId = "translate";
  openPanel(value);
}
function openInput() {
  if (quitting || captureBusy) return;
  if (suspendedInput && currentInputPanel()?.state.inputState !== "draft") {
    const previous = panel;
    panel = suspendedInput;
    suspendedInput = undefined;
    if (previous && !panels.get(previous)?.pinned) dismissPanel(previous);
  }
  const current = currentInputPanel();
  if (current?.state.inputState === "draft") {
    shortcutGeneration++;
    hideToolbar();
    focusPanel(current.win, current.state);
    send(current.win, "focusInputDraft", current.state.interaction.id);
    return;
  }
  openPanel({
    id: randomUUID(),
    source: "empty",
    text: "",
    actionId: "translate",
  });
}
function openLastResult() {
  if (quitting || captureBusy) return;
  shortcutGeneration++;
  hideToolbar();
  if (!lastResult) {
    // A press during the first request or while typing must not discard it.
    if (panel && !panel.isDestroyed() && panel.isVisible()) {
      macPanels.show(panel);
      return;
    }
    contextError(new Error(t("本次启动后还没有可恢复的结果。")));
    return;
  }
  for (const [win, state] of panels) {
    if (state.resultOrder !== lastCompletedOrder || win.isDestroyed()) continue;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) continue;
    // Preserve the active follow-up, scroll position, pin and any manual sizing.
    macPanels.show(win);
    focusedPanel = win;
    watchPanelFocus();
    return;
  }
  const { text, sourceApp, card } = lastResult;
  openPanel({
    id: randomUUID(),
    source: "last-result",
    text,
    restored: { sourceApp, card },
  });
}
function openPanel(
  value: Interaction,
  anchor = screen.getCursorScreenPoint(),
  position?: PanelPlacement,
) {
  shortcutGeneration++;
  endSetup();
  // Looking up a completed result or comparing an older pinned card must
  // not replace the reader's unfinished input. Alt+A brings it back.
  const current = currentInputPanel();
  if (
    (value.restored || value.comparison) &&
    current?.state.inputState === "draft"
  ) {
    if (current.win.isVisible()) dismissPanel(current.win, "blur");
    suspendedInput?.destroy();
    suspendedInput = current.win;
    panel = undefined;
  }
  // A pinned result owns its session, jobs and suggestions until explicitly closed.
  if (panel && panels.get(panel)?.pinned) panel = undefined;
  cancelWindowJobs(panel);
  const placement =
    position ??
    planPanel(anchor, screen.getDisplayNearestPoint(anchor).workArea);
  hideToolbar();
  if (!panel || panel.isDestroyed()) {
    const win = createWindow("panel", {
      width: 500,
      height: 320,
      minWidth: 320,
      minHeight: 180,
      skipTaskbar: true,
      alwaysOnTop: true,
      maximizable: false,
      fullscreenable: false,
      transparent: true,
      backgroundColor: "#00000000",
      ...(process.platform === "darwin" ? { minimizable: false } : {}),
    });
    panel = win;
    win.once("ready-to-show", () => deliverPanel(win));
    win.on("focus", () => {
      focusedPanel = win;
    });
    win.on("blur", () => panelFocusChanged(win, false));
    const placedByUser = () => {
      const state = panels.get(win);
      if (state) state.placedByUser = true;
    };
    win.on("will-move", placedByUser);
    win.on("will-resize", placedByUser);
    win.on("close", (event) => {
      if (!quitting) {
        event.preventDefault();
        dismissPanel(win);
      }
    });
    win.on("closed", () => {
      if (panel === win) endSetup();
      if (suspendedInput === win) suspendedInput = undefined;
      panels.delete(win);
      if (focusedPanel === win) focusedPanel = undefined;
      if (panel === win) panel = undefined;
    });
  }
  panels.set(panel, {
    interaction: { ...value, pinned: !!value.pinned },
    resultOrder: value.restored ? lastCompletedOrder : undefined,
    pinned: !!value.pinned,
    placement,
    placedByUser: false,
    frame: "",
    height: 220,
    dialog: false,
    hadKeyFocus: false,
  });
  if (!panel.webContents.isLoadingMainFrame()) deliverPanel(panel);
}
function deliverPanel(win: BrowserWindow) {
  const state = panels.get(win);
  if (!state || win.isDestroyed()) return;
  const bounds = panelBounds(state.placement, state.height);
  state.frame = JSON.stringify(bounds);
  win.setBounds(bounds);
  focusPanel(win, state);
  send(win, "interaction", state.interaction);
}
function watchPanelFocus() {
  if (process.platform !== "darwin" || panelFocusTimer) return;
  // Non-main NSPanel windows do not reliably emit Electron or DOM blur events.
  // Read only our own native key-window state while result windows are visible.
  panelFocusTimer = setInterval(() => {
    let visible = false;
    for (const [win, state] of panels) {
      if (win.isDestroyed() || !win.isVisible()) continue;
      visible = true;
      if (win.isFocused()) {
        state.hadKeyFocus = true;
        focusedPanel = win;
      } else if (state.hadKeyFocus && !captureBusy && !state.dialog) {
        state.hadKeyFocus = false;
        panelFocusChanged(win, false);
      }
    }
    if (!visible) {
      clearInterval(panelFocusTimer);
      panelFocusTimer = undefined;
      focusedPanel = undefined;
    }
  }, 100);
  panelFocusTimer.unref();
}
function panelFocusChanged(win: BrowserWindow, focused: boolean) {
  const state = panels.get(win);
  if (!state || win.isDestroyed()) return;
  if (!focused && process.platform === "darwin" && win.isFocused()) return;
  if (focused) {
    focusedPanel = win;
    watchPanelFocus();
  } else {
    if (focusedPanel === win) focusedPanel = undefined;
    if (
      !quitting &&
      win.isVisible() &&
      !state.pinned &&
      !state.dialog &&
      !captureBusy
    )
      dismissPanel(win, "blur");
  }
}
function registerShortcuts() {
  shortcutErrors = shortcutRegistry.update(shortcutBindings(store.config));
  globalShortcut.setSuspended(!!shortcutRecording);
}
function endShortcutRecording() {
  if (shortcutRecording && process.platform === "darwin" && !main.isDestroyed())
    main.webContents.setIgnoreMenuShortcuts(false);
  shortcutRecording = "";
  globalShortcut.setSuspended(false);
}
async function dispatchShortcut(id: string) {
  if (quitting || captureBusy || shortcutRecording || !repeatGuard.accept(id))
    return;
  const binding = shortcutBindings(store.config).find((item) => item.id === id);
  if (!binding) return;
  if (id === "input") {
    openInput();
    return;
  }
  if (id === "lastResult") {
    openLastResult();
    return;
  }
  if (id === "capture" || id === "captureTranslate" || id === "captureCopy") {
    await capture(undefined, id);
    return;
  }
  if (id === "clipboard" || id === "clipboardTranslate") {
    await openClipboard(id === "clipboardTranslate").catch(contextError);
    return;
  }
  const focused =
    focusedPanel?.isVisible() && focusedPanel.isFocused()
      ? focusedPanel
      : BrowserWindow.getFocusedWindow();
  if (
    shortcutTestTarget === "settings" ||
    (!shortcutTestTarget &&
      focused === main &&
      (process.platform !== "darwin" || app.isActive()))
  )
    return;
  if (
    binding.actionId &&
    (shortcutTestTarget === "panel" ||
      (!shortcutTestTarget && focused && panels.has(focused)))
  ) {
    send(
      shortcutTestTarget === "panel" ? panel : (focused ?? undefined),
      "actionShortcut",
      { actionId: binding.actionId },
    );
    return;
  }
  const generation = startInputRead();
  selectionReadCount++;
  try {
    let selection: Selection | undefined;
    let javaBridgeUnavailable = false;
    if (nextSelectionForTest) {
      const fixture = nextSelectionForTest;
      nextSelectionForTest = undefined;
      await new Promise((resolve) => setTimeout(resolve, fixture.delay));
      selection = fixture.value;
    } else
      selection = await native.readCurrent(() => {
        javaBridgeUnavailable = true;
      });
    if (generation !== shortcutGeneration || captureBusy || quitting) return;
    if (
      !shortcutTestTarget &&
      BrowserWindow.getFocusedWindow() === main &&
      (process.platform !== "darwin" || app.isActive())
    )
      return;
    openSelection(binding.actionId, selection ?? null, javaBridgeUnavailable);
  } catch {
    if (generation === shortcutGeneration && !quitting && !captureBusy)
      openSelection(undefined, null);
  } finally {
    selectionReadCount--;
  }
}
function imageCapture(image: Electron.NativeImage): Capture {
  const size = image.getSize();
  if (image.isEmpty() || size.width * size.height > 60_000_000)
    throw Error(t("图片为空或尺寸过大"));
  return { dataUrl: image.toDataURL(), ...size };
}
function openImage(
  image: Capture,
  source: "capture" | "image" | "clipboard",
  translate = false,
) {
  openPanel({
    id: randomUUID(),
    source,
    text: "",
    capture: image,
    actionId: translate ? "translate" : undefined,
  });
}
function completeCapture(image: Capture, mode: CaptureMode) {
  activeCapture = null;
  // Closing a fullscreen surface can return focus to the previous app.
  // Finish that transition before showing the next panel.
  if (mode !== "captureCopy") restoreAfterCapture(false);
  const finish = () => {
    if (quitting) return;
    if (mode === "captureCopy") {
      restoreAfterCapture();
      void copyCapture(image);
    } else openImage(image, "capture", mode === "captureTranslate");
  };
  if (!overlay) return finish();
  overlay.once("closed", finish);
  overlay.close();
}
async function copyCapture(image: Capture) {
  const outcome = await silentOcr
    .copy(
      async (signal) => {
        const local = ocrProfiles(store.config).find(
          (item) => item.id === OFFLINE_OCR_ID,
        )!;
        const result = await recognizeLocally(
          image.dataUrl,
          signal,
          local.timeoutMs,
        );
        return result.text;
      },
      {
        readText: () => clipboard.readText(),
        has: (format) => clipboard.has(format),
        writeText: (text) => clipboard.writeText(clipboardText.parse(text)),
      },
    )
    .catch(() => "failed");
  if (quitting || outcome === "cancelled" || outcome === "copied") return;
  const body =
    outcome === "changed"
      ? t("剪贴板内容已改变，已保留新内容。")
      : outcome === "empty"
        ? t("没有识别到文字，剪贴板未更改。")
        : t("未能复制识别结果，请尝试普通截图 OCR。");
  if (Notification.isSupported())
    new Notification({ title: t("静默截图 OCR"), body, silent: true }).show();
}
function restoreAfterCapture(cancelled = true) {
  for (const win of captureHidden) {
    if (win.isDestroyed()) continue;
    if (cancelled) {
      if (win !== captureReturn) win.showInactive();
    } else if (win !== main) {
      if (panels.get(win)?.pinned) win.showInactive();
      else dismissPanel(win);
    }
  }
  if (cancelled && captureReturn && !captureReturn.isDestroyed())
    macPanels.show(captureReturn);
  captureReturn = undefined;
  captureHidden = [];
  watchPanelFocus();
}
async function capture(
  requester?: BrowserWindow,
  mode: CaptureMode = "capture",
) {
  if (captureBusy || quitting) return;
  if (!requirePermission("screen")) return;
  silentOcr.cancel();
  shortcutGeneration++;
  captureBusy = true;
  captureHidden = [main, ...panels.keys()].filter(
    (win) => win.isVisible() && !win.isMinimized(),
  );
  captureReturn =
    captureHidden.find((win) => win === requester) ??
    captureHidden.find((win) => win.isFocused()) ??
    (mode === "captureCopy"
      ? undefined
      : panel && captureHidden.includes(panel)
        ? panel
        : captureHidden[0]);
  native.invalidate();
  hideToolbar();
  // Until a crop is accepted the user can still return to the same session.
  for (const win of captureHidden) {
    send(win, "captureError", "");
    win.hide();
  }
  try {
    await new Promise((r) => setTimeout(r, 200));
    if (
      process.platform === "linux" &&
      (process.env.XDG_SESSION_TYPE === "wayland" ||
        process.env.WAYLAND_DISPLAY)
    ) {
      const { stdout } = await promisify(execFile)(
        "python3",
        [path.join(nativeRoot, "linux/portal-capture.py")],
        { timeout: 100000, maxBuffer: 10000 },
      );
      const result = JSON.parse(stdout.trim());
      if (result.cancelled) {
        restoreAfterCapture();
        return;
      }
      if (result.error) throw Error(result.error);
      if (!result.uri?.startsWith("file:"))
        throw Error(t("截图门户未返回本地图片"));
      const image = imageCapture(
        nativeImage.createFromPath(fileURLToPath(result.uri)),
      );
      completeCapture(image, mode);
      return;
    }
    const display = screen.getDisplayNearestPoint(
      screen.getCursorScreenPoint(),
    );
    captureDisplay = display;
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: {
        width: Math.round(display.size.width * display.scaleFactor),
        height: Math.round(display.size.height * display.scaleFactor),
      },
    });
    const source =
      sources.find((s) => s.display_id === String(display.id)) ??
      (sources.length === 1 ? sources[0] : undefined);
    if (!source || source.thumbnail.isEmpty())
      throw Error(t("无法获取屏幕，请检查系统录屏权限"));
    activeCapture = { ...imageCapture(source.thumbnail), mode };
    overlay = createWindow("capture", {
      ...display.bounds,
      // Normal Windows bounds are constrained by the taskbar and thick frame.
      // A native fullscreen surface keeps screen pixels aligned at fractional DPI.
      fullscreen: process.platform !== "darwin",
      enableLargerThanScreen: true,
      thickFrame: false,
      roundedCorners: false,
      hasShadow: false,
      minWidth: 1,
      minHeight: 1,
      resizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: "#000000",
    });
    if (process.platform === "darwin")
      overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    overlay.on("closed", () => {
      overlay = undefined;
      captureBusy = false;
      activeCapture = null;
      captureDisplay = undefined;
      restoreAfterCapture();
    });
  } catch (e) {
    const origin = captureReturn;
    activeCapture = null;
    captureDisplay = undefined;
    restoreAfterCapture();
    const message = t("截图失败。{0}", (e as Error).message);
    if (origin && !origin.isDestroyed()) send(origin, "captureError", message);
    else contextError(new Error(message), "capture");
  } finally {
    if (!overlay) captureBusy = false;
  }
}
function cancelSuggestion(win: BrowserWindow, id?: string) {
  const current = pendingSuggestions.get(win);
  if (!current || (id !== undefined && current.id !== id)) return;
  pendingSuggestions.delete(win);
  current.controller.abort();
  send(win, "noteSuggestions", { id: current.id, notebook: "", items: [] });
}
function publishSuggestions(run: PendingSuggestion) {
  if (
    pendingSuggestions.get(run.win) !== run ||
    !run.translated ||
    !run.notes.length
  )
    return;
  const cfg = runtimeConfig(),
    action = cfg.actions.find((a) => a.id === run.notes[0].note.actionId);
  if (!action) return;
  // A failed regeneration can restore this completed translation. Retain
  // only its published notes, scoped to this panel and its current session.
  const state = panels.get(run.win);
  if (state) state.lastSuggestions = run;
  send(run.win, "noteSuggestions", {
    id: run.id,
    notebook:
      notebaseLabel(cfg, connectedBook(cfg, action)) ?? actionLabel(action),
    needsConnection: !action.noteConnection,
    items: run.notes.map(({ note, summary }) => ({
      term: note.source,
      summary,
      existingId: existingNote(note, cfg),
    })),
  });
}
function startSuggestions(
  win: BrowserWindow,
  cfg: Config,
  input: Parameters<typeof suggestionMessages>[1] & {
    id: string;
    refresh?: boolean;
  },
) {
  const binding = suggestionBinding(cfg);
  if (!binding) return;
  const { action, provider } = binding;
  const sourceApp = noteSourceApp(panels.get(win)?.interaction ?? null);
  const run: PendingSuggestion = {
    win,
    id: input.id,
    bindingKey: binding.key,
    controller: new AbortController(),
    translated: false,
    notes: [],
  };
  pendingSuggestions.set(win, run);
  const signal = run.controller.signal;
  void (async () => {
    const { key, headers } = await credentials(provider);
    signal.throwIfAborted();
    let notes: SuggestedNote[] = [];
    await cachedComplete(
      { ...provider, headers },
      suggestionMessages(action, input, sourceApp),
      key,
      signal,
      () => {},
      input.refresh,
      (raw) => {
        notes = parseSuggestions(
          raw,
          action,
          input,
          sourceApp,
          provider.model,
          true,
        );
      },
    );
    run.notes = notes;
    publishSuggestions(run);
  })().catch(() => {
    // An optional recommendation must never replace a translation with an error.
    if (pendingSuggestions.get(win) === run) cancelSuggestion(win, run.id);
  });
}
async function beginJob(
  win: BrowserWindow,
  id: string,
  kind: JobEvent["kind"],
  operation: (
    signal: AbortSignal,
    emit: (event: Partial<JobEvent>) => void,
  ) => Promise<void | CompletedResult>,
) {
  jobId.parse(id);
  const controller = jobs.begin(id);
  const state = kind === "follow-up" ? undefined : panels.get(win);
  const order = state ? ++resultOrder : 0;
  if (state) state.resultOrder = order;
  if (kind !== "follow-up") cancelSuggestion(win);
  const owner = { webContentsId: win.webContents.id, kind };
  owners.set(id, owner);
  const emit = (event: Partial<JobEvent>) => {
    if (jobs.active(id, controller))
      send(win, "job", { id, kind, status: "streaming", ...event });
  };
  // Paint the first token immediately. Limit subsequent IPC copies of the growing answer.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Partial<JobEvent> | undefined;
  let lastPaint = 0;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (pending) {
      emit(pending);
      pending = undefined;
      lastPaint = Date.now();
    }
  };
  const stream = (event: Partial<JobEvent>) => {
    if (event.text === undefined) {
      emit(event);
      return;
    }
    pending = event;
    const delay = 32 - (Date.now() - lastPaint);
    if (delay <= 0) flush();
    else timer ??= setTimeout(flush, delay);
  };
  void operation(controller.signal, stream)
    .then((completed) => {
      if (
        completed &&
        state &&
        order > lastCompletedOrder &&
        panels.get(win) === state &&
        state.resultOrder === order &&
        !controller.signal.aborted &&
        jobs.active(id, controller) &&
        completed.text.trim() &&
        (!completed.card || completed.card.result.trim())
      ) {
        lastResult = {
          ...completed,
          sourceApp: noteSourceApp(state.interaction),
        };
        lastCompletedOrder = order;
      }
      if (
        state?.lastSuggestions &&
        state.lastSuggestions.id !== id &&
        jobs.active(id, controller)
      )
        state.lastSuggestions = undefined;
      flush();
      emit({ status: "done" });
    })
    .catch((e) => {
      if (panels.has(win)) cancelSuggestion(win, id);
      flush();
      emit({
        status: controller.signal.aborted ? "cancelled" : "error",
        message: (e as Error).message,
      });
    })
    .finally(() => {
      clearTimeout(timer);
      jobs.finish(id, controller);
      if (owners.get(id) === owner) owners.delete(id);
    });
}
async function recognizeLocally(
  dataUrl: string,
  signal: AbortSignal,
  timeoutMs: number,
  progress: (value: number) => void = () => {},
) {
  const image = nativeImage.createFromDataURL(dataUrl);
  const size = image.getSize();
  if (image.isEmpty() || size.width * size.height > 60_000_000)
    throw Error(t("图片尺寸无效"));
  const scaled =
    size.width < 1800
      ? image.resize({ width: Math.min(size.width * 2, 2400), quality: "best" })
      : image;
  return offlineRecognize(
    scaled.toPNG(),
    await assetDir(),
    AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    progress,
  );
}
async function recognize(
  win: BrowserWindow,
  id: string,
  profileId: string,
  source: string | (() => Promise<string>),
  refresh = false,
) {
  const profile = ocrProfiles(store.config).find((p) => p.id === profileId);
  if (!profile) throw Error(t("OCR 服务不存在"));
  if (
    typeof source === "string" &&
    (!/^data:image\/(png|jpeg|webp);base64,/.test(source) ||
      source.length > 32_000_000)
  )
    throw Error(t("图片格式或大小无效"));
  await beginJob(win, id, "ocr", async (signal, emit) => {
    // Rendering the sample takes time. Register the job before it starts
    // so a stopped test cannot send the image after a provider switch.
    const dataUrl = typeof source === "string" ? source : await source();
    signal.throwIfAborted();
    if (profile.kind === "offline") {
      const output = await recognizeLocally(
        dataUrl,
        signal,
        profile.timeoutMs,
        (progress) => emit({ status: "progress", progress }),
      );
      emit({
        status: "streaming",
        text: output.text,
        confidence: output.confidence,
      });
      return { text: output.text };
    } else {
      const { key, headers } = await credentials(profile);
      const text = await recognizeVision(
        { ...profile, headers },
        dataUrl,
        key,
        signal,
        (text) => emit({ text }),
        (...args) => cachedComplete(...args, refresh),
      );
      return { text };
    }
  });
}
async function visionTestImage() {
  const win = new BrowserWindow({
    width: 460,
    height: 160,
    show: false,
    webPreferences: { sandbox: true, offscreen: true },
  });
  try {
    await win.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          '<html><body style="background:white;color:black;font:32px Arial;padding:18px">ReadFinch OCR 123<br>你好，世界！</body></html>',
        ),
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    return (await win.webContents.capturePage()).toDataURL();
  } finally {
    win.destroy();
  }
}
function existingNote(input: NoteInput, config = runtimeConfig()) {
  const action = config.actions.find((a) => a.id === input.actionId);
  if (!action?.noteConnection) return;
  const current = matchingBuiltinOutput(action, input.outputView?.outputSchema);
  if (!current || !connectedBook(config, current)) return;
  try {
    const mapped = mapNoteToBook(config, current, input);
    return localNotes.existingId(mapped);
  } catch {
    // Lookup is optional. A stale mapping or unavailable database must not
    // invalidate a completed translation or interrupt a save or delete.
    return;
  }
}
function notifyNotesChanged() {
  send(main, "notesChanged", undefined);
  for (const win of panels.keys()) send(win, "notesChanged", undefined);
  for (const run of pendingSuggestions.values()) publishSuggestions(run);
}
function noteWriteError(error: unknown) {
  const issue = error as { code?: string; errcode?: number };
  if (issue?.code !== "ERR_SQLITE_ERROR") return error;
  return Error(
    issue.errcode === 5 || issue.errcode === 6
      ? t("本地笔记库正被占用，请稍后重试。")
      : t("无法写入本地笔记库，请检查文件和可用空间后重试。"),
  );
}

async function saveActionNotes(
  inputs: NoteInput[],
  create = false,
  suggestion?: PendingSuggestion,
) {
  await prepareNotes();
  let config = runtimeConfig();
  const revision = store.revision;
  let action = config.actions.find((a) => a.id === inputs[0]?.actionId);
  if (action)
    action = matchingBuiltinOutput(action, inputs[0]?.outputView?.outputSchema);
  if (!action) throw Error(t("指令已变更，请重新运行"));
  if (
    inputs.some(
      (n) =>
        n.actionId !== action!.id ||
        !sameDraft(n.outputView?.outputSchema, action!.outputSchema),
    )
  )
    throw Error(t("指令已变更，请重新运行"));
  const creating = !action.noteConnection;
  if (creating) {
    config = {
      ...config,
      actions: config.actions.map((a) => (a.id === action!.id ? action! : a)),
    };
    if (!create) throw Error(t("请先连接可用的本地笔记库"));
    config = createNotebase(config, action);
    action = config.actions.find((a) => a.id === inputs[0].actionId)!;
  }
  const mapped = inputs.map((n) => mapNoteToBook(config, action!, n));
  let connected = false;
  try {
    let ids: string[];
    if (creating) {
      const write = LocalNotes.saveNewBook(notesFile, mapped, async () => {
        await store.save(config, revision);
        connected = true;
      });
      // Hold other notebook requests until the exclusive lock is released.
      notesReady = write.then(
        () => {},
        () => {},
      );
      ids = await write;
      const key = suggestionBinding(config)?.key;
      if (
        suggestion &&
        key &&
        pendingSuggestions.get(suggestion.win) === suggestion
      )
        suggestion.bindingKey = key;
    } else ids = localNotes.saveMany(mapped);
    notifyNotesChanged();
    return ids;
  } catch (error) {
    throw noteWriteError(error);
  } finally {
    if (connected) await configChanged();
  }
}
async function handle(
  win: BrowserWindow,
  method: keyof CallMap,
  arg: any,
): Promise<unknown> {
  switch (method) {
    case "exportDiagnostics": {
      if (win !== main) throw Error(t("仅设置窗口可导出诊断日志"));
      const result = await dialog.showSaveDialog(main, {
        defaultPath:
          "ReadFinch-diagnostics-" +
          new Date().toISOString().slice(0, 10) +
          ".json",
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (result.canceled || !result.filePath) return false;
      const report = {
        schema: 1,
        generatedAt: new Date().toISOString(),
        environment: {
          appVersion: app.getVersion(),
          electronVersion: process.versions.electron,
          platform: process.platform,
          arch: process.arch,
          osVersion: osRelease(),
          nativeState: native.state,
        },
        ...(await diagnostics.snapshot()),
      };
      await atomicWrite(
        result.filePath,
        JSON.stringify(report, null, 2) + "\n",
      );
      return true;
    }
    case "snapshot":
      return snapshot();
    case "modelDirectory":
      if (win !== main) throw Error(t("提供商不可用"));
      return arg?.refresh === true
        ? publicModelDirectory.refresh()
        : publicModelDirectory.read();
    case "updateCheck":
    case "updateDownload":
    case "updateInstall":
    case "updatePreference": {
      if (win !== main) throw Error(t("仅可从设置窗口管理更新"));
      if (method === "updatePreference")
        return updates.setAutomatic(z.boolean().parse(arg?.automatic));
      if (method === "updateInstall") return updates.service!.install();
      if (method === "updateDownload") return updates.service!.download();
      return updates.service!.check();
    }
    case "openProjectLink": {
      if (win !== main) throw Error(t("仅可从设置窗口打开项目链接"));
      const link = z
        .enum([
          "repository",
          "issues",
          "releases",
          "license",
          "credits",
          "providerDocs",
        ])
        .parse(arg?.link);
      await shell.openExternal(projectLinks[link]);
      return;
    }
    case "setTheme": {
      const theme = z.enum(["light", "dark", "system"]).parse(arg.theme);
      const config = store.config;
      config.appearance.theme = theme;
      await store.save(config, store.revision);
      return configChanged();
    }
    case "setTranslationPreference": {
      if (!panels.has(win)) throw Error(t("仅可从结果窗口更改此设置"));
      const preference = z
        .union([
          z.strictObject({ targetLanguage: TargetLanguageSchema }),
          z.strictObject({ sourceLanguage: SourceLanguageSchema }),
          z.strictObject({ providerId: z.string().min(1).max(100) }),
        ])
        .parse(arg);
      const config = store.config;
      if ("targetLanguage" in preference)
        config.defaults = withPrimaryLanguage(
          config.defaults,
          preference.targetLanguage,
        );
      else if ("sourceLanguage" in preference)
        config.defaults.sourceLanguage = preference.sourceLanguage;
      else {
        const action = config.actions.find((a) => a.id === "translate");
        if (
          !action ||
          !config.providers.some(
            (p) => p.enabled && p.id === preference.providerId,
          )
        )
          throw Error(t("提供商不可用"));
        action.providerId = preference.providerId;
      }
      await store.save(config, store.revision);
      await configChanged();
      return;
    }
    case "settingsOpen":
      return openSettings(
        z
          .enum([
            "general",
            "text",
            "tts",
            "ocr",
            "actions",
            "shortcuts",
            "config",
            "notes",
            "about",
          ])
          .parse(arg.tab),
        arg.tab === "tts" && arg.speechLanguage
          ? {
              speechLanguage: speechTag(
                z.string().max(48).parse(arg.speechLanguage),
              ),
            }
          : undefined,
        arg.tab === "notes"
          ? z
              .string()
              .regex(/^[0-9a-f]{64}$/)
              .optional()
              .parse(arg.noteId)
          : undefined,
        arg.tab === "actions"
          ? z.string().max(100).optional().parse(arg.actionId)
          : undefined,
        arg.tab === "text"
          ? z
              .strictObject({
                id: z.string().min(1).max(100),
                field: z.enum(["key", "model"]).optional(),
              })
              .optional()
              .parse(arg.provider)
          : undefined,
        win,
      );
    case "existingNote": {
      if (!panels.has(win)) throw Error(t("仅可从结果窗口保存笔记"));
      await prepareNotes();
      return existingNote(NoteInputSchema.parse(arg.note)) ?? null;
    }
    case "saveNote": {
      if (!panels.has(win)) throw Error(t("仅可从结果窗口保存笔记"));
      const { note, create } = z
        .strictObject({ note: NoteInputSchema, create: z.boolean().optional() })
        .parse(arg);
      return (await saveActionNotes([note], create))[0];
    }
    case "restoreSuggestions": {
      const run = panels.get(win)?.lastSuggestions;
      if (
        !run ||
        run.id !== jobId.parse(arg.id) ||
        pendingSuggestions.has(win) ||
        suggestionBinding(runtimeConfig())?.key !== run.bindingKey
      )
        return;
      pendingSuggestions.set(win, run);
      publishSuggestions(run);
      return;
    }
    case "saveSuggestions": {
      if (!panels.has(win)) throw Error(t("仅可从结果窗口保存笔记"));
      const { id, indexes, create } = z
        .strictObject({
          id: jobId,
          indexes: z
            .array(
              z
                .number()
                .int()
                .min(0)
                .max(MAX_SUGGESTIONS - 1),
            )
            .min(1)
            .max(MAX_SUGGESTIONS),
          create: z.boolean().optional(),
        })
        .parse(arg);
      const run = pendingSuggestions.get(win);
      if (
        !run?.translated ||
        run.id !== id ||
        suggestionBinding(runtimeConfig())?.key !== run.bindingKey ||
        indexes.some((index) => !run.notes[index])
      )
        throw Error(t("推荐已过期，请重新翻译。"));
      const ids = await saveActionNotes(
        [...new Set(indexes)].map((index) => run.notes[index].note),
        create,
        run,
      );
      return ids;
    }
    case "disableNoteSuggestions": {
      if (!panels.has(win)) throw Error(t("仅可从结果窗口更改此设置"));
      const cfg = store.config;
      cfg.noteSuggestion.enabled = false;
      await store.save(cfg, store.revision);
      await configChanged();
      return;
    }
    case "notesList":
    case "noteGet":
    case "noteDelete": {
      if (win !== main) throw Error(t("仅设置窗口可操作"));
      await prepareNotes();
      if (method === "notesList")
        return localNotes.list(
          z
            .object({
              search: z.string().max(200),
              notebook: z.string().max(80),
              notebaseId: z.string().max(640).optional(),
              offset: z.number().int().nonnegative().max(100000000),
              focusId: z
                .string()
                .regex(/^[0-9a-f]{64}$/)
                .optional(),
            })
            .parse(arg),
        );
      const id = z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .parse(arg.id);
      if (method === "noteGet") return localNotes.get(id);
      try {
        localNotes.delete(id);
      } catch (error) {
        throw noteWriteError(error);
      }
      notifyNotesChanged();
      return;
    }
    case "clearCache":
      if (win !== main) throw Error(t("仅设置窗口可操作"));
      resultCache.clear();
      lastResult = undefined;
      lastCompletedOrder = ++resultOrder;
      return;
    case "settingsTab":
      return settingsLocation.tab;
    case "settingsLocation":
      return settingsLocation;
    case "toolbarState":
      if (win === toolbarPopup) {
        updateToolbar();
        return toolbarPopupView;
      }
      if (win !== pill) return null;
      toolbarReady = true;
      return showLoadedToolbar();
    case "toolbarPainted":
      if (
        win === pill &&
        arg.token === native.current?.token &&
        arg.epoch === toolbarBarEpoch
      ) {
        toolbarBarPainted = arg.epoch;
        showPaintedToolbar();
      }
      if (
        win === toolbarPopup &&
        arg.token === native.current?.token &&
        arg.epoch === toolbarPopupEpoch
      ) {
        toolbarPopupPainted = arg.epoch;
        showPaintedToolbarPopup();
      }
      return;
    case "resumeToolbar":
      if (win !== main) throw Error(t("仅设置窗口可恢复工具栏"));
      return saveToolbarPause(0);
    case "toolbar": {
      const selection = native.current;
      if (
        !isToolbarWindow(win) ||
        !win.isVisible() ||
        !selection ||
        arg?.token !== selection.token
      )
        return;
      switch (arg.type) {
        case "menu": {
          const mode = z.enum(["none", "more", "disable"]).parse(arg.mode);
          toolbarHover.explicit(mode, toolbarPointer());
          setToolbarMenu(mode, arg.focus === true);
          return;
        }
        case "speak":
          // Preserve the user gesture and keep playback in the strip renderer,
          // so collapsing the independent menu does not stop speech.
          if (pill && !pill.isDestroyed())
            await pill.webContents.executeJavaScript(
              `window.dispatchEvent(new CustomEvent("readfinch-toolbar-speech", {detail:${JSON.stringify(selection.token)}}))`,
              true,
            );
          return;
        case "speech-state": {
          if (win !== pill) return;
          const status = z
            .enum(["idle", "loading", "playing", "error"])
            .parse(arg.speech?.status);
          const error =
            status === "error"
              ? z.string().max(2000).parse(arg.speech.error)
              : undefined;
          if (
            toolbarSpeech.status !== status ||
            toolbarSpeech.error !== error
          ) {
            toolbarSpeech = { status, error };
            updateToolbar();
          }
          return;
        }
        case "drag":
          toolbarHover.drag(
            toolbarMenu === "more" && z.boolean().parse(arg.active),
          );
          return;
        case "pin":
        case "step":
        case "move": {
          const key = z.string().max(110).parse(arg.key);
          const token = selection.token;
          if (arg.type === "step")
            return saveToolbarEdit({
              type: "step",
              key,
              token,
              direction: z.enum(["up", "down"]).parse(arg.direction),
            });
          if (arg.type === "pin")
            return saveToolbarEdit({
              type: "pin",
              key,
              token,
              pinned: z.boolean().parse(arg.pinned),
            });
          return saveToolbarEdit({
            type: "move",
            key,
            token,
            over: z.string().max(110).parse(arg.over),
          });
        }
        case "disable": {
          const scope = z.enum(["hour", "app", "global"]).parse(arg.scope);
          if (scope === "hour") {
            await saveToolbarPause(Date.now() + toolbarPauseDuration);
            return;
          }
          const config = store.config;
          if (scope === "global") config.selection.automatic = false;
          else {
            const name = selection.app.trim();
            if (!name || name.toLowerCase() === "unknown")
              throw Error(t("未能识别当前应用"));
            if (
              !config.selection.disabledToolbarApps.some(
                (a) => a.toLowerCase() === name.toLowerCase(),
              )
            )
              config.selection.disabledToolbarApps.push(name);
          }
          await store.save(config, store.revision);
          await configChanged();
          return;
        }
        case "new-action":
          return openSettings("actions", "new-action");
        case "settings":
          return openSettings("general", "toolbar-settings");
        default:
          throw Error(t("未知工具栏操作"));
      }
    }
    case "interactionGet":
      return panels.get(win)?.interaction ?? null;
    case "panelOpen": {
      const source = z
        .enum(["clipboard", "empty", "action-test"])
        .parse(arg.source);
      if (source === "clipboard") return openClipboard();
      return openPanel({
        id: randomUUID(),
        source,
        text: "",
        actionId: arg.actionId ? z.string().parse(arg.actionId) : undefined,
      });
    }
    case "cancelInputRead":
      if (
        win === panel &&
        !panels.get(win)?.pinned &&
        arg.generation === shortcutGeneration
      )
        shortcutGeneration++;
      return;
    case "panelInputState": {
      const state = panels.get(win);
      if (state && state.interaction.id === arg.sessionId)
        state.inputState = z
          .enum(["blank", "draft", "submitted"])
          .parse(arg.state);
      return;
    }
    case "panelFocus": {
      const state = panels.get(win);
      if (state && arg.sessionId === state.interaction.id)
        panelFocusChanged(win, z.boolean().parse(arg.focused));
      return;
    }
    case "panelResize": {
      const state = panels.get(win);
      if (!state || state.placedByUser) return;
      const height = z.number().min(160).max(3000).parse(arg.height);
      state.height = height;
      const bounds = panelBounds(state.placement, height);
      // Ignore duplicate ResizeObserver notifications and Windows DIP rounding.
      const frame = JSON.stringify(bounds);
      if (frame !== state.frame) {
        state.frame = frame;
        win.setBounds(bounds);
      }
      return;
    }
    case "retryCredentials":
      if (win !== main) throw Error(t("仅设置窗口可重新读取本机凭据"));
      if (secrets.unavailable) {
        await loadCredentials();
        await publishSnapshot();
        if (secrets.unavailable)
          throw Error(t("仍然无法读取凭据文件。请检查文件内容和访问权限。"));
      }
      return;
    case "retryShortcuts":
      if (win !== main) throw Error(t("仅设置窗口可重试注册快捷键"));
      registerShortcuts();
      return snapshot();
    case "shortcutRecording": {
      if (win !== main) throw Error(t("仅设置窗口可录制快捷键"));
      const value = z
        .object({ id: z.string().uuid(), active: z.boolean() })
        .parse(arg);
      if (value.active) {
        shortcutRecording = value.id;
        globalShortcut.setSuspended(true);
        if (process.platform === "darwin")
          win.webContents.setIgnoreMenuShortcuts(true);
      } else if (shortcutRecording === value.id) endShortcutRecording();
      return;
    }
    case "saveConfig":
      return savePreferences(arg.config, z.string().parse(arg.revision));
    case "providerHeaders": {
      if (win !== main) throw Error(t("仅设置窗口可编辑请求头"));
      const p = store.config.providers.find(
        (p) => p.id === arg.id && p.endpoint === arg.endpoint,
      );
      if (!p) throw Error(t("服务地址已改变，请重新打开高级选项"));
      const scope = p.endpoint.replace(/\/+$/, "");
      if (arg.value === undefined)
        return (await secrets.get("headers:" + p.id, scope)) ?? "";
      const headers = parseHeaders(z.string().max(16000).parse(arg.value));
      await secrets.set(
        "headers:" + p.id,
        Object.keys(headers).length ? JSON.stringify(headers, null, 2) : "",
        scope,
      );
      await publishSnapshot();
      return arg.value;
    }
    case "duplicateProvider": {
      if (win !== main) throw Error(t("仅设置窗口可复制提供商"));
      const cfg = store.config,
        p = cfg.providers.find((p) => p.id === arg.id);
      const revision = z.string().parse(arg.revision);
      if (!p || revision !== store.revision)
        throw Error(t("配置已更改，请重试"));
      const id = randomUUID(),
        scope = p.endpoint.replace(/\/+$/, "");
      const unique = uniqueName(
        providerName(p).trim(),
        (name) => cfg.providers.some((p) => providerName(p).trim() === name),
        " " + t("副本"),
      );
      cfg.providers.push({ ...p, id, name: unique });
      const copied: string[] = [];
      try {
        for (const kind of ["text:", "headers:"]) {
          const value = await secrets.get(kind + p.id, scope);
          if (value) {
            await secrets.set(kind + id, value, scope);
            copied.push(kind + id);
          }
        }
        await store.save(cfg, revision);
      } catch (error) {
        for (const target of copied) await secrets.set(target, "", scope);
        throw error;
      }
      return { id, snapshot: await configChanged() };
    }
    case "openPermissionSettings": {
      if (win !== main || process.platform !== "darwin")
        throw Error(t("不支持的操作"));
      const permission = z
        .enum(["accessibility", "screen"])
        .parse(arg.permission);
      if (permission === "accessibility")
        systemPreferences.isTrustedAccessibilityClient(true);
      else if (
        systemPreferences.getMediaAccessStatus("screen") === "not-determined"
      ) {
        // Register this app with macOS and show its permission request only after
        // the user explicitly chooses the permission settings action.
        await desktopCapturer
          .getSources({
            types: ["screen"],
            thumbnailSize: { width: 1, height: 1 },
          })
          .catch(() => {});
      }
      await shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?" +
          (permission === "accessibility"
            ? "Privacy_Accessibility"
            : "Privacy_ScreenCapture"),
      );
      refreshPermissions();
      return;
    }
    case "getCredential":
    case "saveCredential":
      if (
        win !== main ||
        !/^text:[\w-]+$/.test(arg.id) ||
        credentialScope(arg.id) === "missing"
      )
        throw Error(t("凭据字段无效"));
      if (
        (method === "getCredential" || arg.expectedScope !== undefined) &&
        arg.expectedScope !== credentialScope(arg.id)
      )
        throw Error(t("服务地址已改变，请重新输入 API Key"));
      if (method === "getCredential")
        return (await secrets.get(arg.id, credentialScope(arg.id))) ?? "";
      await secrets.set(
        z.string().parse(arg.id),
        z.string().parse(arg.value),
        credentialScope(arg.id),
      );
      return publishSnapshot();
    case "compareAction": {
      const input = z
        .strictObject({
          sessionId: z.string().min(1).max(100),
          actionId: z.string().min(1).max(100),
          providerId: z.string().min(1).max(100),
          text: safeText.min(1),
          context: safeText,
          sourceLanguage: SourceLanguageSchema,
          targetLanguage: TargetLanguageSchema,
        })
        .parse(arg);
      const state = panels.get(win);
      if (
        !state ||
        state.interaction.id !== input.sessionId ||
        !win.isVisible()
      )
        throw Error(t("当前结果已失效，请重新运行指令。"));
      const {
        actionId,
        providerId,
        text,
        sourceLanguage,
        targetLanguage,
        context,
      } = input;
      const cfg = runtimeConfig();
      if (!cfg.actions.some((a) => a.id === actionId && a.enabled))
        throw Error(t("指令不存在或已停用"));
      const other = cfg.providers.find((p) => p.id === providerId);
      if (!other?.enabled || !providerCanServe(other, "action:" + actionId))
        throw Error(t("文字服务不存在"));
      const original = win.getBounds();
      const [left, right] = comparisonPanels(
        original,
        screen.getDisplayMatching(original).workArea,
      );
      state.pinned = state.interaction.pinned = true;
      state.placement = left;
      state.placedByUser = false;
      const bounds = panelBounds(left, original.height);
      state.frame = JSON.stringify(bounds);
      win.setBounds(bounds);
      // Only the reviewed text is copied across, never the OCR image, chat or replacement token.
      openPanel(
        {
          id: randomUUID(),
          source: state.interaction.source,
          text,
          actionId,
          pinned: true,
          comparison: {
            providerId,
            context,
            sourceLanguage,
            targetLanguage,
            sourceApp: noteSourceApp(state.interaction),
          },
        },
        original,
        right,
      );
      return;
    }
    case "followUp": {
      const input = FollowUpSchema.parse(arg);
      if (
        panels.get(win)?.interaction.id !== input.sessionId ||
        !win.isVisible()
      )
        throw Error(t("当前结果已失效，请重新运行指令。"));
      const provider = store.config.providers.find(
        (p) => p.id === input.providerId,
      );
      if (
        !provider?.enabled ||
        !provider.model.trim() ||
        !providerCanServe(provider, "default")
      )
        throw Error(t("请选择可用于追问的 AI 提供商。"));
      if (input.images.length && !supportsImages(provider))
        throw Error(t("当前模型不支持图片，请切换到视觉模型。"));
      return beginJob(win, input.id, "follow-up", async (signal, emit) => {
        const { key, headers } = await credentials(provider);
        signal.throwIfAborted();
        await complete(
          { ...provider, headers },
          followUpMessages(input),
          key,
          signal,
          (text, thinking) => emit({ text, thinking }),
        );
      });
    }
    case "runAction": {
      const input = z
        .object({
          id: jobId,
          actionId: z.string(),
          text: safeText.min(1),
          context: safeText,
          sourceLanguage: SourceLanguageSchema,
          targetLanguage: TargetLanguageSchema,
          providerId: z.string().optional(),
          fixedTarget: z.boolean().optional(),
          refresh: z.boolean().optional(),
        })
        .parse(arg);
      const cfg = runtimeConfig();
      const action = cfg.actions.find(
        (a) => a.id === input.actionId && a.enabled,
      );
      if (!action) throw Error(t("指令不存在或已停用"));
      const provider = cfg.providers.find(
        (p) =>
          p.id ===
          (input.providerId ?? action.providerId ?? cfg.defaults.textProfileId),
      );
      if (!provider) throw Error(t("文字服务不存在"));
      if (modelKind(provider) === "speech")
        throw Error(
          t("语音合成模型只能用于在线朗读，请为文本功能选择其他提供商。"),
        );
      if (isTranslationOnly(provider) && action.id !== "translate")
        throw Error(t("纯翻译提供商只能用于翻译"));
      if (!provider.enabled)
        throw Error(t("此 API 提供商已停用，请选择其他模型"));
      return beginJob(win, input.id, "text", async (signal, emit) => {
        let sourceLanguage = input.sourceLanguage;
        if (
          sourceLanguage === "auto" &&
          (action.id === "translate" ||
            /\{\{\s*sourceLanguage\s*\}\}/.test(
              [
                action.prompt,
                action.system,
                ...(action.outputSchema ?? []).map((f) => f.description),
              ].join("\n"),
            ))
        ) {
          const { code, source } = await detectLanguageWithSource(
            cfg,
            input.text,
            signal,
            credentials,
            cachedDetection,
            () => emit({ languageDetection: "pending" }),
          );
          if (code !== "und") sourceLanguage = code;
          emit({
            languageDetection: source,
            detectedLanguage: code === "und" ? undefined : code,
          });
        }
        signal.throwIfAborted();
        const requested = resultLanguageName(input.targetLanguage);
        const targetLanguage =
          action.id === "translate" && !input.fixedTarget
            ? translationTarget(
                sourceLanguage,
                requested,
                cfg.defaults.secondaryLanguage,
              )
            : requested;
        const autoSwitched = targetLanguage !== requested;
        if (action.id === "translate")
          emit({ translation: { targetLanguage, autoSwitched } });
        const { key, headers } = await credentials(provider);
        signal.throwIfAborted();
        if (
          panels.has(win) &&
          !panels.get(win)?.interaction.comparison &&
          action.id === "translate" &&
          (provider.model.trim() || isTranslationOnly(provider)) &&
          (!requiresApiKey(provider) ||
            key ||
            hasAuthHeader(new Headers(headers)))
        )
          startSuggestions(win, cfg, {
            ...input,
            sourceLanguage,
            targetLanguage,
          });
        const variables = {
          text: input.text,
          context: input.context,
          sourceApp: panels.has(win)
            ? noteSourceApp(panels.get(win)?.interaction ?? null)
            : "",
          targetLanguage,
          sourceLanguage,
        };
        const outputContract = action.outputSchema
          ? jsonContract(action.outputSchema, (s) =>
              promptVariables(s, variables),
            )
          : undefined;
        const answer = await cachedComplete(
          {
            ...provider,
            headers,
            outputContract,
            ...(action.id === "translate"
              ? {
                  translation: {
                    text: input.text,
                    sourceLanguage,
                    targetLanguage,
                  },
                }
              : {}),
          },
          actionMessages(action, variables),
          key,
          signal,
          (text, thinking) => emit({ text, thinking }),
          input.refresh,
          (raw) => validateActionResult(raw, action),
        );
        const suggestion = pendingSuggestions.get(win);
        if (suggestion?.id === input.id && answer.trim()) {
          suggestion.translated = true;
          publishSuggestions(suggestion);
        }
        return {
          text: input.text,
          card: {
            action,
            model: provider.model,
            providerId: provider.id,
            context: input.context,
            sourceLanguage: input.sourceLanguage,
            detectedLanguage:
              input.sourceLanguage === "auto" && sourceLanguage !== "auto"
                ? sourceLanguage
                : undefined,
            fixedTarget: action.id === "translate" && !!input.fixedTarget,
            targetLanguage,
            autoSwitched,
            result: answer,
          },
        };
      });
    }
    case "speechBegin": {
      const id = z.uuid().parse(arg.id);
      if (speechOwner) {
        speechOwner.controller.abort();
        send(speechOwner.win, "speechStop", speechOwner.id);
      }
      speechOwner = { win, id, controller: new AbortController() };
      return {
        ...store.config.tts,
        onlineVoices: onlineVoices(
          store.config.tts,
          store.config.providers.find(
            (p) => p.id === store.config.tts.onlineProviderId,
          ),
        ),
      };
    }
    case "speechAudio": {
      const input = z
        .strictObject({
          id: z.uuid(),
          providerId: z.string().min(1).max(100),
          voice: OnlineVoiceIdSchema,
          text: z.string().min(1).max(4096),
          speed: z.number().min(0.25).max(4),
        })
        .parse(arg);
      const owner = speechOwner,
        cfg = store.config;
      if (!owner || owner.win !== win || owner.id !== input.id)
        throw Error(t("朗读已停止"));
      const provider = cfg.providers.find(
        (p) =>
          p.enabled &&
          p.id === cfg.tts.onlineProviderId &&
          p.id === input.providerId &&
          p.model.trim(),
      );
      if (!provider) throw Error(t("请选择可用的在线朗读提供商"));
      const { key, headers } = await credentials(provider);
      owner.controller.signal.throwIfAborted();
      return synthesizeSpeech(
        { ...provider, headers },
        key,
        input.text,
        input.voice,
        input.speed,
        owner.controller.signal,
      );
    }
    case "speechEnd":
      if (speechOwner?.win === win && speechOwner.id === arg.id) {
        speechOwner.controller.abort();
        speechOwner = undefined;
      }
      return;
    case "detectLanguage": {
      const text = safeText.parse(arg.text);
      if (arg.localOnly === true) return basicLanguage(text);
      const pending = new AbortController();
      const cancel = () => pending.abort();
      win.once("hide", cancel);
      win.once("closed", cancel);
      try {
        return await detectLanguage(
          store.config,
          text,
          pending.signal,
          credentials,
          cachedDetection,
        );
      } finally {
        win.off("hide", cancel);
        win.off("closed", cancel);
      }
    }
    case "cancel": {
      const id = jobId.parse(arg.id);
      if (panels.has(win)) cancelSuggestion(win, id);
      const owner = owners.get(id);
      if (owner?.webContentsId === win.webContents.id) {
        jobs.cancel(id);
        owners.delete(id);
        send(win, "job", { id, kind: owner.kind, status: "cancelled" });
      }
      return;
    }
    case "testText": {
      if (win !== main) throw Error(t("提供商不可用"));
      const startedAt = performance.now();
      const p = store.config.providers.find((p) => p.id === arg.profileId);
      if (!p) throw Error(t("服务不存在"));
      if (!p.enabled) throw Error(t("此 API 提供商已停用"));
      const { key, headers } = await credentials(p);
      const probe = { ...p, headers, allowAnonymous: true };
      if (modelKind(p) === "speech") {
        const settings = store.config.tts;
        const choices = onlineVoices(
          { ...settings, onlineProviderId: p.id },
          p,
        );
        const voice =
          (settings.onlineProviderId === p.id
            ? [settings.defaultVoice, ...Object.values(settings.languageVoices)]
            : []
          )
            .find((id) => choices.some((v) => v.id === id))
            ?.slice(4) ||
          choices[0]?.id.slice(4) ||
          "alloy";
        await synthesizeSpeech(
          probe,
          key,
          APP_NAME,
          voice,
          1,
          AbortSignal.timeout(p.timeoutMs),
        );
        return { durationMs: Math.round(performance.now() - startedAt) };
      }
      const targetLanguage = resultLanguageName(
        store.config.defaults.targetLanguage,
      );
      const result = await complete(
        {
          ...probe,
          ...(isTranslationOnly(p)
            ? {
                translation: {
                  text: "Hi",
                  sourceLanguage: "en",
                  targetLanguage,
                },
              }
            : {}),
        },
        [
          {
            role: "user",
            content: `Translate Hi into ${targetLanguage}. Return only the translation.`,
          },
        ],
        key,
        new AbortController().signal,
        () => {},
      );
      if (!result.trim())
        throw Error(t("服务未返回有效内容，请检查模型 ID 和接口兼容性"));
      return { durationMs: Math.round(performance.now() - startedAt) };
    }
    case "cachedModels": {
      if (win !== main) throw Error(t("提供商不可用"));
      const file = providerModelListFile(z.string().parse(arg.scope));
      const data = await readJson<unknown>(file, null).catch(() => null);
      const ids = z.array(z.string().min(1).max(200)).max(2000).safeParse(data);
      return ids.success ? ids.data : null;
    }
    case "listModels": {
      if (win !== main) throw Error(t("提供商不可用"));
      const p = store.config.providers.find((p) => p.id === arg.profileId);
      if (!p) throw Error(t("服务商不存在"));
      if (!p.enabled) throw Error(t("此 API 提供商已停用"));
      const scope = catalogKey(p);
      if (arg.expectedScope !== undefined && arg.expectedScope !== scope)
        throw Error(t("配置已更改，请重试"));
      const { key, headers } = await credentials(p);
      const ids = await listModels(
        { ...p, headers },
        key,
        new AbortController().signal,
      );
      await atomicWrite(providerModelListFile(scope), JSON.stringify(ids));
      return ids;
    }
    case "recognize":
      return recognize(
        win,
        jobId.parse(arg.id),
        z.string().parse(arg.profileId),
        z.string().parse(arg.dataUrl),
        z.boolean().optional().parse(arg.refresh),
      );
    case "testVision":
      return recognize(
        win,
        jobId.parse(arg.id),
        z.string().parse(arg.profileId),
        visionTestImage,
        true,
      );
    case "imageInput": {
      const state = panels.get(win);
      if (
        !state ||
        state.interaction.id !== arg.sessionId ||
        !win.isVisible() ||
        quitting ||
        captureBusy
      )
        return;
      const source = z.enum(["clipboard", "image"]).parse(arg.source);
      if (
        !(arg.bytes instanceof ArrayBuffer) ||
        !arg.bytes.byteLength ||
        arg.bytes.byteLength > 24_000_000
      )
        throw Error(t("图片格式不支持或超过 24 MB"));
      const image = imageCapture(
        nativeImage.createFromBuffer(Buffer.from(arg.bytes)),
      );
      if (image.dataUrl.length > 32_000_000)
        throw Error(t("图片格式或大小无效"));
      openImage(image, source);
      return;
    }
    case "capture": {
      const origin = panels.get(win)?.interaction;
      return capture(
        win,
        origin?.source === "capture" && origin.actionId === "translate"
          ? "captureTranslate"
          : "capture",
      );
    }
    case "captureData":
      return (
        activeCapture && {
          ...activeCapture,
          online:
            activeCapture.mode !== "captureCopy" &&
            store.config.defaults.ocrProfileId !== OFFLINE_OCR_ID,
        }
      );
    case "captureReady":
      if (win !== overlay || !activeCapture) return;
      // The renderer has decoded the frozen frame; avoid flashing an empty surface.
      overlay.show();
      overlay.focus();
      return;
    case "crop": {
      if (win !== overlay || !activeCapture || !captureDisplay)
        throw Error(t("截图会话已结束"));
      const r = z
        .object({
          x: z.number().nonnegative(),
          y: z.number().nonnegative(),
          width: z.number().positive(),
          height: z.number().positive(),
          viewportWidth: z.number().positive().max(32000),
          viewportHeight: z.number().positive().max(32000),
        })
        .parse(arg);
      if (r.x + r.width > r.viewportWidth || r.y + r.height > r.viewportHeight)
        throw Error(t("选区超出截图范围"));
      // Pointer coordinates refer to the actual renderer viewport. On Windows,
      // native window bounds can differ after DPI/frame rounding; using display
      // bounds here crops different pixels from the area the user selected.
      const rect = capturePixels(
        r,
        { width: r.viewportWidth, height: r.viewportHeight },
        activeCapture,
      );
      if (
        rect.width < 3 ||
        rect.height < 3 ||
        rect.x + rect.width > activeCapture.width ||
        rect.y + rect.height > activeCapture.height
      )
        throw Error(t("选区超出截图范围"));
      const cropped = imageCapture(
        nativeImage.createFromDataURL(activeCapture.dataUrl).crop(rect),
      );
      completeCapture(cropped, activeCapture.mode);
      return;
    }
    case "pickFollowUpImage":
    case "imageImport": {
      const state = panels.get(win);
      if (!state || state.dialog || !win.isVisible()) return null;
      state.dialog = true;
      try {
        const result = await dialog.showOpenDialog(win, {
          properties: ["openFile"],
          filters: [
            { name: t("图片"), extensions: ["png", "jpg", "jpeg", "webp"] },
          ],
        });
        if (
          result.canceled ||
          !result.filePaths[0] ||
          panels.get(win) !== state ||
          win.isDestroyed() ||
          !win.isVisible()
        )
          return null;
        return await readPanelImage(
          result.filePaths[0],
          method === "pickFollowUpImage" ? FOLLOW_UP_FILE_BYTES : undefined,
        );
      } finally {
        state.dialog = false;
        if (
          panels.get(win) === state &&
          !win.isDestroyed() &&
          win.isVisible() &&
          (state.pinned || win === panel)
        )
          win.focus();
      }
    }
    case "clipboardRead":
      return textPrefix(await clipboard.readText(), 100000);
    case "clipboardWrite":
      await clipboard.writeText(clipboardText.parse(arg.text));
      return;
    case "replace": {
      if (!allowedSelection()) throw Error(t("原选区已失效，请复制结果"));
      const text = z.string().parse(arg.text);
      if (!canReplaceWith(text))
        throw Error(t("无法替换原文，请检查改后版本。"));
      return native.replace(z.string().parse(arg.token), text);
    }
    case "selectionOpen":
      if (
        isToolbarWindow(win) &&
        (!win.isVisible() || arg?.token !== native.current?.token)
      )
        return;
      return openSelection(
        arg?.actionId === undefined
          ? undefined
          : z.string().parse(arg.actionId),
      );
    case "selectionGet":
      return allowedSelection();
    case "exportConfig": {
      const result = await dialog.showSaveDialog(win, {
        defaultPath: APP_NAME + "-config.json",
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (result.canceled || !result.filePath) return null;
      await atomicWrite(
        result.filePath,
        JSON.stringify(store.config, null, 2) + "\n",
      );
      return result.filePath;
    }
    case "configBackups":
      if (win !== main) throw Error(t("仅设置窗口可操作"));
      return listConfigBackups(store.dir);
    case "previewImport": {
      if (win !== main) throw Error(t("仅设置窗口可操作"));
      // A cancelled picker or an invalid second file must invalidate the first.
      pendingImport = undefined;
      const request = ++importRequest;
      let preview: ReturnType<ConfigStore["previewImport"]>;
      let fileName: string;
      if (arg !== undefined) {
        const selected = z
          .strictObject({ fileName: z.string().max(120), savedAt: z.number() })
          .parse(arg);
        const { backup, raw } = await readConfigBackup(store.dir, selected);
        fileName = backup.fileName;
        preview = store.previewImport(raw, backup);
      } else {
        const file = await dialog.showOpenDialog(win, {
          properties: ["openFile"],
          filters: [{ name: "JSON", extensions: ["json"] }],
        });
        if (file.canceled) return null;
        fileName = path.basename(file.filePaths[0]);
        preview = store.previewImport(
          await readFile(file.filePaths[0], "utf8"),
        );
      }
      const { config } = preview;
      const ids = await configuredCredentialIds(config.providers);
      if (request !== importRequest) return null;
      const local = store.config;
      pendingImport = { token: randomUUID(), ...preview };
      return {
        ...pendingImport,
        mergeError: preview.mergeError && t(preview.mergeError),
        // Compare generated examples in the same language. A target-language
        // change alone should not mark all built-in commands as edited.
        config: localizeBuiltinConfig(
          config,
          interfaceLocale(),
          local.defaults.targetLanguage,
        ),
        fileName,
        ...configChecks(config, local, ids),
      };
    }
    case "discardImport":
      if (win !== main) throw Error(t("仅设置窗口可操作"));
      if (pendingImport?.token === arg.token) pendingImport = undefined;
      return;
    case "applyImport": {
      if (win !== main) throw Error(t("仅设置窗口可操作"));
      const preview = pendingImport;
      if (!preview || preview.token !== arg.token)
        throw Error(t("导入预览已过期"));
      pendingImport = undefined;
      if (
        preview.revision !== store.revision ||
        arg.revision !== preview.revision
      )
        throw Error(
          preview.backup
            ? t("本机配置已更改，请重新选择备份。")
            : t("本机配置已更改，请重新选择文件后再导入。"),
        );
      const mode = z.enum(["merge", "replace"]).parse(arg.mode);
      if (mode === "merge" && preview.backup)
        throw Error(t("备份只能用于恢复。"));
      if (mode === "merge" && preview.mergeError)
        throw Error(preview.mergeError);
      if (preview.identical || (mode === "merge" && preview.mergeUnchanged))
        return snapshot();
      const config =
        mode === "merge"
          ? mergeConfig(store.config, preview.config)
          : preview.config;
      await store.backup(preview.backup ? "before-restore" : "before-import");
      await store.save(config, preview.revision);
      return configChanged();
    }
    case "saveSync": {
      const value = DavSettingsSchema.extend({
        password: z.string().max(16000).optional(),
      }).parse(arg);
      const { password, ...next } = value;
      if (next.enabled) davUrl(next);
      await syncFile.save(next, async () => {
        if (password !== undefined)
          await secrets.set("webdav", password, davScope(next));
      });
      settings = next;
      return snapshot();
    }
    case "testSync":
      return dav.test();
    case "sync": {
      const result = await dav.sync(arg?.resolution, arg?.token);
      await configChanged();
      if (result.status === "conflict" && result.local && result.remote) {
        const ids = await configuredCredentialIds(result.remote.providers);
        result.checks = configChecks(result.remote, result.local, ids);
      }
      return result;
    }
    case "window": {
      switch (arg.command) {
        case "returnToPanel":
          if (
            win === main &&
            settingsLocation.setupSessionId &&
            arg.sessionId === settingsLocation.setupSessionId &&
            !captureBusy
          )
            main.close();
          break;
        case "minimize":
          win.minimize();
          break;
        case "pin":
          if (panels.has(win)) {
            const state = panels.get(win)!;
            state.pinned = !!arg.value;
            state.interaction.pinned = state.pinned;
          }
          break;
        case "dismiss":
          if (isToolbarWindow(win)) {
            if (win === toolbarPopup) setToolbarMenu("none");
            else hideToolbar();
          } else if (win === overlay) {
            activeCapture = null;
            win.close();
          } else if (panels.has(win)) dismissPanel(win);
          else win.hide();
          break;
        case "close":
          if (isToolbarWindow(win)) {
            if (win === toolbarPopup) setToolbarMenu("none");
            else hideToolbar();
          } else if (win === main) {
            win.close();
          } else if (panels.has(win)) dismissPanel(win);
          else win.hide();
          break;
      }
      return;
    }
    case "openData":
      if (
        arg?.recovery === "credentials" &&
        win === main &&
        secrets.unavailable
      ) {
        const file = path.join(dataDir, secrets.unavailable);
        if (existsSync(file)) shell.showItemInFolder(file);
        else await shell.openPath(dataDir);
        return;
      }
      if (arg?.recovery === true && win === main && store.recovery) {
        const file = path.join(dataDir, store.recovery.originalFile);
        if (!existsSync(file)) throw Error(t("原配置文件已移动或删除。"));
        shell.showItemInFolder(file);
        return;
      }
      await shell.openPath(dataDir);
      return;
    default:
      throw Error(t("不支持的操作"));
  }
}
async function initializeNotes() {
  if (!existsSync(notesFile)) return;
  const cfg = store.config;
  const missing = localNotes.legacyBooks(cfg);
  const books = [...cfg.localNotebases, ...missing];
  const updated = { ...cfg, localNotebases: books };
  // If the recovered books would exceed configuration limits, keep the
  // notes under their historical destinations. Actual I/O errors must retry.
  if (missing.length && store.canSerialize(updated)) {
    await store.save(updated);
    if (main) await publishSnapshot();
  }
  localNotes.indexLegacyBooks(books);
}

// The list and the linked note can open together. Share one migration, and
// let the next operation try again after a lock or a failed file read.
function prepareNotes() {
  return (notesReady ??= initializeNotes().catch(() => {
    notesReady = undefined;
    localNotes.close();
    throw Error(t("无法打开本地笔记库，请检查数据文件后重试。"));
  }));
}

async function loadCredentials() {
  await secrets.init();
  if (secrets.unavailable) return;
  for (const move of store.credentialMoves) {
    if (move.from === move.to) continue;
    const scope = move.endpoint.replace(/\/+$/, "");
    const key = await secrets.get(move.from, scope);
    if (key && !(await secrets.get(move.to, scope)))
      await secrets.set(move.to, key, scope);
  }
}
async function boot() {
  const atLogin = startsInTray(process.argv);
  const firstLaunch = !existsSync(store.file);
  await Promise.all([store.init(), readWindowsDisplayLanguage()]);
  await updates.init();
  // A notebook error is shown on use. It must not prevent translation,
  // settings or the tray from starting.
  await prepareNotes().catch(() => {});
  resultCache.configure(store.config.cache);
  setLocale(interfaceLocale());
  const pause = await pauseFile.read({ until: 0 });
  if (pauseFile.unavailable) {
    // A one-hour pause can never outlive its file's last change by more
    // than one hour. Restarting must not restart a damaged timer.
    const changed = await stat(pausePath)
      .then((file) => file.mtimeMs)
      .catch(() => Date.now());
    pause.until = Math.floor(changed) + toolbarPauseDuration;
  }
  toolbarPausedUntil = Math.min(Date.now() + toolbarPauseDuration, pause.until);
  armToolbarResume();
  nativeTheme.themeSource = store.config.appearance.theme;
  nativeTheme.on("updated", applyTheme);
  await loadCredentials();
  settings = await syncFile.read(settings);
  // AppKit routes standard editing shortcuts through the application menu.
  // Keep reload, zoom and paste-and-match-style out of the panel key bindings.
  Menu.setApplicationMenu(
    process.platform === "darwin"
      ? Menu.buildFromTemplate([
          { role: "appMenu" },
          {
            role: "editMenu",
            submenu: [
              { role: "undo" },
              { role: "redo" },
              { type: "separator" },
              { role: "cut" },
              { role: "copy" },
              { role: "paste" },
              { role: "selectAll" },
            ],
          },
        ])
      : null,
  );
  session.defaultSession.setPermissionRequestHandler(
    (_wc, _permission, callback) => callback(false),
  );
  ipcMain.handle("readfinch:call", async (event, method, arg) => {
    try {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (
        !win ||
        !windows.has(win) ||
        event.senderFrame !== event.sender.mainFrame
      )
        throw Error(t("无效窗口"));
      if (
        isToolbarWindow(win) &&
        ![
          "snapshot",
          "toolbar",
          "toolbarState",
          "toolbarPainted",
          "detectLanguage",
          "speechBegin",
          "speechAudio",
          "speechEnd",
          "selectionOpen",
          "selectionGet",
          "window",
        ].includes(method)
      )
        throw Error(t("划词工具栏无此权限"));
      if (
        win === overlay &&
        !["snapshot", "captureData", "captureReady", "crop", "window"].includes(
          method,
        )
      )
        throw Error(t("截图窗口无此权限"));
      return { ok: true, value: await handle(win, method, arg) };
    } catch (e) {
      return { ok: false, error: t((e as Error).message) };
    }
  });
  main = createWindow("main");
  if (process.platform === "win32") {
    let refreshTimer: ReturnType<typeof setTimeout>;
    // WM_SETTINGCHANGE also reaches the settings window while it is hidden in the tray.
    main.hookWindowMessage(0x001a, () => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(async () => {
        await readWindowsDisplayLanguage();
        if (!quitting && interfaceLocale() !== getLocale())
          await configChanged();
      }, 200);
    });
    main.once("closed", () => clearTimeout(refreshTimer));
  }
  main.once("ready-to-show", () => {
    if (process.platform === "darwin" && store.config.selection.automatic)
      ensureToolbarWindow();
    const permissions = readPermissions();
    const needsPermissions =
      permissions &&
      (!permissions.accessibility || permissions.screen !== "granted");
    if (
      !atLogin &&
      (firstLaunch ||
        store.recovery ||
        secrets.unavailable ||
        process.argv.includes("--settings") ||
        !tray ||
        needsPermissions)
    )
      openMain();
  });
  main.on("close", (event) => {
    if (tray && !quitting) {
      event.preventDefault();
      main.hide();
      resumeSetupPanel();
    }
  });
  main.on("blur", endShortcutRecording);
  // A non-activating toolbar click can briefly make the existing main window
  // key on macOS. Do not dismiss the toolbar before its mouse-up/click arrives.
  // Explicit settings/Dock entry points and outside clicks handle dismissal.
  main.on("focus", refreshPermissions);
  const settingsHidden = () => {
    endShortcutRecording();
    send(main, "hidden", undefined);
  };
  main.on("hide", settingsHidden);
  main.on("minimize", settingsHidden);
  main.webContents.on("render-process-gone", endShortcutRecording);
  native.on("selection", showPill);
  const repositionToolbar = () => {
    if (!quitting && toolbarRequested && pill?.isVisible() && native.current) {
      triggerAnchor = selectionAnchor(native.current);
      toolbarFrame = "";
      updateToolbar();
    }
  };
  screen.on("display-metrics-changed", repositionToolbar);
  screen.on("display-removed", repositionToolbar);
  native.on("status", (state) => {
    if (quitting) return;
    broadcast("nativeStatus", state);
    updateTray();
  });
  native.on("invalid", () => {
    if (quitting) return;
    hideToolbar();
    broadcast("selectionInvalid", undefined);
  });
  diagnostics.record({ event: "app_start", appVersion: app.getVersion() });
  native.start();
  if (process.platform === "darwin") {
    refreshPermissions();
    permissionsTimer = setInterval(refreshPermissions, 2000);
  }
  // Integration fixtures drive this coordinator only in development; never
  // expose synthetic selections or test IPC in a packaged application.
  if (!app.isPackaged && process.env.READFINCH_TEST_HOOKS === "1") {
    Object.assign(globalThis, {
      __readfinchTest: {
        shortcut(
          id: string,
          target: "external" | "panel" | "settings" = "external",
        ) {
          shortcutTestTarget = target;
          shortcutRegistry.triggerForTest(id);
        },
        nextSelection(value: Selection | undefined, delay = 0) {
          nextSelectionForTest = { value, delay };
        },
        readNativeSelection() {
          return native.readCurrent();
        },
        clearSelection() {
          native.invalidate();
        },
        updateView(value: Partial<UpdateState>) {
          broadcast("update", { ...updates.state, ...value });
        },
        image(dataUrl: string, source: "capture" | "image" = "capture") {
          openImage(
            imageCapture(nativeImage.createFromDataURL(dataUrl)),
            source,
          );
        },
        pointer(value: Point) {
          toolbarTestPointer = { ...value };
        },
        select(value: unknown, anchor?: Point) {
          const selection = z
            .object({
              token: z.string(),
              text: safeText.min(1),
              app: z.string(),
              x: z.number(),
              y: z.number(),
              canReplace: z.boolean(),
            })
            .parse(value);
          native.current = selection;
          showPill(selection, anchor);
        },
      },
    });
  }
  await configChanged();
  const iconPath = path.join(root, "dist/renderer/icon.png");
  if (existsSync(iconPath)) {
    tray = new Tray(trayIcon());
    updateTray();
    tray.on("double-click", openMain);
    if (process.platform !== "darwin") tray.on("click", openMain);
  }
}
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app
    .whenReady()
    .then(boot)
    .catch((error) => {
      dialog.showErrorBox(t("伴读雀启动失败"), (error as Error).message);
      app.quit();
    });
  app.on("second-instance", (_event, argv) => {
    if (main && !argv.includes(LOGIN_ARG)) openMain();
  });
}
app.on("activate", () => main && openMain());
app.on("before-quit", () => {
  quitting = true;
  silentOcr.cancel();
  stopToolbarHover();
  if (permissionsTimer) clearInterval(permissionsTimer);
  clearInterval(panelFocusTimer);
  // Non-activating Windows toolbar windows must be destroyed explicitly;
  // waiting for their native close sequence can keep the process alive.
  if (toolbarPopup && !toolbarPopup.isDestroyed()) toolbarPopup.destroy();
  if (pill && !pill.isDestroyed()) pill.destroy();
  for (const win of pendingSuggestions.keys()) cancelSuggestion(win);
  jobs.cancelAll();
  updates.stop();
  localNotes.close();
  native.stop();
  globalShortcut.unregisterAll();
});
app.on("window-all-closed", () => {
  if (!tray) app.quit();
});
