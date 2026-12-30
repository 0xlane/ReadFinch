import { t, setLocale } from "../shared/i18n";
import { withProviderNames } from "../shared/provider-labels";
import { useSpeechEvents } from "./speech";
import { SelectionToolbar } from "./SelectionToolbar";
import { toolbarInactiveReason } from "../shared/toolbar";

import { useEffect, useState, useRef, useMemo } from "react";
import {
  SlidersHorizontal,
  Server,
  AudioLines,
  ScanLine,
  WandSparkles,
  FolderSync,
  ArrowLeft,
  Minus,
  X,
  Circle,
  Keyboard,
  LibraryBig,
  Info,
} from "lucide-react";
import type { SettingsLocation, Snapshot } from "../shared/api";
import { Settings } from "./Settings";
import { SettingsSearch } from "./SettingsSearch";
import { pageNames, type SettingMatch } from "../shared/settings-search";
import { CaptureOverlay } from "./Capture";
import { CaptureNotice } from "./ReadingNotice";
import { InteractionPanel } from "./InteractionPanel";
import { BrandMark } from "./ui";
import { useDesktop } from "./useDesktop";
import { PermissionNotice } from "./PermissionNotice";
import { ConfigRecoveryNotice } from "./ConfigRecoveryNotice";
import { CredentialRecoveryNotice } from "./CredentialRecoveryNotice";
import { dismissPanelSelect, panelSelectEvents } from "./panel-select";

const navigation = [
  ["general", SlidersHorizontal],
  ["text", Server],
  ["tts", AudioLines],
  ["ocr", ScanLine],
  ["actions", WandSparkles],
  ["shortcuts", Keyboard],
  ["config", FolderSync],
] as const;

function SettingsApp({
  snapshot,
  onSnapshot,
}: {
  snapshot: Snapshot;
  onSnapshot: (value: Snapshot) => void;
}) {
  const [location, setLocation] = useState<
    SettingsLocation & { match?: SettingMatch }
  >({
    tab: "general",
    request: 0,
  });
  const tab = location.tab;
  const searchConfig = useMemo(
    () => withProviderNames(snapshot.config, snapshot.interfaceLocale),
    [snapshot.config, snapshot.interfaceLocale],
  );
  const [setupId, setSetupId] = useState<string>();
  const [returning, setReturning] = useState(false);
  const flushSetup = useRef<() => Promise<boolean>>(null);
  async function returnToPanel() {
    if (!setupId || returning) return;
    setReturning(true);
    try {
      if (await flushSetup.current?.())
        await window.readfinch.call("window", {
          command: "returnToPanel",
          sessionId: setupId,
        });
    } finally {
      setReturning(false);
    }
  }
  const nativeMacControls = snapshot.platform.startsWith("darwin");
  const content = useRef<HTMLElement>(null);
  useEffect(() => {
    const match = location.match;
    if (!match?.selector && !match?.shortcutId) {
      if (location.target || location.provider) return;
      content.current?.scrollTo({ top: 0 });
      return;
    }
    let highlighted: HTMLElement | null = null;
    let timer: number;
    const frame = requestAnimationFrame(() => {
      const page = content.current;
      if (!page) return;
      highlighted = match.shortcutId
        ? document.getElementById(match.shortcutId)
        : page.querySelector<HTMLElement>(match.selector!);
      // Some fields are unavailable for a translation-only provider.
      highlighted ??= page.querySelector(
        match.advanced ? ".provider-advanced" : ".page-heading",
      );
      if (!highlighted) return;
      highlighted.scrollIntoView({
        block:
          highlighted.offsetHeight > page.clientHeight ? "start" : "center",
      });
      highlighted.classList.add("setting-found");
      timer = window.setTimeout(
        () => highlighted?.classList.remove("setting-found"),
        2200,
      );
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      highlighted?.classList.remove("setting-found");
    };
  }, [location]);
  useEffect(() => {
    let current = true;
    function navigate(value: SettingsLocation) {
      setSetupId(value.setupSessionId);
      setLocation(value);
    }
    void window.readfinch.call("settingsLocation").then((v) => {
      if (current) navigate(v);
    });
    const off = window.readfinch.on("settings", (v) => {
      current = false;
      dismissPanelSelect();
      navigate(v);
    });
    const offSetup = window.readfinch.on("setupEnded", () =>
      setSetupId(undefined),
    );
    const offHidden = window.readfinch.on("hidden", dismissPanelSelect);
    window.addEventListener("blur", dismissPanelSelect);
    return () => {
      current = false;
      off();
      offSetup();
      offHidden();
      window.removeEventListener("blur", dismissPanelSelect);
    };
  }, []);
  const inactive = toolbarInactiveReason(
    snapshot.config,
    snapshot.toolbarPausedUntil,
  );
  return (
    <div className="settings-shell" {...panelSelectEvents}>
      <header className="window-titlebar">
        <BrandMark />
        <span>
          {t("伴读雀")} <span className="muted">{t("设置")}</span>
        </span>
        <div className="grow" />
        <SettingsSearch
          config={searchConfig}
          mac={nativeMacControls}
          navigate={(match) =>
            setLocation((current) => ({
              tab: match.tab,
              request: current.request + 1,
              actionId: match.actionId,
              match,
            }))
          }
        />
        {setupId && (
          <button
            className="text-button setup-return"
            disabled={returning}
            onClick={() => void returnToPanel()}
          >
            <ArrowLeft size={14} />
            {t("返回浮窗")}
          </button>
        )}
        {!nativeMacControls && (
          <>
            <button
              className="window-control"
              aria-label={t("最小化")}
              onClick={() =>
                void window.readfinch.call("window", { command: "minimize" })
              }
            >
              <Minus size={16} />
            </button>
            <button
              className="window-control close-control"
              aria-label={t("关闭设置")}
              title={setupId ? t("返回浮窗") : t("关闭后继续在托盘运行")}
              onClick={() =>
                void window.readfinch.call("window", { command: "close" })
              }
            >
              <X size={17} />
            </button>
          </>
        )}
      </header>
      <aside className="settings-sidebar">
        <div className="sidebar-scroll">
          <div className="sidebar-label">{t("偏好设置")}</div>
          <nav aria-label={t("设置分类")}>
            {navigation.map(([id, Icon]) => (
              <button
                key={id}
                aria-label={t(pageNames[id])}
                title={t(pageNames[id])}
                aria-current={tab === id ? "page" : undefined}
                className={tab === id ? "selected" : ""}
                onClick={() => setLocation({ tab: id, request: 0 })}
              >
                <Icon size={17} />
                <span>{t(pageNames[id])}</span>
              </button>
            ))}
          </nav>
          <div className="sidebar-label library-label">{t("资料库")}</div>
          <nav aria-label={t("资料库")}>
            <button
              aria-label={t("本地笔记库")}
              title={t("本地笔记库")}
              aria-current={tab === "notes" ? "page" : undefined}
              className={tab === "notes" ? "selected" : ""}
              onClick={() => setLocation({ tab: "notes", request: 0 })}
            >
              <LibraryBig size={17} />
              <span>{t("本地笔记库")}</span>
            </button>
          </nav>
        </div>
        <nav className="sidebar-system" aria-label={t("应用信息")}>
          {([["about", "关于", Info]] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              aria-label={t(label)}
              title={t(label)}
              aria-current={tab === id ? "page" : undefined}
              className={tab === id ? "selected" : ""}
              onClick={() => setLocation({ tab: id, request: 0 })}
            >
              <Icon size={17} />
              <span>{t(label)}</span>
              {["available", "downloaded"].includes(
                snapshot.updates.status,
              ) && <span className="sidebar-update-dot" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="native-state" title={t(snapshot.nativeStatus)}>
            <Circle
              size={7}
              fill="currentColor"
              className={
                !inactive && snapshot.nativeState === "ready"
                  ? "available"
                  : "muted"
              }
            />
            <span>
              {inactive
                ? t(inactive)
                : snapshot.nativeState === "ready"
                  ? t("划词服务运行中")
                  : snapshot.nativeState === "starting"
                    ? t("正在连接划词服务")
                    : snapshot.permissions?.accessibility === false ||
                        (snapshot.platform.startsWith("darwin") &&
                          snapshot.nativeState === "limited")
                      ? t("需要辅助功能权限")
                      : t("划词服务需检查")}
            </span>
          </div>
          <span className="app-version">
            {t("伴读雀")} {snapshot.version}
          </span>
        </div>
      </aside>
      <main className="settings-content" ref={content}>
        {snapshot.recovery && (
          <ConfigRecoveryNotice recovery={snapshot.recovery} />
        )}
        {snapshot.credentialIssue && (
          <CredentialRecoveryNotice file={snapshot.credentialIssue} />
        )}
        <PermissionNotice snapshot={snapshot} tab={tab} />
        <Settings
          snapshot={snapshot}
          onSnapshot={onSnapshot}
          flushSetup={flushSetup}
          initialTab={tab}
          navigation={location}
        />
      </main>
      <CaptureNotice />
    </div>
  );
}

export function App() {
  useSpeechEvents();
  const mode = new URLSearchParams(location.search).get("mode") ?? "main";
  const { snapshot, setSnapshot, error } = useDesktop();
  useEffect(() => {
    document.documentElement.dataset.mode = mode;
  }, [mode]);
  if (snapshot) {
    setLocale(snapshot.interfaceLocale);
    document.documentElement.lang = snapshot.interfaceLocale;
    document.documentElement.dataset.platform =
      snapshot.platform.split(" / ")[0];
  }
  useEffect(() => {
    document.title = t("伴读雀");
  }, [snapshot?.interfaceLocale]);
  if (!snapshot)
    return (
      <div className="boot-message" role="status">
        {error || t("正在载入…")}
      </div>
    );
  if (mode === "pill" || mode === "toolbar-menu")
    return (
      <SelectionToolbar
        config={snapshot.config}
        surface={mode === "pill" ? "bar" : "menu"}
      />
    );
  if (mode === "capture") return <CaptureOverlay />;
  if (mode === "panel") return <InteractionPanel snapshot={snapshot} />;
  return <SettingsApp snapshot={snapshot} onSnapshot={setSnapshot} />;
}
