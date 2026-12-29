import type { Action, Config } from "./config";

export type ToolbarMenu = "none" | "more" | "disable";
export type ToolbarSpeech = {
  status: "idle" | "loading" | "playing" | "error";
  error?: string;
};
export type ToolbarRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};
export type ToolbarView = {
  token: string;
  app: string;
  mode: ToolbarMenu;
  bar: ToolbarRect;
  popup?: ToolbarRect;
  paintEpoch?: number;
  speech: ToolbarSpeech;
};
export type ToolbarCommand = { token: string } & (
  | { type: "menu"; mode: ToolbarMenu; focus?: boolean }
  | { type: "drag"; active: boolean }
  | { type: "speak" }
  | { type: "speech-state"; speech: ToolbarSpeech }
  | { type: "pin"; key: string; pinned: boolean }
  | { type: "move"; key: string; over: string }
  | { type: "step"; key: string; direction: "up" | "down" }
  | { type: "disable"; scope: "hour" | "app" | "global" }
  | { type: "new-action" | "settings" }
);
export type ToolbarEdit = Extract<
  ToolbarCommand,
  { type: "pin" | "move" | "step" }
>;
export type ToolbarItem = {
  key: string;
  name: string;
  pinned: boolean;
  action?: Action;
};

export function toolbarItems(config: Config): ToolbarItem[] {
  const items: ToolbarItem[] = config.actions
    .filter((a) => a.enabled)
    .map((action) => ({
      key: "action:" + action.id,
      name: action.name,
      pinned: action.pinned,
      action,
    }));
  items.splice(config.selection.speechIndex, 0, {
    key: "speech",
    name: "朗读",
    pinned: config.selection.speechPinned,
  });
  return items;
}
export function editToolbar(config: Config, command: ToolbarEdit): Config {
  const items = toolbarItems(config);
  const index = items.findIndex((item) => item.key === command.key);
  if (index < 0) throw Error("此工具栏项目已停用或删除");
  if (command.type === "pin") {
    const action = items[index].action;
    if (!action)
      return {
        ...config,
        selection: { ...config.selection, speechPinned: command.pinned },
      };
    return {
      ...config,
      actions: config.actions.map((a) =>
        a.id === action.id ? { ...a, pinned: command.pinned } : a,
      ),
    };
  }
  const to =
    command.type === "step"
      ? index + (command.direction === "up" ? -1 : 1)
      : items.findIndex((item) => item.key === command.over);
  if (!items[to] || to === index) return config;
  items.splice(to, 0, ...items.splice(index, 1));
  const ordered = items.flatMap((item) => (item.action ? [item.action] : []));
  let i = 0;
  return {
    ...config,
    selection: {
      ...config.selection,
      speechIndex: items.findIndex((item) => !item.action),
    },
    actions: config.actions.map((a) => (a.enabled ? ordered[i++] : a)),
  };
}
export function appExclusion(
  config: Config,
  app: string,
  platform = typeof process === "undefined" ? "" : process.platform,
) {
  const name = app.trim().toLowerCase();
  return config.selection.excludedApps.find((item) => {
    const rule = item.trim().toLowerCase();
    if (!rule) return false;
    if (name.includes(rule)) return true;
    // Windows ProcessName omits the extension shown in Task Manager.
    return (
      platform === "win32" &&
      rule.length > 4 &&
      rule.endsWith(".exe") &&
      name.endsWith(rule.slice(0, -4))
    );
  });
}

export function toolbarInactiveReason(
  config: Config,
  pausedUntil: number,
  now = Date.now(),
) {
  if (!config.selection.automatic) return "自动划词已关闭";
  if (pausedUntil > now) return "自动划词已暂停";
}

export function toolbarEnabled(
  config: Config,
  app: string,
  pausedUntil: number,
  now = Date.now(),
) {
  const name = app.trim().toLowerCase();
  return (
    !toolbarInactiveReason(config, pausedUntil, now) &&
    !appExclusion(config, name) &&
    !config.selection.disabledToolbarApps.some(
      (excluded) => name === excluded.toLowerCase(),
    )
  );
}
