import { useMemo } from "react";
import type { ConfigChecks } from "../shared/api";
import type { Config } from "../shared/config";
import { sameDraft } from "../shared/draft";
import { actionLabel, t } from "../shared/i18n";
import { providerName } from "../shared/provider-labels";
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
  changesOnly,
}: {
  title: string;
  items: ReturnType<typeof changes<T>>;
  label?: (entry: T) => string;
  missing?: Set<string>;
  changesOnly: boolean;
}) {
  const rows =
    changesOnly && !items.reordered
      ? items.rows.filter(
          ({ entry, status }) => status !== "相同" || missing?.has(entry.id),
        )
      : items.rows;
  if (!rows.length) return null;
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
      {rows.map(({ entry, previous, status }) => (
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

function ShortcutChanges({
  rows,
  canMerge,
}: {
  rows: ConfigChecks["shortcuts"];
  canMerge: boolean;
}) {
  if (!rows.length) return null;
  const active = rows.filter((row) => row.key);
  const added = active.filter((row) => !row.previous).length;
  const changed = active.filter(
    (row) => row.previous && row.previous !== row.key,
  ).length;
  const retained = (row: (typeof rows)[number]) => row.localOnly && canMerge;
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

export function ConfigChanges({
  local,
  config,
  checks,
  changesOnly = false,
  canMerge = false,
}: {
  local: Config;
  config: Config;
  checks: ConfigChecks;
  changesOnly?: boolean;
  canMerge?: boolean;
}) {
  const { actions, providers, books, missing, removedApps } = useMemo(() => {
    const rule = (value: string) => value.trim().toLowerCase();
    const exclusions = new Set(config.selection.excludedApps.map(rule));
    return {
      actions: changes(local.actions, config.actions),
      providers: changes(local.providers, config.providers),
      books: changes(local.localNotebases, config.localNotebases),
      missing: new Set(checks.missingProviderIds),
      removedApps: local.selection.excludedApps.filter(
        (app) => !exclusions.has(rule(app)),
      ),
    };
  }, [config, checks, local]);
  const localOnly = actions.localOnly + providers.localOnly + books.localOnly;
  return (
    <>
      <ItemList
        changesOnly={changesOnly}
        title={t("提供商")}
        items={providers}
        missing={missing}
        label={(p) =>
          [providerName(p), p.model, new URL(p.endpoint).host]
            .filter(Boolean)
            .join(" · ")
        }
      />
      <ItemList
        changesOnly={changesOnly}
        title={t("指令")}
        items={actions}
        label={actionLabel}
      />
      <ItemList changesOnly={changesOnly} title={t("笔记本")} items={books} />
      <ConfigSettingChanges local={local} incoming={config} />
      <ShortcutChanges
        rows={
          changesOnly
            ? checks.shortcuts.filter((row) => row.key !== row.previous)
            : checks.shortcuts
        }
        canMerge={canMerge}
      />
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
            {!canMerge
              ? t("替换会移除 {0} 个仅在本机的项目。", localOnly)
              : t(
                  "合并会保留 {0} 个仅在本机的项目，替换会移除它们。",
                  localOnly,
                )}
          </strong>
        </p>
      )}
    </>
  );
}
