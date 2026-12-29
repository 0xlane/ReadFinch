import assert from "node:assert/strict";
import test from "node:test";
import {
  createProvider,
  defaultConfig,
  OFFLINE_OCR_ID,
  parseConfig,
} from "../src/shared/config";
import {
  applyModelDirectory,
  lostModelAssignments,
  modelOptions,
  updateProviderModel,
} from "../src/shared/models";
import {
  chooseProviderModel,
  toggleCustomModel,
} from "../src/shared/provider-model";
import { modelKind } from "../src/shared/model-capabilities";
import { ModelDirectory } from "../src/shared/model-directory";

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

test("a background catalog refresh cannot move assigned features even if a model changes category", () => {
  const { config, primary } = fixture();
  const directory = new ModelDirectory({
    modelsDev: [
      { id: "openai/gpt-4.1-mini", name: "Changed", kind: "speech" },
      { id: "openai/tts-1", name: "Reclassified", kind: "text" },
      { id: "openai/new-vision", name: "New", kind: "vision" },
    ],
    openRouter: [],
  });
  const voice = { ...primary, id: "reader", model: "tts-1" };
  config.providers.push(voice);
  config.tts.onlineProviderId = voice.id;
  const before = structuredClone(config);
  assert.equal(applyModelDirectory(config, directory), config);
  assert.deepEqual(config, before);
  assert.equal(
    modelKind(toggleCustomModel(primary, true, directory)),
    "vision",
  );
  assert.equal(
    modelKind(chooseProviderModel(voice, "tts-1", false, directory)),
    "speech",
  );
  assert.deepEqual(
    modelOptions(
      config,
      primary.id,
      [primary.model, "new-vision"],
      directory,
    ).map((m) => m.kind),
    ["vision", "vision"],
  );
  const unassigned = { ...primary, id: "other", model: "new-vision" };
  config.providers.push(unassigned);
  const next = applyModelDirectory(config, directory);
  assert.equal(modelKind(next.providers[0]), "vision");
  assert.equal(modelKind(next.providers[1]), "speech");
  assert.equal(modelKind(next.providers[2]), "vision");
  assert.equal(modelKind(unassigned), "text");
  assert.equal(applyModelDirectory(next, directory), next);
  assert.equal(next.defaults.textProfileId, primary.id);
  assert.equal(next.defaults.ocrProfileId, primary.id);
  assert.equal(next.tts.onlineProviderId, voice.id);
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
