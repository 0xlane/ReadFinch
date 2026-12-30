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

// Detection returns BCP 47 tags, while preferences can be names or imported
// tags. Unknown tags must not inherit resultLanguageCode's English fallback.
function baseLanguage(value: string) {
  const input = value.trim().toLowerCase().replaceAll("_", "-");
  const tag =
    languages.find((item) => item.name.toLowerCase() === input)?.code ?? input;
  if (!tag || tag === "auto" || tag === "und") return "";
  try {
    return new Intl.Locale(tag).language ?? "";
  } catch {
    return input;
  }
}

export function sameLanguage(left: string, right: string) {
  const language = baseLanguage(left);
  return !!language && language === baseLanguage(right);
}

export function defaultSecondaryLanguage(primary: string) {
  return sameLanguage(primary, "en") ? "简体中文" : "English";
}

type LanguagePair = {
  targetLanguage: string;
  secondaryLanguage: string | null;
};

// Imported profiles may specify equivalent tags. Treat this as disabled without
// rewriting the profile or changing its sync fingerprint.
export function effectiveSecondaryLanguage({
  targetLanguage,
  secondaryLanguage,
}: LanguagePair) {
  return secondaryLanguage && !sameLanguage(targetLanguage, secondaryLanguage)
    ? secondaryLanguage
    : null;
}

// Choosing the current secondary language as the primary swaps the pair.
export function withPrimaryLanguage<T extends LanguagePair>(
  defaults: T,
  targetLanguage: string,
): T {
  const secondary = defaults.secondaryLanguage;
  return {
    ...defaults,
    targetLanguage,
    secondaryLanguage:
      secondary && sameLanguage(secondary, targetLanguage)
        ? defaults.targetLanguage
        : secondary,
  };
}

export function translationTarget(
  source: string,
  primary: string,
  secondary: string | null,
) {
  const alternate = sameLanguage(source, primary)
    ? effectiveSecondaryLanguage({
        targetLanguage: primary,
        secondaryLanguage: secondary,
      })
    : null;
  return resultLanguageName(alternate ?? primary);
}
