import assert from "node:assert/strict";
import test from "node:test";
import {
  createProvider,
  defaultConfig,
  OFFLINE_OCR_ID,
  parseConfig,
} from "../src/shared/config";
import {
  lostModelAssignments,
  updateProviderModel,
} from "../src/shared/models";
import { chooseProviderModel } from "../src/shared/provider-model";

function fixture() {
  const config = defaultConfig();
  const primary = config.providers[0];
  primary.model = "gpt-4.1-mini";
  config.defaults.ocrProfileId = primary.id;
  config.actions.find((a) => a.id === "dictionary")!.providerId = primary.id;
  config.noteSuggestion.providerId = primary.id;
  config.languageDetection = { mode: "llm", providerId: primary.id };
  const speech = chooseProviderModel(primary, "tts-1", true);
  return { config, primary, speech };
}

test("only incompatible assignments are listed, and planning does not edit the live config", () => {
  const { config, primary, speech } = fixture();
  const before = structuredClone(config);
  assert.deepEqual(lostModelAssignments(config, primary), []);
  assert.deepEqual(
    lostModelAssignments(
      config,
      chooseProviderModel(primary, "private", true),
    ).map((x) => x.id),
    ["ocr"],
  );
  assert.deepEqual(
    lostModelAssignments(config, speech).map((x) => x.id),
    [
      "default",
      "action:dictionary",
      "noteSuggestion",
      "ocr",
      "languageDetection",
    ],
  );
  assert.deepEqual(config, before);
});

test("model changes prefer configured text providers and respect an explicit replacement", () => {
  const { config, primary, speech } = fixture();
  config.providers.push(
    { ...createProvider("custom", "empty"), model: "" },
    { ...createProvider("openai", "off"), enabled: false },
    createProvider("google-translate", "translate"),
    { ...speech, id: "tts" },
    createProvider("openai", "first"),
    createProvider("openai", "chosen"),
  );
  for (const invalid of [
    undefined,
    "off",
    "translate",
    "tts",
    primary.id,
    "missing",
  ]) {
    const next = updateProviderModel(config, speech, invalid);
    assert.equal(next.defaults.textProfileId, "first");
  }
  const next = updateProviderModel(config, speech, "chosen");
  assert.equal(next.defaults.textProfileId, "chosen");
  assert.equal(next.defaults.ocrProfileId, OFFLINE_OCR_ID);
  assert.equal(next.noteSuggestion.providerId, null);
  assert.equal(next.languageDetection.mode, "basic");
  assert.equal(
    next.actions.find((a) => a.id === "dictionary")?.providerId,
    null,
  );
  const saved = JSON.stringify(next);
  assert.deepEqual(parseConfig(saved), JSON.parse(saved));
  assert.equal(config.defaults.textProfileId, primary.id);
});

test("changing an already speech-only account does not silently reassign the placeholder text default", () => {
  const { config, speech } = fixture();
  const voiceOnly = updateProviderModel(config, speech);
  assert.equal(voiceOnly.defaults.textProfileId, speech.id);
  voiceOnly.providers.push(createProvider("openai", "new"));
  voiceOnly.tts.onlineProviderId = speech.id;
  const moreSpeech = chooseProviderModel(speech, "tts-1-hd", true);
  assert.deepEqual(lostModelAssignments(voiceOnly, moreSpeech), []);
  assert.equal(
    updateProviderModel(voiceOnly, moreSpeech).defaults.textProfileId,
    speech.id,
  );
  assert.deepEqual(
    lostModelAssignments(
      voiceOnly,
      chooseProviderModel(speech, "gpt-4.1-mini", true),
    ).map((p) => p.id),
    ["tts"],
  );
});
