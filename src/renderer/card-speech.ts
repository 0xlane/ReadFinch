import { t } from "../shared/i18n";
import { isComposing, selectedReadingRange } from "./keyboard";
import type { useSpeechStatus } from "./speech";

export type CardReader = {
  key: string;
  words: string;
  language?: string;
  icon: boolean;
  label: string;
  title: string;
};

// Liquid renders plain DOM, so preserve labels and update controls in place.
// Even two buttons reading the same word may select different voices.
export function cardReaders(
  wrap: HTMLElement,
  prefix: string,
  enabled: boolean,
) {
  const readers = new Map<HTMLElement, CardReader>();
  for (const el of wrap.querySelectorAll<HTMLElement>(
    "[data-speak], [data-speak-autoplay]",
  )) {
    const text = (
      (el.hasAttribute("data-marks") ? el.dataset.original : undefined) ??
      el.textContent ??
      ""
    ).trim();
    const icon = !text || text === "♪";
    const words = el.dataset.speak?.trim() || (icon ? "" : text);
    if (el instanceof HTMLButtonElement) {
      el.disabled = !enabled || !words;
      if (icon) el.dataset.speakIcon = "";
    } else if (
      el.hasAttribute("data-speak") &&
      !el.closest("button, summary")
    ) {
      el.setAttribute("role", "button");
      if (enabled && words) el.tabIndex = 0;
      else el.setAttribute("aria-disabled", "true");
    }
    readers.set(el, {
      key: prefix + ":" + readers.size,
      words,
      language: el.dataset.speakLang,
      icon,
      label: el.getAttribute("aria-label") || t("朗读"),
      title: el.title,
    });
  }
  return readers;
}

// A drag to select a word still dispatches click, and a double-click starts
// with one ordinary click. Never send either selection to the speech service.
function selecting(el: HTMLElement) {
  const range = selectedReadingRange();
  return (
    range &&
    (el.contains(range.startContainer) || el.contains(range.endContainer))
  );
}

export function bindCardSpeech(
  wrap: HTMLElement,
  readers: Map<HTMLElement, CardReader>,
  play: (el: HTMLElement) => void,
) {
  if (!readers.size) return;
  let pending: AbortController | undefined;
  const cancel = () => pending?.abort();
  const click = (event: MouseEvent) => {
    const el =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("button, summary, [data-speak]")
        : null;
    if (!el?.hasAttribute("data-speak") || event.defaultPrevented) return;
    const reader = readers.get(el);
    if (!reader?.words) return;
    cancel();
    if (!event.detail || el instanceof HTMLButtonElement || reader.icon) {
      play(el);
      return;
    }
    if (event.detail > 1 || selecting(el)) return;
    // Only defer pointer activation of selectable text. A second press,
    // navigation or switching windows must not start a delayed reading.
    pending = new AbortController();
    const { signal } = pending;
    window.addEventListener("pointerdown", cancel, { capture: true, signal });
    window.addEventListener("keydown", cancel, { capture: true, signal });
    window.addEventListener("blur", cancel, { signal });
    document.addEventListener("visibilitychange", cancel, { signal });
    const timer = window.setTimeout(() => {
      cancel();
      if (el.isConnected && !document.hidden && !selecting(el)) play(el);
    }, 300);
    signal.addEventListener("abort", () => clearTimeout(timer));
  };
  // Keep native button activation. For text, Enter activates on press and
  // Space activates on release only if focus stayed on the same control.
  let space: HTMLElement | null = null;
  const release = () => {
    space = null;
  };
  const key = (event: KeyboardEvent) => {
    const el = event.target;
    if (
      !(el instanceof HTMLElement) ||
      !el.hasAttribute("data-speak") ||
      !readers.get(el)?.words ||
      (event.key !== "Enter" && event.key !== " ") ||
      event.defaultPrevented
    )
      return;
    if (event.repeat || isComposing(event)) {
      event.preventDefault();
      return;
    }
    if (
      el.getAttribute("role") !== "button" ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    event.preventDefault();
    if (event.type === "keydown") {
      if (event.key === "Enter") el.click();
      else space = el;
    } else if (event.key === " " && space === el) {
      release();
      el.click();
    }
  };
  wrap.addEventListener("keydown", key);
  wrap.addEventListener("keyup", key);
  wrap.addEventListener("focusout", release);
  wrap.addEventListener("click", click);
  return () => {
    cancel();
    wrap.removeEventListener("keydown", key);
    wrap.removeEventListener("keyup", key);
    wrap.removeEventListener("focusout", release);
    wrap.removeEventListener("click", click);
  };
}

export function reflectCardSpeech(
  readers: Map<HTMLElement, CardReader>,
  speech: ReturnType<typeof useSpeechStatus>,
) {
  for (const [el, { key, icon, label, title }] of readers) {
    if (el.dataset.speak === undefined) continue;
    const selected = key === speech.key;
    const status = selected ? speech.status : "idle";
    const loading = status === "loading";
    const active = loading || status === "playing";
    const error = selected ? speech.error : "";
    const action = active ? t("停止朗读") : label;
    if (icon) el.setAttribute("aria-label", action);
    el.setAttribute("aria-busy", String(loading));
    el.setAttribute("aria-pressed", String(active));
    if (error) el.setAttribute("aria-description", error);
    else el.removeAttribute("aria-description");
    el.title = loading
      ? t("正在准备音频，点击停止")
      : error || (active ? action : title || label);
    if (status === "idle") delete el.dataset.speakState;
    else el.dataset.speakState = status;
  }
}
