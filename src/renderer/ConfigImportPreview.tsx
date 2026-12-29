import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import type { ImportPreview } from "../shared/api";
import type { Config } from "../shared/config";
import { sameDraft } from "../shared/draft";
import { actionLabel, t } from "../shared/i18n";
import { providerName } from "../shared/provider-labels";
import { backupLabel } from "./ConfigBackups";
import { ConfigSettingChanges } from "./ConfigSettingChanges";
import "./config-import.css";

type Named = { id: string; name: string };

function changes<T extends Named>(local: T[], incoming: T[]) {
  const remaining = new Map(local.map((entry) => [entry.id, entry]));
  const shared = incoming.filter((entry) => remaining.has(entry.id));
  const ids = new Set(shared.map((entry) => entry.id));
  const rows = incoming.map((entry) => {
    const previous = remaining.get(entry.id);
    remaining.delete(entry.id);
    return {
      entry,
      previous,
      status: !previous ? "新增" : sameDraft(entry, previous) ? "相同" : "更新",
    };
  });
  return {
    total: incoming.length,
    added: rows.filter((r) => r.status === "新增").length,
    updated: rows.filter((r) => r.status === "更新").length,
    localOnly: remaining.size,
    reordered: local
      .filter((entry) => ids.has(entry.id))
      .some((entry, i) => entry.id !== shared[i].id),
    rows: [
      ...rows,
      ...Array.from(remaining.values(), (entry) => ({
        entry,
        previous: undefined,
        status: "仅本机",
      })),
    ],
  };
}

function ItemList<T extends Named>({
  title,
  items,
  label = (entry) => entry.name,
  missing,
}: {
  title: string;
  items: ReturnType<typeof changes<T>>;
  label?: (entry: T) => string;
  missing?: Set<string>;
}) {
  if (!items.rows.length) return null;
  const summary = [
    items.added ? t("新增 {0}", items.added) : "",
    items.updated ? t("更新 {0}", items.updated) : "",
    items.localOnly ? t("仅本机 {0}", items.localOnly) : "",
    items.reordered ? t("顺序不同") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <details>
      <summary>
        {title} ({items.total}) <span>{summary || t("相同")}</span>{" "}
        {!!missing?.size && (
          <strong>{t("{0} 个账号需要 API Key", missing.size)}</strong>
        )}
      </summary>
      {items.rows.map(({ entry, previous, status }) => (
        <div className="import-item" key={entry.id}>
          <span className="badge">{t(status)}</span>
          <div>
            {previous && label(previous) !== label(entry) && (
              <>
                <bdi>{label(previous)}</bdi> →{" "}
              </>
            )}
            <bdi>{label(entry)}</bdi>
            {"enabled" in entry && !entry.enabled && (
              <span> · {t("已停用")}</span>
            )}
            {missing?.has(entry.id) && (
              <strong>{t("：需要在本机配置 API Key")}</strong>
            )}
          </div>
        </div>
      ))}
    </details>
  );
}

function ShortcutChanges({ preview }: { preview: ImportPreview }) {
  const rows = preview.shortcuts;
  if (!rows.length) return null;
  const active = rows.filter((row) => row.key);
  const added = active.filter((row) => !row.previous).length;
  const changed = active.filter(
    (row) => row.previous && row.previous !== row.key,
  ).length;
  const retained = (row: (typeof rows)[number]) =>
    row.localOnly && !preview.backup;
  const onReplace = rows.filter(retained).length;
  const disabled = rows.length - active.length - onReplace;
  const summary = [
    added ? t("新增 {0}", added) : "",
    changed ? t("更新 {0}", changed) : "",
  ].filter(Boolean);
  return (
    <details className="import-shortcuts">
      <summary>
        {t("快捷键")} ({active.length}){" "}
        {!!summary.length && <span>{summary.join(" · ")}</span>}{" "}
        {!!disabled && <strong>{t("将停用 {0}", disabled)}</strong>}{" "}
        {!!onReplace && <strong>{t("仅替换时停用 {0}", onReplace)}</strong>}
      </summary>
      {rows.map((row) => (
        <div className="import-item" key={row.id}>
          <bdi>{row.name}</bdi>
          <div className="inline">
            {row.previous && row.previous !== row.key && (
              <>
                <kbd>{row.previous}</kbd> →{" "}
              </>
            )}
            {row.key ? (
              <kbd>{row.key}</kbd>
            ) : (
              <strong>{retained(row) ? t("仅替换时停用") : t("将停用")}</strong>
            )}
          </div>
        </div>
      ))}
      {!!active.length && <p>{t("应用后会检查系统快捷键占用情况。")}</p>}
    </details>
  );
}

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
  const { config, actions, providers, books, missing, removedApps } =
    useMemo(() => {
      const { config } = preview;
      const rule = (value: string) => value.trim().toLowerCase();
      const exclusions = new Set(config.selection.excludedApps.map(rule));
      return {
        config,
        actions: changes(local.actions, config.actions),
        providers: changes(local.providers, config.providers),
        books: changes(local.localNotebases, config.localNotebases),
        missing: new Set(preview.missingProviderIds),
        removedApps: local.selection.excludedApps.filter(
          (app) => !exclusions.has(rule(app)),
        ),
      };
    }, [preview, local]);
  const localOnly = actions.localOnly + providers.localOnly + books.localOnly;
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
        {config.schemaVersion}
      </h3>
      <p>
        <bdi title={preview.fileName}>
          {preview.backup ? backupLabel(preview.backup) : preview.fileName}
        </bdi>
      </p>
      <ItemList
        title={t("提供商")}
        items={providers}
        missing={missing}
        label={(p) =>
          [providerName(p), p.model, new URL(p.endpoint).host]
            .filter(Boolean)
            .join(" · ")
        }
      />
      <ItemList title={t("指令")} items={actions} label={actionLabel} />
      <ItemList title={t("笔记本")} items={books} />
      <ConfigSettingChanges local={local} incoming={config} />
      <ShortcutChanges preview={preview} />
      {removedApps.length > 0 && (
        <details>
          <summary>
            <strong>{t("将移除 {0} 条排除规则", removedApps.length)}</strong>
          </summary>
          <p>{removedApps.join(" · ")}</p>
        </details>
      )}
      {local.selection.automatic !== config.selection.automatic && (
        <p>
          <strong>
            {config.selection.automatic
              ? t("应用后将开启自动划词。")
              : t("应用后将关闭自动划词。")}
          </strong>
        </p>
      )}
      {localOnly > 0 && (
        <p>
          <strong>
            {preview.mergeError || preview.backup
              ? t("替换会移除 {0} 个仅在本机的项目。", localOnly)
              : t(
                  "合并会保留 {0} 个仅在本机的项目，替换会移除它们。",
                  localOnly,
                )}
          </strong>
        </p>
      )}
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
