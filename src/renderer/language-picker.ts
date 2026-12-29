import { useMemo, useRef, type KeyboardEvent } from "react";
import { getLocale, type Locale } from "../shared/i18n";
import languages from "../shared/target-languages.json";
import { isComposing } from "./keyboard";

function languageOptions(locale: Locale) {
  const names = new Intl.DisplayNames([locale], { type: "language" });
  return languages.map(({ code, name }) => {
    // The two Chinese presets describe scripts, not regional dialects.
    const tag =
      code === "zh-CN" ? "zh-Hans" : code === "zh-TW" ? "zh-Hant" : code;
    const local = names.of(tag) ?? name;
    const native = local === name ? undefined : name;
    return {
      code,
      name,
      local,
      native,
      label: native ? local + " (" + native + ")" : local,
    };
  });
}

export function useLanguagePicker() {
  const locale = getLocale();
  const choices = useMemo(() => languageOptions(locale), [locale]);
  const typed = useRef({ prefix: "", time: 0 });
  function resetPrefix() {
    typed.current.prefix = "";
  }

  // Chromium matches one option label. Keep native spelling and language
  // codes usable after localization, without committing until Enter or click.
  function onKeyDown(event: KeyboardEvent<HTMLSelectElement>) {
    const select = event.currentTarget;
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      isComposing(event.nativeEvent) ||
      !/^[a-z-]$/i.test(event.key) ||
      !select.matches(":open")
    )
      return resetPrefix();
    const previous =
      event.target !== select && event.timeStamp - typed.current.time < 900
        ? typed.current.prefix
        : "";
    const key = event.key.toLowerCase();
    const prefix = previous === key ? key : previous + key;
    const matches = Array.from(select.options).filter(
      (option) =>
        !option.disabled &&
        [option.label, option.value, option.dataset.code].some((text) =>
          text?.toLowerCase().startsWith(prefix),
        ),
    );
    event.preventDefault();
    if (!matches.length) return resetPrefix();
    const current = matches.findIndex((o) => o === document.activeElement);
    const index = previous === key ? (current + 1) % matches.length : 0;
    matches[index]?.focus();
    typed.current = { prefix, time: event.timeStamp };
  }

  return { locale, choices, onKeyDown, resetPrefix };
}
