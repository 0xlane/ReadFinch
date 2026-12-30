import { z } from "zod";
import {
  isLegacyOpenAiSpeech,
  speechModelName,
  speechProtocol,
  type ModelCapabilities,
} from "./model-capabilities";

export const OnlineVoiceIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
const voiceId = z.string().trim().max(512);
const dial = z.number().int().min(-100).max(100);
export const SpeechConfigSchema = z.strictObject({
  onlineProviderId: z.string().min(1).max(100).nullable(),
  customVoices: z.array(OnlineVoiceIdSchema).max(48),
  defaultVoice: voiceId,
  languageVoices: z.record(
    z
      .string()
      .regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/)
      .max(48)
      .refine((tag) => {
        try {
          return new Intl.Locale(tag).baseName === tag;
        } catch {
          return false;
        }
      }),
    voiceId.min(1),
  ),
  rate: dial,
  pitch: dial,
  volume: dial,
});
export type SpeechConfig = z.infer<typeof SpeechConfigSchema>;
export const defaultSpeech = (): SpeechConfig => ({
  onlineProviderId: null,
  customVoices: [],
  defaultVoice: "",
  languageVoices: {},
  rate: 0,
  pitch: 0,
  volume: 0,
});
export type VoiceChoice = {
  id: string;
  name: string;
  lang: string;
  local: boolean;
  preferred?: boolean;
};
export const onlineVoiceNames = [
  "alloy",
  "ash",
  "ballad",
  "cedar",
  "coral",
  "echo",
  "fable",
  "marin",
  "nova",
  "onyx",
  "sage",
  "shimmer",
  "verse",
];
export function onlineVoices(
  settings: SpeechConfig,
  provider?: ModelCapabilities,
): VoiceChoice[] {
  const protocol = provider ? speechProtocol(provider) : "openai";
  const names =
    protocol === "mimo"
      ? provider && speechModelName(provider) === "mimo-v2-tts"
        ? ["mimo_default", "default_zh", "default_en"]
        : [
            "mimo_default",
            "冰糖",
            "茉莉",
            "苏打",
            "白桦",
            "Mia",
            "Chloe",
            "Milo",
            "Dean",
          ]
      : provider && isLegacyOpenAiSpeech(provider)
        ? [
            "alloy",
            "ash",
            "coral",
            "echo",
            "fable",
            "onyx",
            "nova",
            "sage",
            "shimmer",
          ]
        : onlineVoiceNames;
  return settings.onlineProviderId
    ? [...new Set([...names, ...settings.customVoices])].map((name) => ({
        id: "api:" + name,
        name,
        lang: "mul",
        local: false,
      }))
    : [];
}
export function onlineProsody({ rate, pitch, volume }: SpeechConfig) {
  const playbackRate = Math.pow(2, pitch / 100);
  return {
    playbackRate,
    speed: Math.max(0.25, Math.min(4, Math.pow(2, rate / 100) / playbackRate)),
    volume: (volume + 100) / 200,
  };
}
const names: Record<string, string> = {
  简体中文: "zh-CN",
  繁體中文: "zh-TW",
  繁体中文: "zh-TW",
  English: "en",
  日本語: "ja",
  한국어: "ko",
  Français: "fr",
  Deutsch: "de",
  Español: "es",
};
function speechLocale(language: string) {
  try {
    return new Intl.Locale(names[language] ?? language.replaceAll("_", "-"));
  } catch {
    return new Intl.Locale("und");
  }
}
export function speechTag(language: string) {
  return speechLocale(language).baseName;
}
// A preview should use the same script and language as the actual reader.
export function speechLanguageKeys(locale: Intl.Locale) {
  const keys = new Set([locale.baseName]);
  const { language, region } = locale;
  if (!language) return [...keys];
  let script = locale.script;
  if (region) {
    // zh-TW and zh-Hant-TW are equivalent. Never drop an explicit
    // non-default script (zh-Hans-TW), or infer a region from a script.
    const regional = new Intl.Locale(language + "-" + region);
    const expanded = regional.maximize();
    script ??= expanded.script;
    if (script === expanded.script) {
      keys.add(regional.baseName);
      keys.add(expanded.baseName);
    }
  }
  if (script) keys.add(language + "-" + script);
  keys.add(language);
  return [...keys];
}
export function voiceForLanguage(
  voices: VoiceChoice[],
  settings: SpeechConfig,
  language: string,
): (VoiceChoice & { assignedLanguage?: string }) | undefined {
  const locale = speechLocale(language);
  for (const key of speechLanguageKeys(locale)) {
    const chosen = voices.find((v) => v.id === settings.languageVoices[key]);
    // A regional tag can use a script or base-language assignment. Settings
    // should open that existing rule instead of creating a narrower override.
    if (chosen) return { ...chosen, assignedLanguage: key };
  }
  const fallback = voices.find((v) => v.id === settings.defaultVoice);
  if (fallback) return fallback;
  const local = voices.filter((v) => v.local);
  const script = locale.maximize().script;
  let regionMatch: VoiceChoice | undefined;
  let scriptMatch: VoiceChoice | undefined;
  let languageMatch: VoiceChoice | undefined;
  for (const voice of local) {
    const candidate = speechLocale(voice.lang);
    if (candidate.baseName === locale.baseName) return voice;
    if (!locale.language || candidate.language !== locale.language) continue;
    languageMatch ??= voice;
    if (candidate.maximize().script !== script) continue;
    scriptMatch ??= voice;
    if (locale.region && candidate.region === locale.region)
      regionMatch ??= voice;
  }
  return (
    regionMatch ??
    scriptMatch ??
    languageMatch ??
    local.find((v) => v.preferred) ??
    local[0]
  );
}
// The system API uses a multiplier for rate and pitch, and a bounded 0..1 gain for volume.
// A neutral gain leaves room for both halves of the volume control.
export function systemProsody({ rate, pitch, volume }: SpeechConfig) {
  return {
    rate: Math.max(0.1, 1 + rate / 100),
    pitch: 1 + pitch / 100,
    volume: (volume + 100) / 200,
  };
}
export function speechChunks(text: string, limit = 600) {
  const pieces: string[] = [];
  let remaining = text.trim();
  while (remaining.length > limit) {
    let boundary = remaining
      .slice(0, limit)
      .search(/[。！？.!?]\s*[^。！？.!?]*$/u);
    boundary =
      boundary >= limit / 3 ? boundary + 1 : remaining.lastIndexOf(" ", limit);
    if (boundary < limit / 3) boundary = limit;
    if (/[\uD800-\uDBFF]/.test(remaining[boundary - 1])) boundary--;
    pieces.push(remaining.slice(0, boundary));
    remaining = remaining.slice(boundary);
  }
  if (remaining) pieces.push(remaining);
  return pieces;
}
