export const panelKeys = {
  retry: "R",
  save: "S",
  reverse: "L",
  read: "P",
  pin: "Shift+P",
  close: "W",
  larger: "+",
  smaller: "-",
  reset: "0",
} as const;

type Command = keyof typeof panelKeys;

export function panelKeyLabel(command: Command, mac: boolean) {
  const key = panelKeys[command];
  return mac ? "⌘ " + key.replace("Shift+", "⇧ ") : "Ctrl+" + key;
}

const labels: Record<Command, string> = {
  retry: "重新生成或重新识别",
  save: "保存或查看笔记",
  read: "朗读原文或停止",
  reverse: "反向翻译或返回原译文",
  pin: "置顶或取消置顶",
  close: "收起浮窗",
  larger: "放大阅读字号",
  smaller: "缩小阅读字号",
  reset: "恢复默认阅读字号",
};

export function panelShortcutRows(mac: boolean) {
  return (Object.keys(panelKeys) as Command[]).map((key) => ({
    id: "shortcut-panel-" + key,
    name: labels[key],
    label: panelKeyLabel(key, mac),
  }));
}
