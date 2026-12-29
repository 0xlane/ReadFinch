import { useEffect, useId, useRef, useState } from "react";
import { Check, Copy, Sparkles } from "lucide-react";
import type { Action, Config } from "../shared/config";
import { buildActionHelperPrompt } from "../shared/action-ai-helper";
import { getLocale, t } from "../shared/i18n";
import { resultLanguageName } from "../shared/languages";
import { guardToggleKey, isComposing } from "./keyboard";
import { useCopyFeedback } from "./useCopyFeedback";

export function ActionAIHelper({
  action,
  config,
}: {
  action: Action;
  config: Config;
}) {
  const id = useId(),
    trigger = useRef<HTMLButtonElement>(null),
    popover = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const { copy, copied, copyError, resetCopy } = useCopyFeedback(action.id);
  useEffect(() => {
    const panel = popover.current;
    if (!open || !panel || !trigger.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting && panel.matches(":popover-open"))
        panel.hidePopover();
    });
    observer.observe(trigger.current);
    return () => observer.disconnect();
  }, [open]);
  function copyPrompt() {
    // Build on click, so unsaved edits are included. No credentials enter this input.
    const text = buildActionHelperPrompt({
      action,
      otherActionNames: config.actions
        .filter((a) => a.id !== action.id)
        .map((a) => a.name),
      uiLocale:
        config.appearance.language === "system"
          ? getLocale()
          : config.appearance.language,
      targetLanguage: resultLanguageName(config.defaults.targetLanguage),
    });
    void copy(text);
  }
  return (
    <>
      <button
        ref={trigger}
        className="secondary compact assist"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        popoverTarget={id}
        onKeyDown={guardToggleKey}
      >
        <Sparkles size={14} />
        {t("让 AI 帮我配置")}
      </button>
      <div
        id={id}
        ref={popover}
        popover="auto"
        role="dialog"
        aria-labelledby={id + "-title"}
        aria-describedby={id + "-description"}
        className="command-ai-popover"
        onBeforeToggle={resetCopy}
        onToggle={(e) => {
          const visible = e.currentTarget.matches(":popover-open");
          setOpen(visible);
          if (visible)
            e.currentTarget
              .querySelector("button")
              ?.focus({ preventScroll: true });
        }}
        onKeyDown={(event) => {
          if (
            event.key !== "Tab" ||
            event.defaultPrevented ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            isComposing(event.nativeEvent)
          )
            return;
          // The helper has a single action. Hiding restores the trigger,
          // so a forward Tab can continue to the command name.
          event.currentTarget.hidePopover();
          if (event.shiftKey) event.preventDefault();
        }}
      >
        <h3 id={id + "-title"}>{t("让 AI 帮我配置")}</h3>
        <p id={id + "-description"}>
          {t(
            "复制提示词，粘贴给常用的 AI 助手。它会先询问需求，再指导你逐项填写。提示词包含当前指令的配置和其他指令的名称，请在发送前检查内容。复制时不会读取提供商凭据。",
          )}
        </p>
        {copyError && (
          <p className="error" role="alert">
            {t("复制失败，请重试")}
          </p>
        )}
        <button
          className="primary compact"
          aria-label={t(copied ? "已复制" : "复制提示词")}
          onKeyDown={guardToggleKey}
          onClick={copyPrompt}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          <span role="status">{t(copied ? "已复制" : "复制提示词")}</span>
        </button>
      </div>
    </>
  );
}
