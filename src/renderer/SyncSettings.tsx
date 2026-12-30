import { useLayoutEffect, useRef, useState } from "react";
import { RefreshCw, LoaderCircle } from "lucide-react";
import type { Snapshot, SyncResult } from "../shared/api";
import type { Config } from "../shared/config";
import { t } from "../shared/i18n";
import { guardToggleKey, isComposing } from "./keyboard";
import { Field, Toggle, Badge } from "./ui";
import { ConfigChanges } from "./ConfigChanges";
import { CredentialRecoveryLink } from "./CredentialRecoveryNotice";
import "./sync-settings.css";

type Draft = Snapshot["sync"] & { password: string };
type Operation = "test" | "sync" | "local" | "remote";
type Feedback = SyncResult | { status: "tested" | "error"; message: string };

function FullSettings({ local, remote }: { local: Config; remote: Config }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="sync-full"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{t("查看完整配置（JSON）")}</summary>
      {open && (
        <div className="conflict-columns">
          <div>
            <h4>{t("这台设备")}</h4>
            <pre tabIndex={0} aria-label={t("这台设备")}>
              {JSON.stringify(local, null, 2)}
            </pre>
          </div>
          <div>
            <h4>{t("远程配置")}</h4>
            <pre tabIndex={0} aria-label={t("远程配置")}>
              {JSON.stringify(remote, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </details>
  );
}

export function SyncSettings({
  saved,
  credentialsUnavailable,
  sync,
  change,
  busy,
  perform,
  saveDav,
  saveConfig,
}: {
  saved: Snapshot["sync"];
  credentialsUnavailable: boolean;
  sync: Draft;
  change: (next: Draft) => void;
  busy: boolean;
  perform: (fn: () => Promise<void>) => Promise<unknown>;
  saveDav: () => Promise<void>;
  saveConfig: () => Promise<unknown>;
}) {
  const [result, setResult] = useState<Feedback>();
  const [operation, setOperation] = useState<Operation>();
  const testButton = useRef<HTMLButtonElement>(null);
  const syncButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const feedback = useRef<HTMLElement>(null);
  const shown = useRef<Feedback>(undefined);
  const conflict = result?.status === "conflict";
  useLayoutEffect(() => {
    const section = feedback.current;
    if (!result || !section || busy || shown.current === result) return;
    shown.current = result;
    // Respect a reader who has already moved to a different control.
    if (
      document.activeElement !== document.body &&
      document.activeElement !== trigger.current &&
      !section.contains(document.activeElement)
    )
      return;
    if (conflict) section.focus({ preventScroll: true });
    else trigger.current?.focus({ preventScroll: true });
    section.scrollIntoView({ block: conflict ? "start" : "nearest" });
  }, [busy, conflict, result]);
  function setSync(next: Draft) {
    setResult(undefined);
    change(next);
  }
  function cancel() {
    setResult(undefined);
    syncButton.current?.focus({ preventScroll: true });
    syncButton.current?.scrollIntoView({ block: "nearest" });
  }
  function run(choice: Operation) {
    if (busy) return;
    trigger.current =
      choice === "test" ? testButton.current : syncButton.current;
    void perform(async () => {
      setOperation(choice);
      if (choice === "test" || choice === "sync") setResult(undefined);
      try {
        if (!sync.url.trim()) throw Error(t("请填写 WebDAV 服务器地址。"));
        if (choice !== "test") await saveConfig();
        if (choice === "test" || choice === "sync") await saveDav();
        if (choice === "test") {
          setResult(await window.readfinch.call("testSync"));
          return;
        }
        setResult(
          await window.readfinch.call(
            "sync",
            choice === "sync"
              ? {}
              : {
                  resolution: choice,
                  token:
                    result?.status === "conflict" ? result.token : undefined,
                },
          ),
        );
      } catch (error) {
        setResult({ status: "error", message: (error as Error).message });
      } finally {
        setOperation(undefined);
      }
    });
  }
  return (
    <>
      <section className="settings-card" id="webdav-settings">
        {saved.settingsUnavailable && (
          <p className="alert" role="alert">
            {t(
              "本机 WebDAV 设置无法读取，同步已关闭。重新填写设置时会先备份原文件。",
            )}
          </p>
        )}
        <div className="setting-row">
          <div>
            <h3>{t("启用 WebDAV 同步")}</h3>
            <p>{t("按需手动同步，默认关闭。")}</p>
          </div>
          <Toggle
            disabled={busy}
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
            disabled={busy}
            placeholder="https://dav.example.com/"
            value={sync.url}
            onChange={(e) => setSync({ ...sync, url: e.target.value })}
          />
        </Field>
        <div className="form-grid">
          <Field label={t("用户名")}>
            <input
              disabled={busy}
              autoComplete="off"
              value={sync.username}
              onChange={(e) => setSync({ ...sync, username: e.target.value })}
            />
          </Field>
          <Field label={t("密码 / 应用密码")}>
            {credentialsUnavailable ? (
              <CredentialRecoveryLink />
            ) : (
              <input
                disabled={busy}
                type="password"
                autoComplete="off"
                placeholder={
                  saved.hasPassword
                    ? t("已保存，留空保持不变")
                    : t("输入应用密码")
                }
                value={sync.password}
                onChange={(e) => setSync({ ...sync, password: e.target.value })}
              />
            )}
          </Field>
        </div>
        <Field label={t("远程配置路径")}>
          <input
            disabled={busy}
            value={sync.remotePath}
            onChange={(e) => setSync({ ...sync, remotePath: e.target.value })}
          />
        </Field>

        <div className="inline">
          <button
            className="secondary"
            disabled={busy || credentialsUnavailable}
            ref={testButton}
            onKeyDown={guardToggleKey}
            onClick={() => run("test")}
          >
            {operation === "test" && (
              <LoaderCircle size={16} className="spin" />
            )}
            {t("测试连接")}
          </button>
          <button
            className="primary"
            disabled={busy || credentialsUnavailable || !sync.enabled}
            ref={syncButton}
            onKeyDown={guardToggleKey}
            onClick={() => run("sync")}
          >
            <RefreshCw
              size={16}
              className={operation && operation !== "test" ? "spin" : ""}
            />
            {t("立即同步")}
          </button>
        </div>
        {result && !conflict && (
          <section
            className={
              "alert sync-feedback " +
              (result.status === "error"
                ? "error"
                : result.status === "limited"
                  ? ""
                  : "success")
            }
            ref={feedback}
            role={result.status === "error" ? "alert" : "status"}
          >
            {result.message}
          </section>
        )}
        {saved.historyUnavailable ? (
          <p className="alert" role="status">
            {t(
              "无法读取上次同步记录。下次同步时，若两端配置不同，需先选择保留哪一份。",
            )}
          </p>
        ) : (
          <p className="helper">
            {t("上次成功同步：")}
            {saved.lastSync
              ? new Date(saved.lastSync).toLocaleString(
                  document.documentElement.lang,
                )
              : t("尚未同步")}
          </p>
        )}
      </section>
      {result?.status === "conflict" && (
        <section
          className="settings-card conflict"
          ref={feedback}
          tabIndex={-1}
          aria-labelledby="sync-conflict-title"
          onKeyDown={(event) => {
            if (
              event.key !== "Escape" ||
              busy ||
              isComposing(event.nativeEvent)
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            cancel();
          }}
        >
          <Badge tone="amber">{t("需要选择")}</Badge>
          <h3 id="sync-conflict-title">
            {result.remoteDeleted
              ? t("远程文件不存在")
              : t("两份配置，都已保留。")}
          </h3>
          <p>{result.message}</p>
          {result.remoteDeleted ? (
            <p>
              <bdi>{sync.remotePath}</bdi>
            </p>
          ) : (
            result.local &&
            result.remote && (
              <div className="config-import sync-changes" key={result.token}>
                <h4>{t("采用远程配置后，本机将发生以下变化")}</h4>
                {result.checks && (
                  <ConfigChanges
                    local={result.local}
                    config={result.remote}
                    checks={result.checks}
                    changesOnly
                  />
                )}
                <FullSettings local={result.local} remote={result.remote} />
              </div>
            )
          )}
          {result.uploadBlocked && (
            <p id="sync-upload-blocked" className="alert">
              {t(
                "服务器未提供强 ETag，无法安全覆盖远程文件。取消可保留两端现状。",
              )}
            </p>
          )}
          <div className="inline">
            <button
              className={result.remoteDeleted ? "primary" : "secondary"}
              disabled={busy || result.uploadBlocked}
              aria-describedby={
                result.uploadBlocked ? "sync-upload-blocked" : undefined
              }
              onClick={() => run("local")}
              onKeyDown={guardToggleKey}
            >
              {result.remoteDeleted
                ? t("创建远程文件")
                : t("用本机配置覆盖远程")}
            </button>
            {!result.remoteDeleted && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => run("remote")}
                onKeyDown={guardToggleKey}
              >
                {t("用远程配置覆盖本机")}
              </button>
            )}
            <button className="secondary" disabled={busy} onClick={cancel}>
              {t("取消")}
            </button>
          </div>
          <p className="helper">
            {t(
              "应用前会重新检查远程版本。备份可在本机数据目录的 backups 中找到。",
            )}
          </p>
        </section>
      )}
    </>
  );
}
