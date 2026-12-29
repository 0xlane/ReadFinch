import { t, actionLabel } from "../shared/i18n";
import {
  useEffect,
  useState,
  useRef,
  useImperativeHandle,
  useLayoutEffect,
  type Ref,
  type ReactNode,
} from "react";
import {
  suggestionAction,
  assignProvider,
  applyModelDirectory,
} from "../shared/models";
import { ModelDirectory } from "../shared/model-directory";
import { bundledDirectory } from "../shared/model-capabilities";
import { ProviderSelect } from "./ProviderSelect";
import { providerName } from "../shared/provider-labels";
import { Providers } from "./Providers";
import { ProviderKeyField } from "./ProviderKeyField";
import { SpeechSettings } from "./SpeechSettings";
import { OcrSettings } from "./OcrSettings";
import { ShortcutRecorder } from "./ShortcutRecorder";
import {
  formatShortcut,
  shortcutBindings,
  shortcutConflict,
} from "../shared/shortcuts";
import {
  Sun,
  Moon,
  Monitor,
  ShieldCheck,
  Download,
  Upload,
  Cloud,
  RefreshCw,
  Check,
  Trash2,
  KeyRound,
  ArrowRight,
  LoaderCircle,
} from "lucide-react";
import {
  type Config,
  ConfigSchema,
  MAX_EXCLUDED_APPS,
  MAX_EXCLUDED_APP_LENGTH,
} from "../shared/config";
import { isComposing } from "./keyboard";
import { rebaseDraft, sameDraft } from "../shared/draft";
import type {
  Snapshot,
  ImportPreview,
  SyncResult,
  SettingsTab,
  SettingsLocation,
} from "../shared/api";
import { Field, Toggle, Badge, LanguageSelect } from "./ui";
import { LocalNotebook } from "./LocalNotebook";
import { Actions } from "./Actions";
import { About } from "./About";
type Tab = SettingsTab;
const cacheDurations = [
  [5, "5 分钟"],
  [30, "30 分钟"],
  [60, "1 小时"],
  [360, "6 小时"],
  [1440, "24 小时"],
] as const;

// A pinned panel or another application can use these settings immediately.
// A tray close may skip DOM blur or fire both blur and the native hide event.
function saveAfterEdit(save: () => void, delay: number) {
  function flush() {
    cancel();
    save();
  }
  const timer = setTimeout(flush, delay);
  const off = window.readfinch.on("hidden", flush);
  window.addEventListener("blur", flush);
  function cancel() {
    clearTimeout(timer);
    off();
    window.removeEventListener("blur", flush);
  }
  return cancel;
}

type ExclusionEdit = {
  text: string;
  names: string[];
  issue?: { line: number } | { count: number };
};

function ExcludedAppsInput({
  apps,
  edit,
  target,
  onChange,
  onCommit,
}: {
  apps: string[];
  edit?: ExclusionEdit;
  target?: SettingsLocation["target"];
  onChange: (edit?: ExclusionEdit) => void;
  onCommit: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const issue = edit?.issue;
  const invalid = !!issue;
  useLayoutEffect(() => {
    if (invalid && document.activeElement === field.current)
      field.current?.closest(".field")?.scrollIntoView({ block: "nearest" });
  }, [invalid]);
  useLayoutEffect(() => {
    const input = field.current;
    if (!input || typeof target !== "object" || !("exclusion" in target))
      return;
    const start = ("\n" + input.value + "\n").indexOf(
      "\n" + target.exclusion + "\n",
    );
    input.focus({ preventScroll: true });
    if (start >= 0) {
      input.setSelectionRange(start, start + target.exclusion.length);
      // Chromium can select an offscreen line without scrolling the textarea.
      const line = input.value.slice(0, start).split("\n").length - 1;
      const height = parseFloat(getComputedStyle(input).lineHeight);
      input.scrollTop = (line + 0.5) * height - input.clientHeight / 2;
      input.scrollLeft = 0;
    }
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === input)
        input.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return (
    <>
      <textarea
        ref={field}
        rows={3}
        wrap="off"
        spellCheck={false}
        aria-invalid={invalid}
        aria-describedby={invalid ? "excluded-apps-error" : undefined}
        value={edit?.text ?? apps.join("\n")}
        onChange={(event) => {
          const text = event.currentTarget.value;
          const lines = text.split("\n").map((name) => name.trim());
          const names = lines.filter(Boolean);
          const long = lines.findIndex(
            (name) => name.length > MAX_EXCLUDED_APP_LENGTH,
          );
          const issue =
            long >= 0
              ? { line: long + 1 }
              : names.length > MAX_EXCLUDED_APPS
                ? { count: names.length }
                : undefined;
          onChange({ text, names: issue ? apps : names, issue });
        }}
        onKeyDown={(event) => {
          if (
            invalid &&
            event.key === "Escape" &&
            !isComposing(event.nativeEvent)
          ) {
            event.preventDefault();
            event.stopPropagation();
            onChange();
          }
        }}
        onBlur={() => {
          if (!edit || invalid) return;
          onCommit();
          onChange();
        }}
      />
      {issue && (
        <small role="alert" id="excluded-apps-error">
          {"line" in issue
            ? t(
                "排除名单未保存。第 {0} 行超过 {1} 个字符，请缩短名称或按 Esc 恢复。",
                issue.line,
                MAX_EXCLUDED_APP_LENGTH,
              )
            : t(
                "排除名单未保存。最多可填 {0} 个应用，当前有 {1} 个。可按 Esc 恢复。",
                MAX_EXCLUDED_APPS,
                issue.count,
              )}
        </small>
      )}
    </>
  );
}

export function Settings({
  snapshot,
  onSnapshot,
  flushSetup,
  initialTab = "general",
  navigation,
}: {
  snapshot: Snapshot;
  onSnapshot: (s: Snapshot) => void;
  flushSetup: Ref<() => Promise<boolean>>;
  initialTab?: Tab;
  navigation?: SettingsLocation;
}) {
  const tab = initialTab;
  useEffect(() => {
    if (navigation?.target === "toolbar-settings")
      requestAnimationFrame(() =>
        document.getElementById("toolbar-settings")?.scrollIntoView(),
      );
  }, [navigation]);
  const [draft, setDraft] = useState(snapshot.config);
  // Keep the editable list across tabs without putting invalid names in the
  // shared configuration. An imported list takes precedence over a stale edit.
  const [exclusionEdit, setExclusionEdit] = useState<ExclusionEdit>();
  const apps = draft.selection.excludedApps;
  useEffect(() => {
    if (exclusionEdit && !sameDraft(exclusionEdit.names, apps))
      setExclusionEdit(undefined);
  }, [apps, exclusionEdit]);
  const [directory, setDirectory] = useState(bundledDirectory);
  useEffect(() => {
    if (tab !== "text") return;
    let active = true;
    void (async () => {
      for (const refresh of [false, true]) {
        const data = await window.readfinch.call("modelDirectory", { refresh });
        if (!active) return;
        const index = new ModelDirectory(data);
        setDirectory(index);
        setDraft((current) => applyModelDirectory(current, index));
      }
    })().catch(() => {
      /* The bundled directory remains available. */
    });
    return () => {
      active = false;
    };
  }, [tab]);
  const [busy, setBusy] = useState(false);
  const [catalogs, setCatalogs] = useState<
    Partial<Record<string, string[] | null>>
  >({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [keyVersions, setKeyVersions] = useState<Record<string, number>>({});
  const keyScopes = useRef<Record<string, string>>({});
  const [imported, setImported] = useState<ImportPreview | null>(null);
  const [fileNotice, setFileNotice] = useState<{
    text: string;
    error?: boolean;
  }>();
  const transferStatus = useRef<HTMLDivElement>(null);
  const chooseFile = useRef<HTMLButtonElement>(null);
  const [sync, setSync] = useState({ ...snapshot.sync, password: "" });
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [visionResult, setVisionResult] = useState({
    text: "",
    complete: false,
  });
  const visionJob = useRef("");
  const previousConfig = useRef(snapshot.config);
  const latest = useRef({ draft, snapshot, keys, sync });
  latest.current = { draft, snapshot, keys, sync };
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const [autoState, setAutoState] = useState("已保存");
  const [providerDraft, setProviderDraft] = useState(false);
  const [iconDraft, setIconDraft] = useState(false);
  const [autoError, setAutoError] = useState("");
  const [retriedShortcuts, setRetriedShortcuts] = useState(false);
  const [rejectedShortcut, setRejectedShortcut] = useState<{
    id: string;
    message: string;
  }>();
  useEffect(() => setRejectedShortcut(undefined), [tab]);
  useEffect(() => setRetriedShortcuts(false), [tab, snapshot.revision]);
  const ocrSignature = JSON.stringify([
    draft.defaults.ocrProfileId,
    draft.providers.find((p) => p.id === draft.defaults.ocrProfileId),
  ]);
  useEffect(() => {
    if (visionJob.current) {
      void window.readfinch.call("cancel", { id: visionJob.current });
      visionJob.current = "";
      setBusy(false);
    }
    setVisionResult({ text: "", complete: false });
  }, [ocrSignature]);
  useEffect(() => {
    const previous = previousConfig.current;
    setDraft((current) => rebaseDraft(current, previous, snapshot.config));
    previousConfig.current = snapshot.config;
  }, [snapshot.config]);
  useEffect(() => {
    setError("");
    setMessage("");
    setFileNotice(undefined);
    setImported(null);
  }, [tab]);
  useEffect(() => {
    if (!busy && imported && imported.revision !== snapshot.revision) {
      setImported(null);
      setFileNotice({
        text: t("本机配置已更改，请重新选择文件后再导入。"),
        error: true,
      });
    }
  }, [busy, imported, snapshot.revision]);
  useEffect(() => {
    if (!imported) return;
    return () => {
      void window.readfinch.call("discardImport", { token: imported.token });
    };
  }, [imported]);
  useLayoutEffect(() => {
    if (fileNotice)
      transferStatus.current?.scrollIntoView({ block: "nearest" });
  }, [fileNotice]);
  useEffect(
    () =>
      window.readfinch.on("job", (event) => {
        if (event.id !== visionJob.current) return;
        if (event.text !== undefined || event.status === "done")
          setVisionResult((current) => ({
            text: event.text ?? current.text,
            complete: event.status === "done",
          }));
        if (event.status === "done") {
          visionJob.current = "";
          setBusy(false);
        }
        if (event.status === "error") {
          visionJob.current = "";
          setBusy(false);
          setError(event.message ?? t("图片能力测试失败"));
        }
      }),
    [],
  );
  async function perform<T>(
    fn: () => Promise<T>,
    success?: string,
  ): Promise<T | undefined> {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const value = await fn();
      if (success) setMessage(success);
      return value;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function transfer(task: () => Promise<string | void>) {
    setFileNotice(undefined);
    void perform(async () => {
      try {
        const text = await task();
        if (text) setFileNotice({ text });
      } catch (error) {
        setFileNotice({ text: (error as Error).message, error: true });
      }
    });
  }
  function save() {
    const operation = saveQueue.current
      .catch(() => {})
      .then(async () => {
        const { draft: value, snapshot: state } = latest.current;
        if (sameDraft(value, state.config)) return state;
        const valid = ConfigSchema.safeParse(value);
        if (!valid.success)
          throw Error(t("请补全设置：") + t(valid.error.issues[0].message));
        setAutoState("保存中…");
        setAutoError("");
        const result = await window.readfinch.call("saveConfig", {
          config: value,
          revision: state.revision,
        });
        latest.current.snapshot = result;
        onSnapshot(result);
        setAutoState("已保存");
        return result;
      });
    saveQueue.current = operation;
    return operation;
  }
  const dirty = !sameDraft(draft, snapshot.config);
  const selectedSuggestionAction = suggestionAction(draft);
  function savePending() {
    void save().catch((error) => {
      setAutoState("待完善");
      setAutoError(error.message);
    });
  }
  useEffect(() => {
    if (!dirty) {
      setAutoState("已保存");
      setAutoError("");
      return;
    }
    setAutoState("待保存…");
    return saveAfterEdit(savePending, 400);
  }, [draft, snapshot.revision, dirty]);
  useEffect(() => {
    const pending = Object.entries(keys)
      .filter(([, value]) => value.length > 0)
      .map(([id, value]) => [id, value, keyScopes.current[id]] as const);
    if (!pending.length) return;
    setAutoState("待保存…");
    return saveAfterEdit(
      () =>
        void (async () => {
          await save();
          for (const [id, value, expectedScope] of pending) {
            const result = await window.readfinch.call("saveCredential", {
              id,
              value,
              expectedScope,
            });
            onSnapshot(result);
            setKeys((current) =>
              current[id] === value ? { ...current, [id]: "" } : current,
            );
          }
          setAutoState("已保存");
          setAutoError("");
        })().catch((error) => {
          setAutoState("保存失败");
          setAutoError(error.message);
        }),
      650,
    );
  }, [keys]);
  async function credential(id: string) {
    const value = latest.current.keys[id] ?? "";
    const result = await window.readfinch.call("saveCredential", {
      id,
      value,
      expectedScope: keyScopes.current[id],
    });
    onSnapshot(result);
    setKeys((k) => (k[id] === value ? { ...k, [id]: "" } : k));
  }
  async function flushCredentials() {
    for (const [id, value] of Object.entries(latest.current.keys))
      if (value) await credential(id);
  }
  useImperativeHandle(flushSetup, () => async () => {
    if (tab === "text" && providerDraft) {
      const review = document.querySelector<HTMLButtonElement>(
        ".model-draft-note[data-pending] .provider-small-button",
      );
      if (review) review.focus();
      else {
        const field = document.querySelector<HTMLElement>(
          '.provider-json-field[data-invalid="true"]',
        );
        const details = field?.closest("details");
        if (details) details.open = true;
        field?.scrollIntoView({ block: "center" });
      }
      return false;
    }
    try {
      await save();
      await flushCredentials();
      return true;
    } catch (error) {
      setAutoState("保存失败");
      setAutoError((error as Error).message);
      document.querySelector(".settings-content")?.scrollTo({ top: 0 });
      return false;
    }
  });
  function keyField(id: string, testButton: ReactNode) {
    const scope =
      draft.providers
        .find((p) => "text:" + p.id === id)
        ?.endpoint.replace(/\/+$/, "") ?? "missing";
    return (
      <ProviderKeyField
        key={id + ":" + scope}
        id={id}
        scope={scope}
        saved={
          snapshot.credentialIds.includes(id) &&
          snapshot.config.providers
            .find((p) => "text:" + p.id === id)
            ?.endpoint.replace(/\/+$/, "") === scope
        }
        value={keyScopes.current[id] === scope ? (keys[id] ?? "") : ""}
        testButton={testButton}
        onChange={(value) => {
          setKeyVersions((versions) => ({
            ...versions,
            [id]: (versions[id] ?? 0) + 1,
          }));
          keyScopes.current[id] = scope;
          setKeys((current) => ({ ...current, [id]: value }));
        }}
        onRemove={() =>
          void perform(async () => {
            setKeyVersions((versions) => ({
              ...versions,
              [id]: (versions[id] ?? 0) + 1,
            }));
            onSnapshot(
              await window.readfinch.call("saveCredential", {
                id,
                value: "",
                expectedScope: scope,
              }),
            );
            setKeys((current) => ({ ...current, [id]: "" }));
          })
        }
      />
    );
  }
  async function saveDav() {
    const source = latest.current.sync;
    const value = {
      enabled: source.enabled,
      url: source.url,
      username: source.username,
      remotePath: source.remotePath,
      ...(source.password ? { password: source.password } : {}),
    };
    const result = await window.readfinch.call("saveSync", value);
    onSnapshot(result);
    setSync((current) =>
      rebaseDraft(current, source, { ...result.sync, password: "" }),
    );
    setAutoState("已保存");
    setAutoError("");
  }
  const syncDirty =
    sync.enabled !== snapshot.sync.enabled ||
    sync.url !== snapshot.sync.url ||
    sync.username !== snapshot.sync.username ||
    sync.remotePath !== snapshot.sync.remotePath ||
    !!sync.password;
  useEffect(() => {
    if (!syncDirty) return;
    setAutoState("待保存…");
    return saveAfterEdit(
      () =>
        void saveDav().catch((error) => {
          setAutoState("待完善");
          setAutoError(error.message);
        }),
      500,
    );
  }, [sync, syncDirty]);
  const modelCatalog = {
    catalogs,
    restoreModels: async (scope: string) => {
      const ids = await window.readfinch
        .call("cachedModels", { scope })
        .catch(() => null);
      setCatalogs((current) =>
        current[scope] === undefined ? { ...current, [scope]: ids } : current,
      );
    },
    fetchModels: async (profileId: string, expectedScope: string) => {
      await save();
      await flushCredentials();
      const ids = await window.readfinch.call("listModels", {
        profileId,
        expectedScope,
      });
      setCatalogs((current) => ({ ...current, [expectedScope]: ids }));
      return ids;
    },
  };
  const bindings = tab === "shortcuts" ? shortcutBindings(draft) : [];
  const shortcutErrors = snapshot.shortcutErrors.filter((error) =>
    bindings.some(({ id, key }) => id === error.id && key === error.key),
  );
  const shortcutError = (id: string) =>
    rejectedShortcut?.id === id
      ? { message: rejectedShortcut.message, rejected: true }
      : shortcutErrors.find((error) => error.id === id);
  function assignShortcut(id: string, shortcut: string) {
    const update = (current: Config) =>
      id.startsWith("action:")
        ? {
            ...current,
            actions: current.actions.map((item) =>
              "action:" + item.id === id ? { ...item, shortcut } : item,
            ),
          }
        : {
            ...current,
            shortcuts: { ...current.shortcuts, [id]: shortcut },
          };
    // Reject just the attempted binding. An invalid draft would also block
    // unrelated settings from autosaving until this shortcut was corrected.
    const conflict = shortcutConflict(update(draft));
    setRetriedShortcuts(false);
    if (conflict) {
      setRejectedShortcut({
        id,
        message: t(
          "未采用 {0}。{1}，已保留原设置。",
          formatShortcut(shortcut),
          conflict,
        ),
      });
      return;
    }
    setRejectedShortcut(undefined);
    setDraft(update);
  }
  const unavailable = autoState === "已保存" && shortcutErrors.length > 0;
  let draftWarning = "";
  if (autoState === "已保存") {
    if (tab === "text" && providerDraft) draftWarning = t("提供商草稿未保存");
    if (tab === "general" && exclusionEdit?.issue)
      draftWarning = t("排除名单未保存");
    if (tab === "actions" && iconDraft) draftWarning = t("图标 ID 未保存");
  }
  const unchanged =
    tab === "shortcuts" && rejectedShortcut && autoState === "已保存";
  async function retryShortcuts() {
    setRejectedShortcut(undefined);
    setRetriedShortcuts(false);
    const state = await perform(() => window.readfinch.call("retryShortcuts"));
    if (!state) return;
    onSnapshot(state);
    setRetriedShortcuts(true);
  }
  const titles: Record<Tab, [string, string]> = {
    tts: [t("文本转语音"), t("选择不同语言使用的声音，并试听朗读效果。")],
    general: [t("通用"), t("调整外观、语言与划词方式。")],
    text: [
      t("API 提供商"),
      t("接入伴读雀调用的 AI 服务，并为每项功能指定使用哪一个。"),
    ],
    ocr: [t("截图识别"), t("内置离线识别，也可选择自己的视觉服务。")],
    actions: [
      t("自定义 AI 指令"),
      t("为划词工具栏配置 AI 指令，自定义提示词、输出字段和结果版式。"),
    ],
    notes: [t("本地笔记库"), ""],
    shortcuts: [t("快捷键"), t("为取词、截图和每个指令设置全局快捷键。")],
    config: [t("配置管理"), t("导入、导出、恢复备份与 WebDAV 同步。")],
    about: [t("关于伴读雀"), ""],
  };
  if (tab === "about") return <About state={snapshot.updates} />;
  if (tab === "notes")
    return (
      <LocalNotebook
        books={snapshot.config.localNotebases}
        key={navigation?.request}
        noteId={navigation?.noteId}
      />
    );
  return (
    <div
      className={
        "page settings-page" +
        (tab === "text" ||
        tab === "tts" ||
        tab === "ocr" ||
        tab === "shortcuts" ||
        tab === "actions"
          ? " providers-page"
          : "")
      }
    >
      <header className="page-heading">
        <div>
          <h1>{titles[tab][0]}</h1>
          <p>{titles[tab][1]}</p>
        </div>
        <span
          className="autosave-state"
          role="status"
          data-warning={unavailable || !!draftWarning}
        >
          {autoState.includes("中") ? (
            <LoaderCircle size={13} className="spin" />
          ) : autoState === "已保存" &&
            !unavailable &&
            !draftWarning &&
            !unchanged ? (
            <Check size={13} />
          ) : null}
          {draftWarning ||
            (unavailable
              ? t("已保存 · {0} 个快捷键未生效", shortcutErrors.length)
              : unchanged
                ? t("快捷键未更改")
                : t(autoState))}
        </span>
      </header>
      <div aria-live="polite">
        {autoError &&
          !(tab === "shortcuts" && autoError.includes("快捷键")) && (
            <div className="alert error">{autoError}</div>
          )}
        {error && <div className="alert error">{t(error)}</div>}
        {message && <div className="alert success">{message}</div>}
      </div>
      {tab === "tts" && (
        <SpeechSettings
          config={draft}
          target={
            typeof navigation?.target === "object" &&
            "speechLanguage" in navigation.target
              ? navigation.target
              : undefined
          }
          flush={save}
          value={draft.tts}
          onChange={(tts) => setDraft((c) => ({ ...c, tts }))}
        />
      )}
      {tab === "actions" && (
        <Actions
          config={draft}
          onIconDraft={setIconDraft}
          focusId={navigation?.actionId}
          focusRequest={navigation?.request}
          onChange={setDraft}
          createRequest={
            navigation?.target === "new-action" ? navigation.request : 0
          }
          test={async (actionId) => {
            await save();
            await window.readfinch.call("panelOpen", {
              source: "action-test",
              actionId,
            });
          }}
        />
      )}
      {tab === "general" && (
        <>
          <section className="settings-card">
            <div className="section-heading">
              <div>
                <h3>{t("外观")}</h3>
                <p>{t("设置、划词工具栏和指令浮窗使用同一主题。")}</p>
              </div>
            </div>
            <div className="theme-options">
              {(
                [
                  ["light", t("浅色"), Sun],
                  ["dark", t("深色"), Moon],
                  ["system", t("跟随系统"), Monitor],
                ] as const
              ).map(([value, name, Icon]) => (
                <button
                  key={value}
                  className={
                    "theme-option " +
                    value +
                    (draft.appearance.theme === value ? " chosen" : "")
                  }
                  aria-pressed={draft.appearance.theme === value}
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      await save().catch(() => {});
                      const result = await window.readfinch.call("setTheme", {
                        theme: value,
                      });
                      setDraft((current) => ({
                        ...current,
                        appearance: { ...current.appearance, theme: value },
                      }));
                      onSnapshot(result);
                    })
                  }
                >
                  <span className="theme-preview">
                    <i />
                    <span>
                      <b />
                      <b />
                      <b />
                    </span>
                  </span>
                  <span>
                    <Icon size={16} />
                    {name}
                    {draft.appearance.theme === value && <Check size={15} />}
                  </span>
                </button>
              ))}
            </div>
            <div className="reading-size-row">
              <Field
                label={t("阅读字号 · ") + draft.appearance.fontSize + " px"}
              >
                <input
                  type="range"
                  min="12"
                  max="22"
                  value={draft.appearance.fontSize}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      appearance: {
                        ...draft.appearance,
                        fontSize: Number(e.target.value),
                      },
                    })
                  }
                />
              </Field>
              <span
                className="reading-size-sample"
                aria-hidden="true"
                style={{ fontSize: draft.appearance.fontSize }}
              >
                Aa {t("伴读雀")} 123
              </span>
            </div>
            <Field label={t("界面语言")}>
              <select
                aria-label={t("界面语言")}
                value={draft.appearance.language}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    appearance: {
                      ...draft.appearance,
                      language: e.target
                        .value as Config["appearance"]["language"],
                    },
                  })
                }
              >
                <option value="system">{t("跟随系统")}</option>
                <option value="zh-CN">简体中文</option>
                <option value="en">English</option>
              </select>
            </Field>
          </section>
          <section className="settings-card translation-languages">
            <h3>{t("翻译语言")}</h3>
            {(
              [
                [
                  "sourceLanguage",
                  "源语言",
                  "选择原文的语言，或自动检测所选文字。",
                ],
                [
                  "targetLanguage",
                  "目标语言",
                  "译文、词典释义和写作建议使用此语言。",
                ],
              ] as const
            ).map(([key, label, hint]) => (
              <label className="setting-row" key={key}>
                <span>
                  <strong>{t(label)}</strong>
                  <small>{t(hint)}</small>
                </span>
                <LanguageSelect
                  label={t(label)}
                  auto={key === "sourceLanguage"}
                  value={draft.defaults[key]}
                  onChange={(value) =>
                    setDraft((current) => ({
                      ...current,
                      defaults: { ...current.defaults, [key]: value },
                    }))
                  }
                />
              </label>
            ))}
          </section>
          <section className="settings-card cache-settings">
            <div className="setting-row">
              <div>
                <h3>{t("AI 结果缓存")}</h3>
                <p>
                  {t(
                    "相同请求在有效期内复用结果。缓存仅保存在内存中，退出应用后清空。",
                  )}
                </p>
              </div>
              <Toggle
                label={t("启用结果缓存")}
                checked={draft.cache.enabled}
                onChange={(enabled) =>
                  setDraft({ ...draft, cache: { ...draft.cache, enabled } })
                }
              />
            </div>
            <div className="cache-controls">
              <Field label={t("缓存时长")}>
                <select
                  aria-label={t("缓存时长")}
                  disabled={!draft.cache.enabled}
                  value={draft.cache.minutes}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      cache: {
                        ...draft.cache,
                        minutes: Number(e.target.value),
                      },
                    })
                  }
                >
                  {!cacheDurations.some(([n]) => n === draft.cache.minutes) && (
                    <option value={draft.cache.minutes} disabled>
                      {t("{0} 分钟（旧设置）", draft.cache.minutes)}
                    </option>
                  )}
                  {cacheDurations.map(([n, label]) => (
                    <option key={n} value={n}>
                      {t(label)}
                    </option>
                  ))}
                </select>
              </Field>
              <button
                className="secondary"
                onClick={() =>
                  void perform(
                    () => window.readfinch.call("clearCache"),
                    t("结果缓存已清空"),
                  )
                }
              >
                <Trash2 size={14} />
                {t("清空缓存")}
              </button>
            </div>
          </section>
          <section className="settings-card" id="toolbar-settings">
            <div className="setting-row">
              <div>
                <h3>{t("划词工具栏")}</h3>
                <p>{t("应用提供可读取的选中文字时出现；点击指令才会处理。")}</p>
              </div>
              <Toggle
                label={t("自动显示划词工具栏")}
                checked={draft.selection.automatic}
                onChange={(v) =>
                  setDraft({
                    ...draft,
                    selection: { ...draft.selection, automatic: v },
                  })
                }
              />
            </div>
            {snapshot.toolbarPausedUntil > Date.now() && (
              <div className="setting-row">
                <span>
                  {t("暂停至")}{" "}
                  {new Date(snapshot.toolbarPausedUntil).toLocaleTimeString(
                    [],
                    { hour: "2-digit", minute: "2-digit" },
                  )}
                </span>
                <button
                  className="secondary"
                  onClick={() =>
                    void perform(async () =>
                      onSnapshot(await window.readfinch.call("resumeToolbar")),
                    )
                  }
                >
                  {t("立即恢复")}
                </button>
              </div>
            )}
            {draft.selection.disabledToolbarApps.map((app) => (
              <div className="setting-row" key={app}>
                <span>{app}</span>
                <button
                  className="secondary"
                  aria-label={t("重新启用 ") + app}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      selection: {
                        ...draft.selection,
                        disabledToolbarApps:
                          draft.selection.disabledToolbarApps.filter(
                            (a) => a !== app,
                          ),
                      },
                    })
                  }
                >
                  {t("重新启用")}
                </button>
              </div>
            ))}
            <Field
              label={t("不启用划词的应用")}
              hint={
                snapshot.platform.startsWith("win32")
                  ? t("每行一个进程名，按名称包含匹配。可带 .exe 后缀。")
                  : t("每行一个进程名或应用标识，按名称包含匹配。")
              }
            >
              <ExcludedAppsInput
                apps={apps}
                edit={exclusionEdit}
                target={navigation?.target}
                onCommit={savePending}
                onChange={(edit) => {
                  setExclusionEdit(edit);
                  if (!edit || edit.issue || sameDraft(edit.names, apps))
                    return;
                  setDraft((current) => ({
                    ...current,
                    selection: {
                      ...current.selection,
                      excludedApps: edit.names,
                    },
                  }));
                }}
              />
            </Field>
            <p className="helper">{t(snapshot.nativeStatus)}</p>
            <p className="helper">
              {t(
                "图片、扫描 PDF 或无法划选的界面，使用“框选屏幕文字”快捷键或托盘入口。暂停自动划词仍可手动框选。",
              )}
            </p>
          </section>
          <section className="settings-card" aria-label={t("猜你想存")}>
            <div className="setting-row">
              <div>
                <h3>{t("猜你想存")}</h3>
                <p>
                  {t(
                    "翻译时，向推荐提供商请求最多两个值得复习的词或短语。勾选保存到指令对应的本地笔记本。",
                  )}
                </p>
              </div>
              <Toggle
                label={t("显示猜你想存")}
                checked={draft.noteSuggestion.enabled}
                onChange={(enabled) =>
                  setDraft({
                    ...draft,
                    noteSuggestion: { ...draft.noteSuggestion, enabled },
                  })
                }
              />
            </div>
            <div className="suggestion-settings">
              <Field label={t("推荐指令")}>
                <select
                  aria-label={t("推荐指令")}
                  value={selectedSuggestionAction?.id ?? ""}
                  disabled={!selectedSuggestionAction}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      noteSuggestion: {
                        ...draft.noteSuggestion,
                        actionId: e.target.value,
                      },
                    })
                  }
                >
                  {!selectedSuggestionAction && (
                    <option value="">{t("请先添加自定义 AI 指令")}</option>
                  )}
                  {draft.actions
                    .filter((a) => a.id !== "translate")
                    .map((action) => (
                      <option key={action.id} value={action.id}>
                        {actionLabel(action)}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label={t("推荐提供商")}>
                <ProviderSelect
                  config={draft}
                  label={t("推荐提供商")}
                  value={draft.noteSuggestion.providerId}
                  emptyLabel={t("跟随默认提供商")}
                  onChange={(id) =>
                    setDraft(assignProvider(draft, "noteSuggestion", id))
                  }
                />
              </Field>
            </div>
          </section>
        </>
      )}
      {tab === "shortcuts" && (
        <>
          <section className="settings-card shortcuts-page">
            <div className="shortcut-heading">
              <h3>{t("全局快捷键")}</h3>
              {unavailable && (
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() => void retryShortcuts()}
                >
                  <RefreshCw size={13} />
                  {t("重试注册")}
                </button>
              )}
            </div>
            {retriedShortcuts && autoState === "已保存" && (
              <p className="helper" role="status">
                {unavailable
                  ? t(
                      "仍有快捷键未生效。请更换组合键，或关闭占用它的应用后重试。",
                    )
                  : t("快捷键已全部生效。")}
              </p>
            )}
            {autoError.includes("快捷键") && (
              <div className="alert error" role="alert">
                {autoError}
              </div>
            )}
            <p className="helper">
              {t(
                "输入翻译可直接打开空白浮窗；选中文字后也可按指令快捷键处理。暂停自动划词时仍可使用。",
              )}
            </p>
            <div className="shortcut-section-label">{t("取词与入口")}</div>
            {Object.entries(draft.shortcuts).map(([key, value]) => (
              <div className="setting-row shortcut-row" key={key}>
                <strong>
                  {{
                    input: t("输入翻译"),
                    selection: t("选区指令菜单"),
                    capture: t("框选屏幕文字（OCR）"),
                    clipboard: t("读取剪贴板"),
                  }[key] ?? key}
                </strong>
                <ShortcutRecorder
                  label={
                    ({
                      input: t("输入翻译"),
                      selection: t("选区指令菜单"),
                      capture: t("框选屏幕文字（OCR）"),
                      clipboard: t("读取剪贴板"),
                    }[key] ?? key) +
                    (snapshot.interfaceLocale === "en" ? " shortcut" : "快捷键")
                  }
                  value={value}
                  error={shortcutError(key)}
                  onChange={(shortcut) => assignShortcut(key, shortcut)}
                />
              </div>
            ))}
            <div className="shortcut-section-label">{t("直接执行指令")}</div>
            {draft.actions.map((action) => (
              <div className="setting-row shortcut-row" key={action.id}>
                <div>
                  <strong>{actionLabel(action)}</strong>
                  {!action.enabled && <p>{t("指令已停用，快捷键不生效")}</p>}
                </div>
                <ShortcutRecorder
                  label={
                    actionLabel(action) +
                    (snapshot.interfaceLocale === "en" ? " shortcut" : "快捷键")
                  }
                  value={action.shortcut}
                  error={shortcutError("action:" + action.id)}
                  onChange={(shortcut) =>
                    assignShortcut("action:" + action.id, shortcut)
                  }
                />
              </div>
            ))}
            <p className="helper">
              {t(
                "点击输入框后按组合键即可自动保存。清空可停用快捷键。图片或不可选择的文字使用 OCR 框选。",
              )}
            </p>
          </section>
        </>
      )}
      {tab === "text" && (
        <Providers
          onDraftChange={setProviderDraft}
          providerTarget={navigation?.provider}
          providerRequest={navigation?.request}
          credentialIds={snapshot.credentialIds}
          config={draft}
          directory={directory}
          onChange={setDraft}
          savedEndpoints={Object.fromEntries(
            snapshot.config.providers.map((p) => [p.id, p.endpoint]),
          )}
          duplicate={async (id) =>
            perform(async () => {
              const state = await save();
              await flushCredentials();
              const result = await window.readfinch.call("duplicateProvider", {
                id,
                revision: state.revision,
              });
              latest.current.snapshot = result.snapshot;
              onSnapshot(result.snapshot);
              setDraft(result.snapshot.config);
              return result.id;
            })
          }
          credential={keyField}
          credentialVersions={keyVersions}
          busy={busy}
          {...modelCatalog}
          test={async (id) => {
            await save();
            await flushCredentials();
            return window.readfinch.call("testText", { profileId: id });
          }}
        />
      )}
      {tab === "ocr" && (
        <OcrSettings
          config={draft}
          onChange={setDraft}
          ready={snapshot.ocrReady}
          busy={busy}
          result={visionResult.text}
          complete={visionResult.complete}
          test={async (profileId) => {
            setError("");
            setBusy(true);
            setVisionResult({ text: "", complete: false });
            try {
              await save();
              await flushCredentials();
              const id = crypto.randomUUID();
              visionJob.current = id;
              await window.readfinch.call("testVision", { id, profileId });
            } catch (e) {
              setBusy(false);
              setError((e as Error).message);
            }
          }}
        />
      )}
      {tab === "config" && (
        <>
          <div className="info-strip">
            <Cloud size={23} />
            <div>
              <strong>{t("让配置跟随你，而内容留在本机。")}</strong>
              <p>
                {t(
                  "只同步服务定义、指令和偏好。API Key、图片、选中文字和模型文件不会上传。",
                )}
              </p>
            </div>
          </div>
          <section className="settings-card">
            <div className="setting-row">
              <div>
                <h3>{t("启用 WebDAV 同步")}</h3>
                <p>{t("按需手动同步，默认关闭。")}</p>
              </div>
              <Toggle
                label={t("启用 WebDAV 同步")}
                checked={sync.enabled}
                onChange={(v) => setSync({ ...sync, enabled: v })}
              />
            </div>
            <Field
              label={t("服务器地址")}
              hint={t("使用 HTTPS。服务器上的父目录需要预先建立。")}
            >
              <input
                placeholder="https://dav.example.com/"
                value={sync.url}
                onChange={(e) => setSync({ ...sync, url: e.target.value })}
              />
            </Field>
            <div className="form-grid">
              <Field label={t("用户名")}>
                <input
                  autoComplete="off"
                  value={sync.username}
                  onChange={(e) =>
                    setSync({ ...sync, username: e.target.value })
                  }
                />
              </Field>
              <Field label={t("密码 / 应用密码")}>
                <input
                  type="password"
                  autoComplete="off"
                  placeholder={
                    snapshot.sync.hasPassword
                      ? t("已保存，留空保持不变")
                      : t("输入应用密码")
                  }
                  value={sync.password}
                  onChange={(e) =>
                    setSync({ ...sync, password: e.target.value })
                  }
                />
              </Field>
            </div>
            <Field label={t("远程配置路径")}>
              <input
                value={sync.remotePath}
                onChange={(e) =>
                  setSync({ ...sync, remotePath: e.target.value })
                }
              />
            </Field>
            <div className="inline">
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void perform(async () => {
                    await saveDav();
                    setMessage(await window.readfinch.call("testSync"));
                  })
                }
              >
                {t("测试连接")}
              </button>
              <button
                className="primary"
                disabled={busy || !sync.enabled}
                onClick={() =>
                  void perform(async () => {
                    await saveDav();
                    const result = await window.readfinch.call("sync", {});
                    setSyncResult(result);
                    setMessage(result.message);
                  })
                }
              >
                <RefreshCw size={16} className={busy ? "spin" : ""} />
                {t("立即同步")}
              </button>
            </div>
            <p className="helper">
              {t("上次成功同步：")}
              {snapshot.sync.lastSync
                ? new Date(snapshot.sync.lastSync).toLocaleString()
                : t("尚未同步")}
            </p>
          </section>
          {syncResult?.status === "conflict" && (
            <section className="settings-card conflict">
              <Badge tone="amber">{t("需要选择")}</Badge>
              <h3>{t("两份配置，都已保留。")}</h3>
              <p>{syncResult.message}</p>
              <div className="conflict-columns">
                <div>
                  <h4>{t("这台设备")}</h4>
                  <p>
                    {syncResult.local?.actions.length} {t("个指令 ·")}{" "}
                    {syncResult.local?.providers.length} {t("个服务商")}
                  </p>
                  <pre>{JSON.stringify(syncResult.local, null, 2)}</pre>
                </div>
                <div>
                  <h4>{t("远程设备")}</h4>
                  <p>
                    {syncResult.remoteDeleted
                      ? t("远程文件已删除")
                      : t(
                          "{0} 个指令 · {1} 个服务商",
                          syncResult.remote?.actions.length,
                          syncResult.remote?.providers.length,
                        )}
                  </p>
                  <pre>{JSON.stringify(syncResult.remote, null, 2)}</pre>
                </div>
              </div>
              <div className="inline">
                {(["local", "remote"] as const).map((choice) => (
                  <button
                    className={choice === "local" ? "primary" : "secondary"}
                    key={choice}
                    disabled={
                      busy || (choice === "remote" && syncResult.remoteDeleted)
                    }
                    onClick={() =>
                      void perform(async () => {
                        const result = await window.readfinch.call("sync", {
                          resolution: choice,
                          token: syncResult.token,
                        });
                        setSyncResult(result);
                        setMessage(result.message);
                      })
                    }
                  >
                    {choice === "local" ? t("保留本机配置") : t("使用远程配置")}
                  </button>
                ))}
              </div>
              <p className="helper">
                {t(
                  "应用前会重新检查远程版本。备份可在本机数据目录的 backups 中找到。",
                )}
              </p>
            </section>
          )}
        </>
      )}
      {tab === "config" && (
        <>
          <section className="settings-card">
            <h3>{t("导入与导出")}</h3>
            <p>{t("版本化 JSON 包含指令、提示词、模型配置、外观和快捷键。")}</p>
            <div className="transfer-grid">
              <div>
                <Download size={25} />
                <h3>{t("导出配置")}</h3>
                <p>{t("可阅读、可备份。凭据和本机路径不会导出。")}</p>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    transfer(async () => {
                      await save();
                      const file = await window.readfinch.call("exportConfig");
                      if (file) return t("已导出到 ") + file;
                    })
                  }
                >
                  {t("导出 JSON")}
                  <ArrowRight size={15} />
                </button>
              </div>
              <div>
                <Upload size={25} />
                <h3>{t("导入配置")}</h3>
                <p>{t("先检查内容和快捷键，再决定合并或替换。")}</p>
                <button
                  className="secondary"
                  disabled={busy}
                  ref={chooseFile}
                  onClick={() => {
                    setImported(null);
                    transfer(async () => {
                      await save();
                      setImported(await window.readfinch.call("previewImport"));
                    });
                  }}
                >
                  {t("选择文件")}
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          </section>
          {fileNotice && (
            <div
              ref={transferStatus}
              className={"alert " + (fileNotice.error ? "error" : "success")}
              role={fileNotice.error ? "alert" : "status"}
            >
              {fileNotice.text}
            </div>
          )}
          {imported && imported.revision === snapshot.revision && (
            <section className="settings-card">
              <h3>
                {t("导入预览 · schema v")}
                {imported.config.schemaVersion}
              </h3>
              <p>
                <bdi>{imported.fileName}</bdi> ·{" "}
                {t(
                  "{0} 个指令 · {1} 个服务商",
                  imported.config.actions.length,
                  imported.config.providers.length,
                )}
              </p>
              {imported.shortcuts.map((s) => (
                <div className="setting-row compact-row" key={s.name}>
                  <span>{s.name}</span>
                  <kbd>{s.key}</kbd>
                </div>
              ))}
              <div className="alert">
                {imported.config.providers
                  .filter((p) => imported.missingProviderIds.includes(p.id))
                  .map((p) => (
                    <p key={p.id}>
                      <bdi>{providerName(p)}</bdi>
                      {t("：需要在本机配置 API Key")}
                    </p>
                  ))}
                <p>
                  {t("API Key 和 WebDAV 凭据不随配置迁移；离线 OCR 已内置")}
                </p>
              </div>
              <p className="helper">
                {t(
                  "合并：相同 ID 使用导入值，保留其他项目。替换：完整采用导入内容，并创建恢复备份。系统快捷键占用情况将在应用后检测。",
                )}
              </p>
              <div className="inline">
                {(["merge", "replace"] as const).map((mode) => (
                  <button
                    className={mode === "merge" ? "primary" : "secondary"}
                    key={mode}
                    disabled={busy}
                    onClick={() =>
                      transfer(async () => {
                        try {
                          onSnapshot(
                            await window.readfinch.call("applyImport", {
                              token: imported.token,
                              mode,
                              revision: imported.revision,
                            }),
                          );
                          return t("配置导入成功，旧配置已备份");
                        } finally {
                          setImported(null);
                        }
                      })
                    }
                  >
                    {mode === "merge" ? t("合并配置") : t("备份并替换")}
                  </button>
                ))}
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => {
                    setImported(null);
                    chooseFile.current?.focus();
                  }}
                >
                  {t("取消")}
                </button>
              </div>
            </section>
          )}
          <section className="settings-card">
            <div className="setting-row">
              <div>
                <h3>{t("本机存储与恢复")}</h3>
                <p>
                  {t(
                    "凭据、同步基线和配置备份保存在本机；离线 OCR 随应用内置。",
                  )}
                </p>
              </div>
              <button
                className="secondary"
                onClick={() => void window.readfinch.call("openData")}
              >
                {t("打开数据目录")}
              </button>
            </div>
          </section>
        </>
      )}
      {tab !== "actions" && (
        <footer className="settings-footnote">
          <KeyRound size={14} />
          {t("凭据以明文保存在本机，不参与配置导出或同步")}
        </footer>
      )}
    </div>
  );
}
