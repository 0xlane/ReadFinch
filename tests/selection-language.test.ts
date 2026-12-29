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

test("inline examples use the surrounding language while standalone quotes keep their own", () => {
  for (const [sample, language] of [
    ["这是『ありがとう』的用法。", "zh"],
    ["这个词（ありがとう）是什么意思？", "zh"],
    ["这个词(ありがとう)是什么意思？", "zh"],
    ["‘안녕하세요’是什么意思？", "zh"],
    ["请翻译'고맙다'的意思。", "zh"],
    ["要查的词 «안녕하세요» 读音是什么？", "zh"],
    ["今天我们学习「谢谢」和『ありがとう』。", "zh"],
    ["请比较 `こんにちは` 和 “안녕하세요”。", "zh"],
    ['请告诉我 "ありがとう" 的用法。', "zh"],
    ["What does ‘こんにちは’ mean?", "en"],
    ["What's 'こんにちは' in English?", "en"],
    ["Please look up ‘한글’ in the dictionary.", "en"],
    ["한국어로 ‘ありがとう’는 뭐예요?", "ko"],
    ["『안녕』を日本語で教えて。", "ja"],
    ["‘ありがとう’", "ja"],
    ["(안녕하세요)", "ko"],
    ["『ありがとう』！", "ja"],
    ["（こんにちは）😊", "ja"],
    ["『ありがとう』と言いました。", "ja"],
    ["例『ありがとう』", "ja"],
    ["自動車（じどうしゃ）", "ja"],
    ["東京(とうきょう) 都(と)", "ja"],
    ["日本語（にほんご）。", "ja"],
    ["韓國語(한국어)", "ko"],
    ["‘안녕’ ‘안녕하세요’", "ko"],
  ])
    assert.equal(basicLanguage(sample), language, sample);
});
