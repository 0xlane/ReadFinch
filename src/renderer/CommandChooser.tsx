import { ChevronDown, ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { Action, Config } from "../shared/config";
import { actionLabel, t } from "../shared/i18n";
import { actionModel } from "../shared/models";
import { formatShortcut } from "../shared/shortcuts";
import { guardToggleKey, isComposing } from "./keyboard";
import { RailLabel } from "./RailLabel";
import { ToolbarLabel } from "./ToolbarLabel";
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
  const name = provider?.name ?? t("提供商不可用");
  return {
    name,
    model: provider ? model : "",
    label: provider && model ? name + " · " + model : name,
  };
}

function CommandService({
  service,
}: {
  service: ReturnType<typeof serviceLabel>;
}) {
  const line = useRef<HTMLSpanElement>(null);
  const [split, setSplit] = useState(false);
  useLayoutEffect(() => {
    const el = line.current!;
    const observer = new ResizeObserver(() => {
      setSplit(el.scrollWidth > el.clientWidth);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [service.label]);
  // Names often differ only by account number or model version. Keep each
  // ending visible when a single line would hide the account or model.
  return (
    <>
      <span ref={line} className="command-service-line" data-split={split}>
        {service.label}
      </span>
      {split && (
        <>
          <ToolbarLabel name={service.name} />
          {service.model && <ToolbarLabel name={service.model} />}
        </>
      )}
    </>
  );
}

function navigateCommands(event: React.KeyboardEvent<HTMLElement>) {
  if (
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    isComposing(event.nativeEvent) ||
    ![
      "Home",
      "End",
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
    ].includes(event.key)
  )
    return;
  const active = event.target;
  if (!(active instanceof HTMLButtonElement)) return;
  const buttons = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"),
  );
  // Use the rendered rows so a narrow panel, a partially filled last row
  // and the full-width More button all follow the same navigation rules.
  const rows: HTMLButtonElement[][] = [];
  for (const button of buttons) {
    const last = rows.at(-1);
    if (last && last[0].offsetTop === button.offsetTop) last.push(button);
    else rows.push([button]);
  }
  const row = rows.findIndex((items) => items.includes(active));
  if (row < 0) return;
  event.preventDefault();
  const col = rows[row].indexOf(active);
  let next: HTMLButtonElement | undefined;
  if (event.key === "Home") next = buttons[0];
  else if (event.key === "End") next = buttons.at(-1);
  else if (event.key === "ArrowLeft") next = rows[row][col - 1];
  else if (event.key === "ArrowRight") next = rows[row][col + 1];
  else {
    const items = rows[row + (event.key === "ArrowDown" ? 1 : -1)];
    next = items?.[col] ?? items?.at(-1);
  }
  next?.focus({ preventScroll: true });
  next?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function CommandChooser({
  actions,
  config,
  override,
  showProviders,
  disabled,
  focusOnOpen,
  onRun,
}: {
  actions: Action[];
  config: Config;
  override: string | null;
  showProviders: boolean;
  disabled: boolean;
  focusOnOpen: boolean;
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
        autoFocus={focusOnOpen && action === primary[0]}
        aria-label={label}
        aria-description={description + " · " + service.label}
        title={[label, description, service.label, shortcut]
          .filter(Boolean)
          .join(" · ")}
        disabled={disabled}
        onKeyDown={guardToggleKey}
        onClick={() => onRun(action)}
      >
        <span className="launcher-command-icon" aria-hidden="true">
          <ActionIcon icon={action.icon} size={22} />
        </span>
        <span className="launcher-command-copy">
          <span className="launcher-command-name">
            <RailLabel name={label} />
          </span>
          <span className="launcher-command-detail" data-shortcut={!!shortcut}>
            <span className="launcher-command-description">{description}</span>
            {shortcut && <kbd>{shortcut}</kbd>}
          </span>
          {showProviders && (
            <span className="launcher-command-service">
              <CommandService service={service} />
            </span>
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
    <section
      className="command-chooser"
      aria-label={t("选择指令")}
      onKeyDown={navigateCommands}
    >
      <div className="launcher-command-grid">{primary.map(entry)}</div>
      {additional.length > 0 && (
        <>
          <button
            className="launcher-command-more"
            aria-label={t("更多指令")}
            aria-expanded={expanded}
            aria-controls="additional-commands"
            onKeyDown={guardToggleKey}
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
                  aria-description={service.label}
                  title={[label, service.label].filter(Boolean).join(" · ")}
                  onClick={() => {
                    menu.current?.close();
                    onRun(action);
                  }}
                >
                  <ActionIcon icon={action.icon} size={18} />
                  <span>
                    <strong>{label}</strong>
                    <small>
                      <CommandService service={service} />
                    </small>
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
