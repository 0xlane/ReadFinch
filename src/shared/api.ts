import type { SpeechConfig, VoiceChoice } from "./tts";
import type { ThinkingSnapshot } from "./completion";
import type { FollowUpRequest } from "./follow-up";
import type { UpdateState, ProjectLink } from "./updates";
import type {
  LocalNote,
  NoteInput,
  NotePage,
  NoteQuery,
  SuggestionCardData,
} from "./notes";
import type { Action, Config } from "./config";
import type { DirectoryData } from "./model-directory";
import type { ToolbarCommand, ToolbarView } from "./toolbar";
export const MAX_INPUT_LENGTH = 100_000;
export type Selection = {
  token: string;
  text: string;
  app: string;
  x: number;
  y: number;
  canReplace: boolean;
};
export type JobEvent = {
  id: string;
  kind: "text" | "ocr" | "follow-up";
  status: "streaming" | "done" | "error" | "cancelled" | "progress";
  text?: string;
  thinking?: ThinkingSnapshot;
  message?: string;
  progress?: number;
  confidence?: number;
  detectedLanguage?: string;
  languageDetection?: "pending" | "local" | "model" | "fallback";
  translation?: TranslationDirection;
};
export type ShortcutError = { id: string; key: string; message: string };
export type ConfigRecovery = {
  source: "backup" | "defaults";
  originalFile: string;
};
export type Snapshot = {
  permissions: MacPermissions | null;
  interfaceLocale: "zh-CN" | "en";
  toolbarPausedUntil: number;
  toolbarPauseEstimated?: boolean;
  version: string;
  updates: UpdateState;
  config: Config;
  revision: string;
  // "headers:<id>" denotes an authentication header, not arbitrary metadata.
  credentialIds: string[];
  credentialIssue?: "credentials.json" | "credentials.enc.json";
  ocrReady: boolean;
  platform: string;
  nativeStatus: string;
  nativeState: "starting" | "ready" | "limited" | "error";
  effectiveTheme: "light" | "dark";
  shortcutErrors: ShortcutError[];
  sync: {
    enabled: boolean;
    url: string;
    username: string;
    remotePath: string;
    lastSync?: string;
    historyUnavailable?: boolean;
    settingsUnavailable?: boolean;
    hasPassword: boolean;
  };
  recovery?: ConfigRecovery;
};
export type MacPermissions = {
  accessibility: boolean;
  screen: "not-determined" | "granted" | "denied" | "restricted" | "unknown";
};
export type Capture = { dataUrl: string; width: number; height: number };
export type CaptureMode = "capture" | "captureTranslate" | "captureCopy";
export type SettingsTab =
  | "general"
  | "text"
  | "tts"
  | "ocr"
  | "actions"
  | "shortcuts"
  | "config"
  | "notes"
  | "about";
export type SettingsLocation = {
  tab: SettingsTab;
  request: number;
  setupSessionId?: string;
  actionId?: string;
  noteId?: string;
  provider?: { id: string; field?: "key" | "model" };
  target?:
    | "new-action"
    | "toolbar-settings"
    | { exclusion: string }
    | { speechLanguage: string };
};
export type Comparison = {
  actionId: string;
  providerId: string;
  text: string;
  context: string;
  sourceLanguage: string;
  targetLanguage: string;
};
export type TranslationDirection = {
  targetLanguage: string;
  autoSwitched: boolean;
};
// Only the primary result can be reopened. OCR contributes the recognized text
// without a card. Never carry a selection token, image, chat or reasoning here.
export type CompletedResult = {
  text: string;
  card?: TranslationDirection & {
    action: Action;
    model: string;
    providerId: string;
    sourceLanguage: string;
    detectedLanguage?: string;
    fixedTarget: boolean;
    context: string;
    result: string;
  };
};
export type Interaction = {
  id: string;
  source:
    | "selection"
    | "selection-unavailable"
    | "clipboard"
    | "capture"
    | "image"
    | "action-test"
    | "last-result"
    | "empty";
  text: string;
  selection?: Selection;
  javaBridgeUnavailable?: boolean;
  excludedApp?: { name: string; rule: string };
  clipboardNotice?: string;
  capture?: Capture;
  restored?: { sourceApp: string; card?: CompletedResult["card"] };
  actionId?: string;
  comparison?: Pick<
    Comparison,
    "providerId" | "context" | "sourceLanguage" | "targetLanguage"
  > & { sourceApp: string };
  error?: string;
  pinned?: boolean;
};
export type ConfigBackup = {
  fileName: string;
  savedAt: number;
  source:
    | "previous"
    | "before-upgrade"
    | "before-import"
    | "before-restore"
    | "before-download"
    | "conflict-local"
    | "conflict-remote"
    | "external-local";
};
export type ConfigChecks = {
  shortcuts: {
    id: string;
    name: string;
    key: string;
    previous: string;
    localOnly: boolean;
  }[];
  missingProviderIds: string[];
};
export type ImportPreview = ConfigChecks & {
  token: string;
  backup?: ConfigBackup;
  fileName: string;
  revision: string;
  config: Config;
  identical: boolean;
  mergeUnchanged: boolean;
  mergeError?: string;
};
export type SyncTestResult = { status: "tested" | "limited"; message: string };
export type SyncResult = {
  status: "synced" | "conflict" | "limited";
  message: string;
  token?: string;
  local?: Config;
  remote?: Config;
  remoteDeleted?: boolean;
  uploadBlocked?: boolean;
  checks?: ConfigChecks;
};
export type CallMap = {
  snapshot: { arg: void; result: Snapshot };
  updateCheck: { arg: void; result: UpdateState };
  updateDownload: { arg: void; result: UpdateState };
  updateInstall: { arg: void; result: UpdateState };
  updatePreference: { arg: { automatic: boolean }; result: UpdateState };
  openProjectLink: { arg: { link: ProjectLink }; result: void };
  saveNote: { arg: { note: NoteInput; create?: boolean }; result: string };
  existingNote: { arg: { note: NoteInput }; result: string | null };
  compareAction: { arg: Comparison & { sessionId: string }; result: void };
  restoreSuggestions: { arg: { id: string }; result: void };
  saveSuggestions: {
    arg: { id: string; indexes: number[]; create?: boolean };
    result: string[];
  };
  disableNoteSuggestions: { arg: void; result: void };
  notesList: { arg: NoteQuery; result: NotePage };
  noteGet: { arg: { id: string }; result: LocalNote | null };
  noteDelete: { arg: { id: string }; result: void };
  clearCache: { arg: void; result: void };
  setTheme: { arg: { theme: "light" | "dark" | "system" }; result: Snapshot };
  settingsOpen: {
    arg: Pick<SettingsLocation, "tab" | "noteId" | "actionId" | "provider"> & {
      speechLanguage?: string;
    };
    result: void;
  };
  settingsTab: { arg: void; result: SettingsTab };
  exportDiagnostics: { arg: void; result: boolean };
  settingsLocation: { arg: void; result: SettingsLocation };
  toolbarPainted: { arg: { token: string; epoch: number }; result: void };
  toolbarState: { arg: void; result: ToolbarView | null };
  toolbar: { arg: ToolbarCommand; result: void };
  resumeToolbar: { arg: void; result: Snapshot };
  interactionGet: { arg: void; result: Interaction | null };
  panelOpen: {
    arg: { source: "clipboard" | "empty" | "action-test"; actionId?: string };
    result: void;
  };
  panelResize: { arg: { height: number }; result: void };
  panelFocus: { arg: { focused: boolean; sessionId: string }; result: void };
  panelInputState: {
    arg: { state: "blank" | "draft" | "submitted"; sessionId: string };
    result: void;
  };
  cancelInputRead: { arg: { generation: number }; result: void };
  shortcutRecording: { arg: { id: string; active: boolean }; result: void };
  retryShortcuts: { arg: void; result: Snapshot };
  retryCredentials: { arg: void; result: void };
  setTranslationPreference: {
    arg:
      | { sourceLanguage: string }
      | { targetLanguage: string }
      | { providerId: string };
    result: void;
  };
  saveConfig: { arg: { config: Config; revision: string }; result: Snapshot };
  duplicateProvider: {
    arg: { id: string; revision: string };
    result: { id: string; snapshot: Snapshot };
  };
  providerHeaders: {
    arg: { id: string; endpoint: string; value?: string };
    result: string;
  };
  saveCredential: {
    arg: { id: string; value: string; expectedScope?: string };
    result: Snapshot;
  };
  getCredential: {
    arg: { id: string; expectedScope: string };
    result: string;
  };
  followUp: { arg: FollowUpRequest; result: void };
  pickFollowUpImage: {
    arg: void;
    result: { type: string; bytes: ArrayBuffer } | null;
  };
  runAction: {
    arg: {
      id: string;
      actionId: string;
      text: string;
      context: string;
      sourceLanguage: string;
      targetLanguage: string;
      providerId?: string;
      fixedTarget?: boolean;
      refresh?: boolean;
    };
    result: void;
  };
  cancel: { arg: { id: string }; result: void };
  speechBegin: {
    arg: { id: string };
    result: SpeechConfig & { onlineVoices: VoiceChoice[] };
  };
  speechAudio: {
    arg: {
      id: string;
      providerId: string;
      voice: string;
      text: string;
      speed: number;
    };
    result: { bytes: Uint8Array; mime: string };
  };
  speechEnd: { arg: { id: string }; result: void };
  detectLanguage: {
    arg: { text: string; localOnly?: boolean };
    result: string;
  };
  // null means this connection has no saved list. An empty array is a saved result.
  cachedModels: { arg: { scope: string }; result: string[] | null };
  listModels: {
    arg: { profileId: string; expectedScope?: string };
    result: string[];
  };
  modelDirectory: { arg: { refresh: boolean }; result: DirectoryData };
  testText: { arg: { profileId: string }; result: { durationMs: number } };
  recognize: {
    arg: { id: string; profileId: string; dataUrl: string; refresh?: boolean };
    result: void;
  };
  testVision: { arg: { id: string; profileId: string }; result: void };
  capture: { arg: void; result: void };
  captureData: {
    arg: void;
    result: (Capture & { mode: CaptureMode; online: boolean }) | null;
  };
  captureReady: { arg: void; result: void };
  crop: {
    arg: {
      x: number;
      y: number;
      width: number;
      height: number;
      viewportWidth: number;
      viewportHeight: number;
    };
    result: void;
  };
  imageImport: {
    arg: void;
    result: { type: string; bytes: ArrayBuffer } | null;
  };
  imageInput: {
    arg: {
      sessionId: string;
      source: "clipboard" | "image";
      bytes: ArrayBuffer;
    };
    result: void;
  };
  clipboardRead: { arg: void; result: string };
  clipboardWrite: { arg: { text: string }; result: void };
  replace: { arg: { token: string; text: string }; result: void };
  selectionOpen: {
    arg: { actionId?: string; token?: string } | void;
    result: void;
  };
  selectionGet: { arg: void; result: Selection | null };
  exportConfig: { arg: void; result: string | null };
  configBackups: { arg: void; result: ConfigBackup[] };
  previewImport: {
    arg: void | Pick<ConfigBackup, "fileName" | "savedAt">;
    result: ImportPreview | null;
  };
  discardImport: { arg: { token: string }; result: void };
  applyImport: {
    arg: { token: string; mode: "merge" | "replace"; revision: string };
    result: Snapshot;
  };
  saveSync: {
    arg: {
      enabled: boolean;
      url: string;
      username: string;
      remotePath: string;
      password?: string;
    };
    result: Snapshot;
  };
  testSync: { arg: void; result: SyncTestResult };
  sync: {
    arg: { resolution?: "local" | "remote"; token?: string };
    result: SyncResult;
  };
  window: {
    arg:
      | { command: "minimize" | "close" | "pin" | "dismiss"; value?: boolean }
      | { command: "returnToPanel"; sessionId: string };
    result: void;
  };
  openData: { arg: void | { recovery: true | "credentials" }; result: void };
  openPermissionSettings: {
    arg: { permission: "accessibility" | "screen" };
    result: void;
  };
};
export type EventMap = {
  permissions: MacPermissions | null;
  update: UpdateState;
  noteSuggestions: SuggestionCardData;
  notesChanged: void;
  actionShortcut: { actionId: string };
  theme: {
    preference: "light" | "dark" | "system";
    effective: "light" | "dark";
  };
  interaction: Interaction;
  inputReadStarted: number;
  inputReadError:
    | { source: "clipboard" | "context"; message: string }
    | ({ source: "selection" } & Pick<
        Interaction,
        "excludedApp" | "javaBridgeUnavailable"
      >);
  focusInputDraft: string;
  hidden: void;
  captureError: string;
  speechStop: string;
  nativeStatus: { message: string; state: Snapshot["nativeState"] };
  settings: SettingsLocation;
  setupEnded: void;
  toolbarState: ToolbarView | null;
  job: JobEvent;
  selection: Selection;
  selectionInvalid: void;
  capture: Capture;
  config: Snapshot;
  clipboard: string;
};
export interface DesktopAPI {
  call<K extends keyof CallMap>(
    method: K,
    arg?: CallMap[K]["arg"],
  ): Promise<CallMap[K]["result"]>;
  on<K extends keyof EventMap>(
    event: K,
    listener: (value: EventMap[K]) => void,
  ): () => void;
}
declare global {
  interface Window {
    readfinch: DesktopAPI;
  }
}
