import { useMemo, useRef, type KeyboardEvent } from "react";
import { getLocale, type Locale } from "../shared/i18n";
import languages from "../shared/target-languages.json";
import { isComposing } from "./keyboard";

function choice(code: string, value: string, local: string) {
  const native = local === value ? undefined : value;
  return {
    code,
    value,
    local,
    native,
    label: native ? local + " (" + native + ")" : local,
  };
}

function languageOptions(locale: Locale, value: string) {
  const names = new Intl.DisplayNames([locale], {
    type: "language",
    fallback: "none",
  });
  const options = languages.map(({ code, name }) => {
    // The two Chinese presets describe scripts, not regional dialects.
    const tag =
      code === "zh-CN" ? "zh-Hans" : code === "zh-TW" ? "zh-Hant" : code;
    return choice(code, name, names.of(tag) ?? name);
  });
  if (
    !value ||
    value === "auto" ||
    value === "system" ||
    options.some((o) => o.value === value)
  )
    return options;

  // Imported profiles can store tags or free-form language names. Show a
  // known tag once, and keep its exact spelling as the submitted value.
  try {
    const code = new Intl.Locale(value.replaceAll("_", "-")).baseName;
    const preset = options.find((o) => o.code === code);
    if (preset) preset.value = value;
    else options.unshift(choice(code, value, names.of(code) ?? value));
  } catch {
    options.unshift(choice(value, value, value));
  }
  return options;
}

export function languageCaption(value: string) {
  return (
    languageOptions(getLocale(), value).find((o) => o.value === value)?.local ??
    value
  );
}

export function useLanguagePicker(value: string) {
  const locale = getLocale();
  const choices = useMemo(
    () => languageOptions(locale, value),
    [locale, value],
  );
  const selected = choices.find((o) => o.value === value);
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

  return { locale, choices, selected, onKeyDown, resetPrefix };
}
