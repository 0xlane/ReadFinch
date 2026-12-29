import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { ImportPreview } from "../shared/api";
import type { Config } from "../shared/config";
import { t } from "../shared/i18n";
import { backupLabel } from "./ConfigBackups";
import { ConfigChanges } from "./ConfigChanges";

export function ConfigImportPreview({
  preview,
  local,
  busy,
  cancel,
  children,
}: {
  preview: ImportPreview;
  local: Config;
  busy: boolean;
  cancel: () => void;
  children: ReactNode;
}) {
  const section = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    section.current?.focus({ preventScroll: true });
    section.current?.scrollIntoView({ block: "start" });
  }, [preview.token]);
  return (
    <section
      ref={section}
      tabIndex={-1}
      className="settings-card config-import"
      aria-labelledby="import-title"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) {
          event.preventDefault();
          event.stopPropagation();
          cancel();
        }
      }}
    >
      <h3 id="import-title">
        {preview.backup ? t("恢复预览 · schema v") : t("导入预览 · schema v")}
        {preview.config.schemaVersion}
      </h3>
      <p>
        <bdi title={preview.fileName}>
          {preview.backup ? backupLabel(preview.backup) : preview.fileName}
        </bdi>
      </p>
      <ConfigChanges
        local={local}
        config={preview.config}
        checks={preview}
        canMerge={!preview.backup && !preview.mergeError}
      />
      {preview.identical ? (
        <p role="status">{t("与当前配置相同，无需更改。")}</p>
      ) : preview.backup ? (
        <p>{t("恢复前会先备份当前配置。本机凭据和已收藏的笔记不受影响。")}</p>
      ) : preview.mergeError ? (
        <>
          <div className="alert error" role="alert">
            {t("无法合并。{0}", preview.mergeError)}
          </div>
          <p>{t("替换前会备份当前配置。本机凭据和已收藏的笔记不受影响。")}</p>
        </>
      ) : preview.mergeUnchanged ? (
        <p role="status">{t("合并不会更改当前配置。替换前会先备份。")}</p>
      ) : (
        <p>
          {t(
            "两种方式都会先备份，再采用文件中的设置和同 ID 的项目。本机凭据和已收藏的笔记不受影响。",
          )}
        </p>
      )}
      <div className="inline">
        {!preview.identical && children}
        <button className="secondary" disabled={busy} onClick={cancel}>
          {preview.identical ? t("关闭") : t("取消")}
        </button>
      </div>
    </section>
  );
}
