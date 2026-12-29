import { t, actionLabel } from "../shared/i18n";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  EllipsisVertical,
  GripVertical,
  LoaderCircle,
  Plus,
  Square,
  VolumeX,
  X,
} from "lucide-react";
import {
  toolbarItems,
  type ToolbarCommand,
  type ToolbarItem,
  type ToolbarView,
  type ToolbarRect,
} from "../shared/toolbar";
import type { Config } from "../shared/config";
import { formatShortcut } from "../shared/shortcuts";
import { ActionIcon, ReferenceIcon } from "./ui";
import { speakText, stopSpeaking, useSpeechStatus } from "./speech";
import { trackToolbarDrag } from "./toolbar-drag";
import { navigateToolbarMenu } from "./toolbar-keyboard";
import { ToolbarLabel } from "./ToolbarLabel";
import { isComposing } from "./keyboard";

const position = (r: ToolbarRect) => ({
  left: r.x,
  top: r.y,
  width: r.width,
  height: r.height,
});
const icon = (item: ToolbarItem) =>
  item.action ? (
    <ActionIcon icon={item.action.icon} size={18} />
  ) : (
    <ReferenceIcon name="tabler-volume" size={18} />
  );
type Command = ToolbarCommand extends infer T
  ? T extends ToolbarCommand
    ? Omit<T, "token">
    : never
  : never;

export function SelectionToolbar({
  config,
  surface,
}: {
  config: Config;
  surface: "bar" | "menu";
}) {
  const [view, setView] = useState<ToolbarView | null>(null);
  const [over, setOver] = useState("");
  const speech = useSpeechStatus();
  const current = speech.key === "toolbar:" + view?.token;
  const localStatus = current ? speech.status : "idle";
  const localError =
    current && speech.error ? speech.error.slice(0, 2000) : undefined;
  const status = surface === "menu" ? view?.speech.status : localStatus;
  const error = surface === "menu" ? view?.speech.error : localError;
  const loading = status === "loading";
  const reading = loading || status === "playing";
  const speechToggle = useRef<() => void>(() => {});
  function itemLabel(item: ToolbarItem) {
    if (item.action) return item.name;
    if (error) return t("重试朗读");
    return reading ? t("停止朗读") : item.name;
  }
  function itemProps(item: ToolbarItem) {
    const label = itemLabel(item);
    if (!item.action)
      return {
        "aria-label": label,
        "aria-description": error,
        "aria-pressed": reading,
        "aria-busy": loading,
        title: loading ? t("正在准备音频，点击停止") : error || label,
      };
    return {
      "aria-label": label,
      title:
        label +
        (item.action.shortcut
          ? " · " + formatShortcut(item.action.shortcut)
          : ""),
    };
  }
  function itemIcon(item: ToolbarItem) {
    if (item.action) return icon(item);
    if (loading) return <LoaderCircle size={16} className="spin" />;
    if (reading) return <Square size={14} fill="currentColor" />;
    if (error) return <VolumeX size={18} className="toolbar-speech-error" />;
    return icon(item);
  }
  const cancelDrag = useRef<(() => void) | null>(null);
  const pressedMenu = useRef<{
    mode: "more" | "disable";
    open: boolean;
  } | null>(null);
  const latest = useRef<ToolbarView | null>(null);
  function send(command: Command) {
    const token = latest.current?.token;
    if (token)
      void window.readfinch
        .call("toolbar", { ...command, token })
        .catch(() => {});
  }
  useEffect(() => {
    let alive = true,
      received = false;
    function apply(state: ToolbarView | null) {
      if (
        !state ||
        state.token !== latest.current?.token ||
        state.mode !== "more"
      ) {
        if (!state || state.token !== latest.current?.token)
          pressedMenu.current = null;
        cancelDrag.current?.();
        if (!state || state.token !== latest.current?.token) stopSpeaking();
      }
      latest.current = state;
      setView(state);
    }
    const off = window.readfinch.on("toolbarState", (v) => {
      received = true;
      apply(v);
    });
    void window.readfinch.call("toolbarState").then((v) => {
      if (alive && !received) apply(v);
    });
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || !latest.current) return;
      const activation = e.key === "Enter" || e.key === " ";
      if (isComposing(e) || (e.repeat && (activation || e.key === "Escape"))) {
        if (activation) e.preventDefault();
        return;
      }
      if (e.key === "Escape") {
        pressedMenu.current = null;
        cancelDrag.current?.();
        send({ type: "menu", mode: "none" });
      } else if (
        surface === "menu" &&
        latest.current.mode === "more" &&
        !cancelDrag.current
      )
        navigateToolbarMenu(e);
    }
    window.addEventListener("keydown", key);
    return () => {
      alive = false;
      cancelDrag.current?.();
      off();
      window.removeEventListener("keydown", key);
    };
  }, []);
  useEffect(() => {
    if (surface !== "bar" || !view) return;
    send({
      type: "speech-state",
      speech: { status: localStatus, error: localError },
    });
  }, [surface, view?.token, localStatus, localError]);
  useEffect(() => {
    if (surface !== "bar") return;
    const runSpeech = (event: Event) => {
      if ((event as CustomEvent).detail === latest.current?.token)
        speechToggle.current();
    };
    window.addEventListener("readfinch-toolbar-speech", runSpeech);
    return () =>
      window.removeEventListener("readfinch-toolbar-speech", runSpeech);
  }, [surface]);
  useEffect(() => {
    if (!view?.paintEpoch) return;
    const { token, paintEpoch: epoch } = view;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        void window.readfinch
          .call("toolbarPainted", { token, epoch })
          .catch(() => {});
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [surface, view?.paintEpoch]);
  const entries = view ? toolbarItems(config) : [];
  const order =
    surface === "menu" && view?.mode === "more"
      ? entries.map((i) => i.key).join(",")
      : "";
  useLayoutEffect(() => {
    const grip = document.activeElement;
    if (order && grip?.matches(".toolbar-grip:focus-visible"))
      grip.closest(".toolbar-row")?.scrollIntoView({ block: "nearest" });
  }, [order]);
  if (!view) return null;
  const items = entries.map((i) => ({
    ...i,
    name: i.action ? actionLabel(i.action) : t(i.name),
  }));
  function pressMenu(
    mode: "more" | "disable",
    event: ReactPointerEvent<HTMLButtonElement>,
  ) {
    if (event.button !== 0) return;
    pressedMenu.current = { mode, open: view!.mode === mode };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function toggleMenu(
    mode: "more" | "disable",
    event: ReactMouseEvent<HTMLButtonElement>,
  ) {
    const press = pressedMenu.current;
    pressedMenu.current = null;
    const rect = event.currentTarget.getBoundingClientRect();
    if (
      event.detail > 0 &&
      (event.clientX < rect.left ||
        event.clientX >= rect.right ||
        event.clientY < rect.top ||
        event.clientY >= rect.bottom)
    )
      return;
    const closing =
      press?.mode === mode ? press.open : latest.current?.mode === mode;
    send({ type: "menu", mode: closing ? "none" : mode, focus: !closing });
  }
  async function run(item: ToolbarItem) {
    const token = latest.current?.token;
    if (!token) return;
    if (item.action)
      await window.readfinch.call("selectionOpen", {
        actionId: item.action.id,
        token,
      });
    else {
      if (surface === "menu") {
        send({ type: "speak" });
        return;
      }
      const selection = await window.readfinch.call("selectionGet");
      if (selection?.token === token)
        await speakText(
          selection.text,
          config.defaults.sourceLanguage === "auto"
            ? undefined
            : config.defaults.sourceLanguage,
          { key: "toolbar:" + token },
        );
    }
  }
  speechToggle.current = () => {
    const item = items.find((i) => !i.action);
    if (item) void run(item);
  };
  return (
    <>
      {surface === "bar" && (
        <div
          className="selection-toolbar"
          role="toolbar"
          aria-label={t("划词工具栏")}
          style={position(view.bar)}
          data-open={view.mode !== "none"}
        >
          <div className="toolbar-pins">
            {items
              .filter((i) => i.pinned)
              .map((item) => (
                <button
                  key={item.key}
                  {...itemProps(item)}
                  onClick={() => void run(item)}
                >
                  {itemIcon(item)}
                </button>
              ))}
          </div>
          <button
            className="toolbar-more"
            aria-label={t("更多指令")}
            title={t("更多指令")}
            aria-expanded={view.mode === "more"}
            onPointerDown={(e) => pressMenu("more", e)}
            onPointerCancel={() => {
              pressedMenu.current = null;
            }}
            onClick={(e) => toggleMenu("more", e)}
          >
            <EllipsisVertical size={16} />
          </button>
          <button
            className="toolbar-close"
            aria-label={t("关闭划词工具栏")}
            title={t("停用划词工具栏")}
            aria-expanded={view.mode === "disable"}
            onPointerDown={(e) => pressMenu("disable", e)}
            onPointerCancel={() => {
              pressedMenu.current = null;
            }}
            onClick={(e) => toggleMenu("disable", e)}
          >
            <X size={10} />
          </button>
        </div>
      )}
      {surface === "menu" && view.popup && view.mode === "more" && (
        <div
          className="toolbar-menu"
          role="group"
          aria-label={t("更多指令")}
          style={position(view.popup)}
          data-above={view.popup.y < view.bar.y}
        >
          <div className="toolbar-scroll">
            {items.map((item) => (
              <div
                className="toolbar-row"
                data-toolbar-key={item.key}
                data-over={over === item.key}
                key={item.key}
              >
                <button
                  className="toolbar-grip"
                  aria-label={t("调整顺序 ") + item.name}
                  title={t("拖动排序，也可使用上下方向键")}
                  aria-keyshortcuts="ArrowUp ArrowDown"
                  onKeyDown={(e) => {
                    if (
                      (e.key !== "ArrowUp" && e.key !== "ArrowDown") ||
                      isComposing(e.nativeEvent) ||
                      e.altKey ||
                      e.ctrlKey ||
                      e.metaKey ||
                      e.shiftKey
                    )
                      return;
                    e.preventDefault();
                    if (!cancelDrag.current)
                      send({
                        type: "step",
                        key: item.key,
                        direction: e.key === "ArrowUp" ? "up" : "down",
                      });
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || !e.isPrimary || cancelDrag.current)
                      return;
                    cancelDrag.current = trackToolbarDrag(
                      e.currentTarget,
                      e.nativeEvent,
                      setOver,
                      (key) => {
                        cancelDrag.current = null;
                        setOver("");
                        if (key && key !== item.key)
                          send({ type: "move", key: item.key, over: key });
                        send({ type: "drag", active: false });
                      },
                    );
                    send({ type: "drag", active: true });
                  }}
                >
                  <GripVertical size={12} />
                </button>
                <button
                  className="toolbar-command"
                  {...itemProps(item)}
                  onClick={() => void run(item)}
                >
                  {itemIcon(item)}
                  <ToolbarLabel name={itemLabel(item)} />
                </button>
                <button
                  className="toolbar-pin"
                  aria-label={t("固定 ") + item.name}
                  aria-pressed={item.pinned}
                  title={item.pinned ? t("取消固定") : t("固定到工具栏")}
                  onClick={() => {
                    send({ type: "pin", key: item.key, pinned: !item.pinned });
                  }}
                >
                  <ReferenceIcon
                    name={item.pinned ? "tabler-pinned-filled" : "tabler-pin"}
                    size={15}
                  />
                </button>
              </div>
            ))}
          </div>
          <button
            className="toolbar-add"
            onClick={() => send({ type: "new-action" })}
          >
            <Plus size={15} />
            {t("添加自定义 AI 指令")}
          </button>
        </div>
      )}
      {surface === "menu" && view.popup && view.mode === "disable" && (
        <div
          className="toolbar-menu disable-menu"
          role="group"
          aria-label={t("停用划词工具栏")}
          style={position(view.popup)}
        >
          <button onClick={() => send({ type: "disable", scope: "hour" })}>
            {t("禁用 1 小时")}
          </button>
          <button
            title={view.app}
            disabled={!view.app || view.app.toLowerCase() === "unknown"}
            onClick={() => send({ type: "disable", scope: "app" })}
          >
            {t("在当前应用中禁用")}
          </button>
          <button onClick={() => send({ type: "disable", scope: "global" })}>
            {t("全局禁用")}
          </button>
          <div>
            {t("可在")}{" "}
            <button onClick={() => send({ type: "settings" })}>
              {t("设置")}
            </button>{" "}
            {t("中重新启用")}
          </div>
        </div>
      )}
    </>
  );
}
