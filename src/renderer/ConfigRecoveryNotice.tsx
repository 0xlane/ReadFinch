import { FolderOpen, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import type { ConfigRecovery } from "../shared/api";
import { t } from "../shared/i18n";
import "./config-recovery.css";

export function ConfigRecoveryNotice({
  recovery,
}: {
  recovery: ConfigRecovery;
}) {
  const [dismissed, setDismissed] = useState(false);
  const [error, setError] = useState("");
  if (dismissed) return null;
  const restored = recovery.source === "backup";
  return (
    <section className="alert config-recovery" role="alert">
      <TriangleAlert size={18} aria-hidden="true" />
      <div>
        <strong>
          {restored ? t("已从备份恢复配置") : t("已使用默认配置")}
        </strong>
        <p>
          {restored
            ? t("启动时无法读取配置，已保留原文件。请核对提供商和快捷键。")
            : t(
                "没有可用的配置备份，已保留原文件。自动划词已关闭，请核对排除名单后再开启。",
              )}
        </p>
        <button
          className="text-button"
          title={recovery.originalFile}
          onClick={() => {
            setError("");
            void window.readfinch
              .call("openData", { recovery: true })
              .catch((e) => setError(e.message));
          }}
        >
          <FolderOpen size={15} />
          {t("定位原文件")}
        </button>
        {error && <p role="status">{error}</p>}
      </div>
      <button
        className="icon-button"
        aria-label={t("关闭通知")}
        title={t("关闭通知")}
        onClick={() => setDismissed(true)}
      >
        <X size={16} />
      </button>
    </section>
  );
}
