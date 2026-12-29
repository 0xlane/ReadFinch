import { ChevronDown, ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { Action, Config } from "../shared/config";
import { actionLabel, t } from "../shared/i18n";
import { actionModel } from "../shared/models";
import { formatShortcut } from "../shared/shortcuts";
import { isComposing } from "./keyboard";
import { ActionIcon } from "./ui";
import "./command-chooser.css";

const descriptions: Record<string, string> = {
  translate: "转换为目标语言",
  dictionary: "释义、例句与记忆技巧",
  sentence: "拆解句子结构与语法",
  polish: "改善语法与表达",
};

function pinnedFirst(actions: Action[]) {
  return [
    ...actions.filter((action) => action.pinned),
    ...actions.filter((action) => !action.pinned),
  ];
}

function serviceLabel(
  config: Config,
  action: Action,
  override?: string | null,
) {
  const { providerId, model } = actionModel(
    config,
    action,
    override ? { providerId: override } : undefined,
  );
  const provider = config.providers.find((p) => p.id === providerId);
  return provider
    ? [provider.name, model].filter(Boolean).join(" · ")
    : t("提供商不可用");
}

export function CommandChooser({
  actions,
  config,
  override,
  showProviders,
  disabled,
  onRun,
}: {
  actions: Action[];
  config: Config;
  override: string | null;
  showProviders: boolean;
  disabled: boolean;
  onRun: (action: Action) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const ordered = pinnedFirst(actions);
  const primary = ordered.slice(0, 4);
  const additional = ordered.slice(4);
  function entry(action: Action) {
    const shortcut = action.shortcut && formatShortcut(action.shortcut);
    const label = actionLabel(action);
    const service = serviceLabel(config, action, override);
    const description = t(descriptions[action.id] ?? "处理选中的文字");
    return (
      <button
        className="launcher-command"
        key={action.id}
        data-command={action.id}
        aria-label={label}
        aria-description={description + " · " + service}
        title={[label, description, service, shortcut]
          .filter(Boolean)
          .join(" · ")}
        disabled={disabled}
        onClick={() => onRun(action)}
      >
        <span className="launcher-command-icon" aria-hidden="true">
          <ActionIcon icon={action.icon} size={22} />
        </span>
        <span className="launcher-command-copy">
          <span className="launcher-command-name">{label}</span>
          <span className="launcher-command-detail" data-shortcut={!!shortcut}>
            <span className="launcher-command-description">{description}</span>
            {shortcut && <kbd>{shortcut}</kbd>}
          </span>
          {showProviders && (
            <span className="launcher-command-service">{service}</span>
          )}
        </span>
        <ChevronRight
          className="launcher-command-arrow"
          size={14}
          aria-hidden="true"
        />
      </button>
    );
  }
  return (
    <section className="command-chooser" aria-label={t("选择指令")}>
      <div className="launcher-command-grid">{primary.map(entry)}</div>
      {additional.length > 0 && (
        <>
          <button
            className="launcher-command-more"
            aria-label={t("更多指令")}
            aria-expanded={expanded}
            aria-controls="additional-commands"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? t("收起指令") : t("更多指令")}
            <span>{additional.length}</span>
            <ChevronDown size={13} aria-hidden="true" />
          </button>
          {expanded && (
            <div
              id="additional-commands"
              className="launcher-command-grid launcher-command-additional"
            >
              {additional.map(entry)}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function CommandSwitch({
  config,
  current,
  disabled,
  running,
  onRun,
}: {
  config: Config;
  current: Action;
  disabled: boolean;
  running: boolean;
  onRun: (action: Action) => void;
}) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDialogElement>(null);
  const choices = config.actions.filter(
    (action) => action.enabled && action.id !== current.id,
  );
  const available = choices.length > 0 && !disabled;
  useLayoutEffect(() => {
    if (!open) return;
    const dialog = menu.current;
    if (!available || !dialog) {
      setOpen(false);
      return;
    }
    dialog.showModal();
    return window.readfinch.on("hidden", () => dialog.close());
  }, [open, available]);
  if (!choices.length) return null;

  function navigate(event: React.KeyboardEvent<HTMLDialogElement>) {
    if (event.key === "Escape") {
      event.stopPropagation();
      if (event.repeat || isComposing(event.nativeEvent))
        event.preventDefault();
      return;
    }
    if (
      event.key === "Enter" &&
      (event.repeat || isComposing(event.nativeEvent))
    ) {
      event.preventDefault();
      return;
    }
    if (
      isComposing(event.nativeEvent) ||
      !["Home", "End", "ArrowDown", "ArrowUp"].includes(event.key)
    )
      return;
    event.preventDefault();
    const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : (index + step + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }
  return (
    <>
      <button
        type="button"
        className="switch-command"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("切换指令")}
        title={actionLabel(current) + " · " + t("切换指令")}
        disabled={disabled}
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.repeat) event.preventDefault();
        }}
        onClick={() => {
          // A native close event is queued. The same dialog can be reopened
          // from the keyboard before React hears about the previous close.
          if (menu.current && !menu.current.open) menu.current.showModal();
          else setOpen(true);
        }}
      >
        <ChevronDown size={15} />
      </button>
      {open && (
        <dialog
          ref={menu}
          className="command-options"
          aria-label={t("切换指令")}
          aria-describedby="switch-hint"
          closedby="any"
          onClose={(event) => {
            if (!event.currentTarget.open) setOpen(false);
          }}
          onKeyDown={navigate}
        >
          <p id="switch-hint">
            {running
              ? t("选择后会停止当前请求，用当前输入运行新指令。")
              : t("使用当前输入运行新指令，替换此处的结果。")}
          </p>
          <div>
            {pinnedFirst(choices).map((action) => {
              const label = actionLabel(action);
              const service = serviceLabel(config, action);
              return (
                <button
                  type="button"
                  key={action.id}
                  aria-label={label}
                  aria-description={service}
                  title={[label, service].filter(Boolean).join(" · ")}
                  onClick={() => {
                    menu.current?.close();
                    onRun(action);
                  }}
                >
                  <ActionIcon icon={action.icon} size={18} />
                  <span>
                    <strong>{label}</strong>
                    <small>{service}</small>
                  </span>
                  {action.shortcut && (
                    <kbd>{formatShortcut(action.shortcut)}</kbd>
                  )}
                </button>
              );
            })}
          </div>
        </dialog>
      )}
    </>
  );
}
