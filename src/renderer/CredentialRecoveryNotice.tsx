import { FolderOpen, RotateCw, TriangleAlert } from "lucide-react";
import { useState } from "react";
import type { Snapshot } from "../shared/api";
import { t } from "../shared/i18n";
import "./config-recovery.css";

export function CredentialRecoveryLink({ id }: { id?: string }) {
  return (
    <button
      type="button"
      id={id}
      className="text-button credential-link"
      onClick={() => {
        const retry = document.getElementById("credential-retry");
        retry?.focus({ preventScroll: true });
        retry?.closest("section")?.scrollIntoView({ block: "center" });
      }}
    >
      <TriangleAlert size={14} aria-hidden="true" />
      {t("凭据暂不可用，前往恢复")}
    </button>
  );
}

export function CredentialRecoveryNotice({
  file,
}: {
  file: NonNullable<Snapshot["credentialIssue"]>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function retry() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await window.readfinch.call("retryCredentials");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="alert config-recovery credential-recovery" role="alert">
      <TriangleAlert size={18} aria-hidden="true" />
      <div>
        <strong>{t("无法读取本机凭据")}</strong>
        <p>
          {t(
            "原文件未修改。修复后可重新加载密钥、请求头和 WebDAV 密码。离线识别和本地笔记仍可用。",
          )}
        </p>
        <div className="credential-actions">
          <button
            type="button"
            id="credential-retry"
            className="text-button"
            disabled={busy}
            onClick={retry}
          >
            <RotateCw size={15} aria-hidden="true" />
            {busy ? t("读取中…") : t("重新读取凭据")}
          </button>
          <button
            type="button"
            className="text-button"
            title={file}
            onClick={() => {
              setError("");
              void window.readfinch
                .call("openData", { recovery: "credentials" })
                .catch((e) => setError(e.message));
            }}
          >
            <FolderOpen size={15} aria-hidden="true" />
            {t("定位原文件")}
          </button>
        </div>
        {error && <p role="status">{error}</p>}
      </div>
    </section>
  );
}
