import type { SettingsTab } from "./api";
import type { Config } from "./config";
import { translate } from "./i18n";
import {
  currentShortcutPlatform,
  formatShortcut,
  shortcutNames,
} from "./shortcuts";
import { panelShortcutRows } from "./panel-shortcuts";

export const pageNames: Record<SettingsTab, string> = {
  general: "通用",
  text: "API 提供商",
  tts: "文本转语音",
  ocr: "截图识别",
  actions: "自定义 AI 指令",
  shortcuts: "快捷键",
  config: "配置管理",
  notes: "本地笔记库",
  about: "关于",
};

export type SettingMatch = {
  tab: SettingsTab;
  name: string;
  section?: string;
  selector?: string;
  shortcutId?: string;
  chord?: string;
  actionId?: string;
  providerId?: string;
  aliases?: string;
  advanced?: boolean;
};

// Index only labels, names and shortcuts. Never index prompts, notebook contents,
// URLs, headers or credentials. Selectors are constants, never user input.
function settings(config: Config, platform: string) {
  const aliases: Partial<Record<SettingsTab, string>> = {
    tts: "tts",
    ocr: "ocr",
    actions: "AI actions",
    about: "伴读雀 ReadFinch",
    shortcuts: "hotkeys 全局快捷键",
  };
  const items: SettingMatch[] = (Object.keys(pageNames) as SettingsTab[]).map(
    (tab) => ({
      tab,
      name: pageNames[tab],
      aliases: aliases[tab],
    }),
  );
  function group(
    tab: SettingsTab,
    section: string,
    rows: [string, string, string?][],
    extra?: Partial<SettingMatch>,
  ) {
    for (const [name, selector, aliases] of rows)
      items.push({ tab, section, name, selector, aliases, ...extra });
  }
  group("general", "外观", [
    [
      "外观",
      ".theme-options",
      "theme light dark system 主题 浅色 深色 跟随系统",
    ],
    ["阅读字号", "#reading-size", "font size"],
    ["界面语言", "#interface-language", "中文 英文 English"],
  ]);
  group("general", "翻译语言", [
    ["源语言", "#sourceLanguage", "自动检测 auto detect"],
    ["目标语言", "#targetLanguage", "译文"],
    [
      "第二语言",
      "#secondaryLanguage",
      "第二目标语言 同语 自动切换 中英互译 双向翻译 secondary target fallback language bilingual reverse translation",
    ],
  ]);
  group("general", "AI 结果缓存", [
    ["启用结果缓存", ".cache-settings"],
    ["缓存时长", ".cache-controls"],
    ["清空缓存", ".cache-controls"],
  ]);
  group("general", "划词工具栏", [
    ["自动显示划词工具栏", "#toolbar-settings", "selection toolbar"],
    [
      "工具栏位置",
      "#toolbar-position",
      "选区上方 选区下方 跟随鼠标 above below",
    ],
    ["不启用划词的应用", "#excluded-apps", "排除 黑名单 excluded apps"],
  ]);
  group("general", "猜你想存", [
    ["显示猜你想存", "#suggestions", "note suggestions"],
    ["推荐指令", ".suggestion-settings"],
    ["推荐提供商", ".suggestion-settings"],
  ]);
  group("text", "提供商配置", [
    ["添加提供商", ".provider-add", "Chat Completions Responses"],
    ["API Key", ".provider-key-field", "密钥 凭据 测试连接 test connection"],
    ["API 基础地址", "#provider-url", "Base URL"],
    ["模型", ".provider-model-control", "Model ID 自定义模型 获取模型"],
    ["高级选项", ".provider-advanced"],
    [
      "功能提供商",
      "#feature-providers",
      "默认提供商 功能分配 default provider",
    ],
    ["语言检测", "#language-detection", "检测提供商 LLM"],
  ]);
  group(
    "text",
    "高级选项",
    [
      ["温度", ".provider-temperature"],
      ["提供商选项", "#provider-options", "JSON reasoning 推理"],
      ["自定义请求头", "#provider-headers", "headers"],
      ["模型能力", "#model-capability", "图片 语音 vision speech"],
      ["代理", ".provider-proxy", "HTTP SOCKS5"],
      ["请求超时（秒）", "#provider-timeout"],
    ],
    { advanced: true },
  );
  for (const provider of config.providers)
    items.push({
      tab: "text",
      name: provider.name,
      section: "已添加的提供商",
      providerId: provider.id,
      selector: ".provider-editor > header",
      aliases: provider.preset + " " + provider.model,
    });
  group("tts", "语音", [
    ["语言音色", ".tts-voice-line", "tts 朗读语言"],
    ["兜底语音", ".tts-fallback", "tts"],
  ]);
  group("tts", "朗读", [
    ["语速", "#tts-rate", "tts speed"],
    ["音高", "#tts-pitch", "tts"],
    ["音量", "#tts-volume", "tts"],
  ]);
  group("tts", "在线语音", [
    ["在线朗读提供商", "#online-voices", "tts 自定义在线音色 custom voice"],
  ]);
  group("ocr", "截图识别（OCR）", [
    ["OCR 提供商", ".ocr-providers", "识别指令 离线 Tesseract vision"],
    ["识别测试", "#ocr-test", "图片 测试 image test"],
  ]);
  const editable = config.actions.find((a) => a.outputSchema);
  if (editable)
    group(
      "actions",
      "指令配置",
      [
        ["提示词", ".action-prompt", "系统提示词 system prompt"],
        ["输出 Schema", ".output-fields", "输出字段 fields"],
        ["版式", ".layout-field", "HTML Liquid"],
      ],
      { actionId: editable.id },
    );
  group("actions", "指令配置", [
    ["笔记库", "#cmd-notes", "笔记映射 字段映射 mapping notebase"],
  ]);
  for (const key of Object.keys(shortcutNames) as (keyof Config["shortcuts"])[])
    items.push({
      tab: "shortcuts",
      section: "取词与入口",
      name: shortcutNames[key],
      shortcutId: "shortcut-" + key,
      chord: config.shortcuts[key]
        ? formatShortcut(config.shortcuts[key], platform)
        : undefined,
      aliases:
        formatShortcut(config.shortcuts[key], platform) +
        (key === "lastResult"
          ? " 上次动作结果 恢复上次结果 reopen previous result restore last action"
          : ""),
    });
  for (const row of panelShortcutRows(platform === "darwin"))
    items.push({
      tab: "shortcuts",
      section: "浮窗内快捷键",
      name: row.name,
      shortcutId: row.id,
      chord: row.label,
      aliases: row.label,
    });
  for (const action of config.actions) {
    items.push({
      tab: "actions",
      section: "指令配置",
      name: action.name,
      actionId: action.id,
      selector: ".command-tabs",
      aliases: "AI actions",
    });
    items.push({
      tab: "shortcuts",
      section: "直接执行指令",
      name: action.name,
      shortcutId: "shortcut-action-" + action.id,
      chord: action.shortcut
        ? formatShortcut(action.shortcut, platform)
        : undefined,
      aliases: formatShortcut(action.shortcut, platform),
    });
  }
  group("config", "配置管理", [
    [
      "启用 WebDAV 同步",
      "#webdav-settings",
      "服务器地址 用户名 密码 远程配置路径 server sync",
    ],
    ["导出配置", "#export-config", "JSON 备份 backup"],
    ["导入配置", "#import-config", "JSON 合并 替换"],
    ["本机存储与恢复", "#local-data", "打开数据目录 backups"],
  ]);
  group("notes", "本地笔记库", [
    ["搜索笔记", ".notebook-search"],
    ["筛选笔记本", ".notebook-controls"],
  ]);
  group("about", "关于伴读雀", [
    ["软件更新", ".about-updates", "版本 version 检查更新 check for updates"],
    ["自动更新", ".update-preferences"],
    ["故障诊断", ".about-diagnostics", "导出日志 log"],
    ["项目与支持", ".about-links", "GitHub issues 反馈"],
  ]);
  return items;
}

const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
function names(s: string) {
  return [normalize(s), normalize(translate(s, "en"))];
}

// Preserve the final + or - and Mac modifier symbols during exact matching.
// The normal text index treats Alt+S as a prefix of Alt+Shift+A.
const chordKey = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/command|⌘/g, "cmd")
    .replace(/option|⌥/g, "alt")
    .replace(/control|⌃/g, "ctrl")
    .replaceAll("⇧", "shift")
    .replace(/\+$/, "plus")
    .replaceAll("+", "");

export function searchSettings(
  config: Config,
  value: string,
  platform = currentShortcutPlatform(),
): SettingMatch[] {
  const query = normalize(value);
  const chord = chordKey(value);
  const symbolic = /[⌘⌥⌃⇧]/.test(value);
  if (!query && !symbolic) return [];
  const modifiers = /^(cmd|ctrl|alt|shift|win)+$/.test(chord);
  const terms = value.split(/\s+/).map(normalize).filter(Boolean);
  return settings(config, platform)
    .flatMap((item) => {
      if (item.chord) {
        const binding = chordKey(item.chord);
        if (binding === chord) return [{ item, rank: -1 }];
        if (modifiers && binding.includes(chord)) return [{ item, rank: 1 }];
      }
      // A symbol is part of the binding. Dropping it makes ⌘S match every
      // English label containing the letter s.
      if (symbolic || !query) return [];
      const titles = names(item.name);
      const paths = [
        ...names(pageNames[item.tab]),
        ...names(item.section ?? ""),
      ];
      const fields = [...titles, ...paths, normalize(item.aliases ?? "")];
      const rank = titles.includes(query)
        ? 0
        : titles.some((s) => s.startsWith(query))
          ? 1
          : titles.some((s) => s.includes(query))
            ? 2
            : fields.some((s) => s.includes(query))
              ? 3
              : terms.length > 1 &&
                  terms.every((word) => fields.some((s) => s.includes(word)))
                ? 4
                : -1;
      return rank < 0 ? [] : [{ item, rank }];
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ item }) => item);
}
