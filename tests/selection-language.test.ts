import assert from "node:assert/strict";
import test from "node:test";
import { basicLanguage, detectLanguage } from "../src/core/language";
import { defaultConfig } from "../src/shared/config";

test("single-script lookups can select a local voice below the trigram length threshold", async () => {
  const config = defaultConfig();
  config.languageDetection = {
    mode: "llm",
    providerId: config.defaults.textProfileId,
  };
  let requests = 0;
  for (const [sample, language] of [
    ["Γεια", "el"],
    ["Ευχαριστώ", "el"],
    ["สวัสดี!", "th"],
    ["தமிழ்", "ta"],
    ["বাংলা", "bn"],
    ["ქართული", "ka"],
    ["Հայերեն", "hy"],
    ["ភាសា", "km"],
    ["ສະບາຍດີ", "lo"],
    ["行く", "ja"],
    ["안녕", "ko"],
    ["好", "zh"],
  ]) {
    assert.equal(basicLanguage(sample), language, sample);
    assert.equal(
      await detectLanguage(
        config,
        sample,
        new AbortController().signal,
        async () => {
          requests++;
          return {};
        },
        async () => "fr",
      ),
      language,
      sample,
    );
  }
  assert.equal(requests, 0);
});

test("ambiguous short scripts, isolated symbols, digit strings and mixed alphabets stay unknown", () => {
  for (const sample of [
    "π = 3.14",
    "α + β",
    "੨੦੨੬",
    "๒๕๖๐",
    "€4.99",
    "مرحبا",
    "سلام",
    "Привет",
    "राम",
    "אבג",
    "καΣ ABC",
    "ไทยΓεια",
    "café",
    "😄",
  ])
    assert.equal(basicLanguage(sample), "und", sample);
});
