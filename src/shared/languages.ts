import languages from "./target-languages.json";

function presetForLocale(value: string) {
  try {
    const locale = new Intl.Locale(value.trim().replaceAll("_", "-"));
    const code =
      locale.language === "zh"
        ? locale.maximize().script === "Hant"
          ? "zh-TW"
          : "zh-CN"
        : locale.language;
    return languages.find((l) => l.code === code);
  } catch {
    return undefined;
  }
}

// Used only when creating a profile or resolving an old "follow" preference.
export function initialTargetLanguage(preferred: readonly string[]) {
  for (const value of preferred) {
    const found = presetForLocale(value);
    if (found) return found.name;
  }
  return "English";
}

export function resultLanguageName(value: string) {
  return (
    languages.find((l) => l.code.toLowerCase() === value.toLowerCase())?.name ??
    value
  );
}
// Examples share the closest supported locale. Keep the full tag in prompts,
// saved preferences and user-authored samples.
export function resultLanguageCode(value: string) {
  return (
    languages.find(
      (l) => l.name === value || l.code.toLowerCase() === value.toLowerCase(),
    )?.code ??
    presetForLocale(value)?.code ??
    "en"
  );
}
