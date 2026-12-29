import type { Config, TextProfile } from "./config";
import { getLocale, translate, type Locale } from "./i18n";
import { providerPreset } from "./provider-presets";

// Names created by the catalog are stored in the preset's original language.
// Never look up arbitrary account names or descriptions in the UI dictionary.
export function providerName(
  provider: Pick<TextProfile, "name" | "preset">,
  locale = getLocale(),
) {
  const { name } = provider;
  if (locale === "zh-CN") return name;
  const base = providerPreset(provider.preset).name;
  if (!name.startsWith(base)) return name;
  const suffix = name.slice(base.length);
  if (suffix && !/^ (?:[2-9]|[1-9]\d+)$/.test(suffix)) return name;
  return translate(base, locale) + suffix;
}

export function providerDescription(
  provider: Pick<TextProfile, "description" | "preset">,
  locale = getLocale(),
) {
  const original = providerPreset(provider.preset).description;
  return provider.description === original
    ? translate(original, locale)
    : provider.description;
}

// For read-only consumers such as the floating panel. Editors retain raw values.
export function withProviderNames(config: Config, locale: Locale): Config {
  if (locale === "zh-CN") return config;
  return {
    ...config,
    providers: config.providers.map((p) => ({
      ...p,
      name: providerName(p, locale),
    })),
  };
}
