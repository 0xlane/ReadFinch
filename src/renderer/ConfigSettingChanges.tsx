import { OFFLINE_OCR_ID, type Config } from "../shared/config";
import { sameDraft } from "../shared/draft";
import { t } from "../shared/i18n";
import { providerName } from "../shared/provider-labels";
import { languageCaption } from "./language-picker";

function language(value: string | null) {
  if (value === null) return t("不自动切换");
  return value === "auto" ? t("自动检测") : languageCaption(value);
}

function provider(id: string, config: Config) {
  if (id === OFFLINE_OCR_ID) return t("本机识别 · English + 简体中文");
  const p = config.providers.find((p) => p.id === id);
  return p ? [providerName(p), p.model].filter(Boolean).join(" · ") : id;
}

export function ConfigSettingChanges({
  local,
  incoming,
}: {
  local: Config;
  incoming: Config;
}) {
  const rows: { name: string; before?: string; after?: string }[] = [];
  function compare<T>(
    name: string,
    read: (config: Config) => T,
    display?: (value: T, config: Config) => string,
  ) {
    const current = read(local),
      next = read(incoming);
    if (sameDraft(current, next)) return;
    const before = display?.(current, local),
      after = display?.(next, incoming);
    rows.push({ name: t(name), before, after });
  }
  compare("源语言", (c) => c.defaults.sourceLanguage, language);
  compare("目标语言", (c) => c.defaults.targetLanguage, language);
  compare(
    "第二语言",
    (c) => {
      const value =
        "secondaryLanguage" in c.defaults ? c.defaults.secondaryLanguage : null;
      return typeof value === "string" ? value : null;
    },
    language,
  );
  compare("默认提供商", (c) => c.defaults.textProfileId, provider);
  compare("OCR 提供商", (c) => c.defaults.ocrProfileId, provider);
  compare(
    "语言检测",
    (c) => c.languageDetection,
    (d, c) =>
      d.mode === "basic" ? t("基础检测 · 本机运行") : provider(d.providerId, c),
  );
  compare(
    "界面语言",
    (c) => c.appearance.language,
    (v) =>
      v === "system" ? t("跟随系统") : v === "en" ? "English" : "简体中文",
  );
  compare(
    "外观",
    (c) => c.appearance.theme,
    (v) => t({ light: "浅色", dark: "深色", system: "跟随系统" }[v]),
  );
  compare("阅读字号（像素）", (c) => c.appearance.fontSize, String);
  compare(
    "AI 结果缓存",
    (c) => c.cache,
    (v) => (v.enabled ? t("{0} 分钟", v.minutes) : t("已停用")),
  );
  compare("文本转语音", (c) => c.tts);
  compare("猜你想存", (c) => c.noteSuggestion);
  compare(
    "工具栏位置",
    (c) =>
      "toolbarPosition" in c.selection
        ? c.selection.toolbarPosition
        : undefined,
    (v) =>
      v === "above"
        ? t("选区上方")
        : v === "below"
          ? t("选区下方")
          : t("跟随鼠标"),
  );
  compare("划词工具栏", (c) => [
    c.selection.speechPinned,
    c.selection.speechIndex,
  ]);
  compare(
    "停用工具栏的应用",
    (c) => c.selection.disabledToolbarApps,
    (v) => v.join(" · ") || t("无"),
  );
  compare(
    "排除名单",
    (c) => c.selection.excludedApps,
    (v) => v.join(" · ") || t("无"),
  );
  if (!rows.length) return null;
  return (
    <details className="import-settings">
      <summary>
        {t("通用设置")} ({rows.length}){" "}
        <span>
          {rows
            .slice(0, 3)
            .map((row) => row.name)
            .join(" · ")}
          {rows.length > 3 ? "…" : ""}
        </span>
      </summary>
      {rows.map(({ name, before, after }) => (
        <div key={name} className="import-item">
          <span className="badge">{name}</span>
          <div>
            {before === after ? (
              t("已调整")
            ) : (
              <>
                <bdi>{before}</bdi> → <bdi>{after}</bdi>
              </>
            )}
          </div>
        </div>
      ))}
    </details>
  );
}
