import test from "node:test";
import assert from "node:assert/strict";
import { defaultConfig, parseConfig } from "../src/shared/config";
import { assignProvider, modelPurposes } from "../src/shared/models";
import {
  defaultSpeech,
  onlineProsody,
  onlineVoices,
  speechChunks,
  speechLanguageKeys,
  systemProsody,
  voiceForLanguage,
} from "../src/shared/tts";

const voices = [
  {
    id: "system:en",
    name: "English",
    local: true,
    lang: "en-US",
    preferred: true,
  },
  { id: "system:tw", name: "TW", lang: "zh-TW", local: true },
  { id: "system:cn", name: "CN", lang: "zh-CN", local: true },
];
test("migrated settings start with local speech; voice mappings survive export and remain independent of the text model", () => {
  const config = defaultConfig();
  config.providers[0].model = "gpt-4o-mini-tts";
  const { tts, ...legacy } = config;
  const migrated = parseConfig({ ...legacy, schemaVersion: 10 });
  assert.deepEqual(migrated.tts, defaultSpeech());
  const online = assignProvider(migrated, "tts", config.providers[0].id);
  assert.equal(
    modelPurposes(online).find((p) => p.id === "tts")?.providerId,
    config.providers[0].id,
  );
  online.tts.languageVoices.en = "api:namespace/model:voice-01";
  online.tts.customVoices = ["namespace/model:voice-01"];
  online.tts.pitch = 62;
  assert.deepEqual(parseConfig(JSON.stringify(online)).tts, online.tts);
  assert.throws(() =>
    parseConfig({ ...online, tts: { ...online.tts, rate: 101 } }),
  );
  assert.throws(() =>
    parseConfig({
      ...online,
      tts: { ...online.tts, onlineProviderId: "missing" },
    }),
  );
});
test("voice routing follows exact, script, base-language and explicit fallback before automatic local matching", () => {
  const cfg = defaultSpeech();
  assert.equal(voiceForLanguage(voices, cfg, "繁體中文")?.id, "system:tw");
  cfg.defaultVoice = "system:cn";
  cfg.onlineProviderId = "voice-source";
  cfg.languageVoices = { en: "api:alloy", "zh-Hant": "system:tw" };
  const all = [...voices, ...onlineVoices(cfg)];
  assert.equal(voiceForLanguage(all, cfg, "eng")?.id, "api:alloy");
  assert.equal(voiceForLanguage(all, cfg, "zh-HK")?.id, "system:tw");
  assert.equal(voiceForLanguage(all, cfg, "fr")?.id, "system:cn");
  assert.equal(voiceForLanguage(voices, cfg, "en")?.id, "system:cn");
  assert.equal(
    voiceForLanguage(onlineVoices(cfg), defaultSpeech(), "und"),
    undefined,
  );
});
test("speech previews follow regional, script and base rules without duplicates", () => {
  const keys = (tag: string) => speechLanguageKeys(new Intl.Locale(tag));
  assert.deepEqual(keys("zh-TW"), ["zh-TW", "zh-Hant-TW", "zh-Hant", "zh"]);
  assert.deepEqual(keys("zh-Hant-TW"), [
    "zh-Hant-TW",
    "zh-TW",
    "zh-Hant",
    "zh",
  ]);
  assert.deepEqual(keys("zh-Hans-TW"), ["zh-Hans-TW", "zh-Hans", "zh"]);
  assert.deepEqual(keys("zh-HK"), ["zh-HK", "zh-Hant-HK", "zh-Hant", "zh"]);
  assert.deepEqual(keys("zh-SG"), ["zh-SG", "zh-Hans-SG", "zh-Hans", "zh"]);
  assert.deepEqual(keys("zh-Hant"), ["zh-Hant", "zh"]);
  assert.deepEqual(keys("zh"), ["zh"]);
  assert.deepEqual(keys("en-GB"), ["en-GB", "en-Latn-GB", "en-Latn", "en"]);
  assert.deepEqual(keys("und"), ["und"]);
});
test("voice failures point to the assignment that supplied the voice", () => {
  const config = defaultSpeech();
  config.languageVoices = {
    zh: "system:cn",
    "zh-Hant": "system:tw",
    "zh-HK": "system:en",
  };
  const language = (tag: string) =>
    voiceForLanguage(voices, config, tag)?.assignedLanguage;
  assert.equal(language("zh-HK"), "zh-HK");
  assert.equal(language("繁體中文"), "zh-Hant");
  assert.equal(language("简体中文"), "zh");
  config.languageVoices["zh-HK"] = "system:missing";
  assert.equal(language("zh-HK"), "zh-Hant");
  assert.equal(language("ja"), undefined);
});
test("long speech preserves characters and bounds individual requests; online pitch and speed compose independently", () => {
  const phrase = "🦊这是一个测试。 This is a sentence! ";
  const text = phrase.repeat(90).trim();
  const chunks = speechChunks(text, 90);
  assert.equal(chunks.join(""), text);
  assert.ok(chunks.every((c) => c.length <= 90 && !/^[\uDC00-\uDFFF]/.test(c)));
  const cfg = defaultSpeech();
  cfg.pitch = 100;
  cfg.rate = -100;
  cfg.volume = -100;
  const p = onlineProsody(cfg);
  assert.equal(p.speed * p.playbackRate, 0.5);
  assert.equal(p.volume, 0);
  assert.equal(systemProsody(cfg).pitch, 2);
  assert.equal(systemProsody(cfg).volume, 0);
});

test("online voices follow the selected protocol and model instead of always listing OpenAI voices", () => {
  const settings = { ...defaultSpeech(), onlineProviderId: "speech" };
  const provider = { preset: "mimo", model: "mimo-v2.5-tts" };
  const mimo = onlineVoices(settings, provider);
  assert.ok(mimo.some((v) => v.id === "api:冰糖"));
  assert.ok(mimo.some((v) => v.id === "api:Mia"));
  assert.ok(!mimo.some((v) => v.id === "api:alloy"));
  assert.deepEqual(
    onlineVoices(settings, { ...provider, model: "mimo-v2-tts" }).map(
      (v) => v.name,
    ),
    ["mimo_default", "default_zh", "default_en"],
  );
  const alias = onlineVoices(settings, {
    preset: "custom",
    model: "deployment",
    speechProtocol: "mimo",
  });
  assert.deepEqual(alias, mimo);
  const legacy = onlineVoices(settings, { preset: "openai", model: "tts-1" });
  assert.ok(legacy.some((v) => v.id === "api:alloy"));
  assert.ok(!legacy.some((v) => v.id === "api:marin"));
  assert.ok(
    onlineVoices(settings, { preset: "openai", model: "gpt-4o-mini-tts" }).some(
      (v) => v.id === "api:marin",
    ),
  );
});

test("equivalent regional tags share a voice without overriding explicit scripts", () => {
  const settings = defaultSpeech();
  const installed = [
    "en-US",
    "en-GB",
    "zh-HK",
    "zh-TW",
    "zh-CN",
    "sr-Cyrl-RS",
    "sr-Latn",
  ].map((lang) => ({ id: lang, lang, name: lang, local: true }));
  const voice = (tag: string) => voiceForLanguage(installed, settings, tag);
  assert.equal(voice("en-Latn-GB")?.id, "en-GB");
  assert.equal(voice("zh-Hant-TW")?.id, "zh-TW");
  assert.equal(voice("zh-Hans-TW")?.id, "zh-CN");
  assert.equal(voice("sr-Latn-RS")?.id, "sr-Latn");
  settings.defaultVoice = "en-US";
  assert.equal(voice("en-Latn-GB")?.id, "en-US");
  settings.languageVoices = {
    "en-Latn-GB": "en-GB",
    en: "en-US",
    "zh-TW": "zh-TW",
    "zh-Hant": "zh-HK",
    "zh-Hans": "zh-CN",
    "sr-Latn": "sr-Latn",
    "sr-RS": "sr-Cyrl-RS",
  };
  assert.equal(voice("en-GB")?.assignedLanguage, "en-Latn-GB");
  assert.equal(voice("en-GB")?.id, "en-GB");
  assert.equal(voice("zh-Hant-TW")?.assignedLanguage, "zh-TW");
  assert.equal(voice("zh-Hans-TW")?.assignedLanguage, "zh-Hans");
  assert.equal(voice("sr-Latn-RS")?.assignedLanguage, "sr-Latn");
  settings.languageVoices["zh-Hant-TW"] = "en-US";
  assert.equal(voice("zh-Hant-TW")?.id, "en-US");
  assert.equal(voice("zh-TW")?.assignedLanguage, "zh-TW");
  settings.languageVoices["zh-Hant-TW"] = "missing";
  assert.equal(voice("zh-Hant-TW")?.assignedLanguage, "zh-TW");
  assert.equal(voice("zh-HK")?.assignedLanguage, "zh-Hant");
  assert.equal(voice("zh-Hant")?.assignedLanguage, "zh-Hant");
  assert.equal(voice("en")?.assignedLanguage, "en");
});
