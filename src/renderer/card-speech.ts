import { t } from "../shared/i18n";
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
