import assert from "node:assert/strict";
import test from "node:test";
import {
  basicLanguage,
  detectLanguage,
  detectLanguageWithSource,
} from "../src/core/language";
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

test("a single model tag can be quoted, fenced or returned in a code object", async () => {
  const config = defaultConfig();
  config.languageDetection = {
    mode: "llm",
    providerId: config.defaults.textProfileId,
  };
  let calls = 0;
  const detect = (reply: string) =>
    detectLanguage(
      config,
      "请帮我看一下这个词是什么意思。",
      new AbortController().signal,
      async () => ({}),
      async (profile) => {
        calls++;
        assert.equal(profile.stream, false);
        return reply;
      },
    );

  const valid = [
    ["en-US", "en-US"],
    [" en_us ", "en-US"],
    ["zh_Hant_TW", "zh-Hant-TW"],
    ["'es_419'", "es-419"],
    ["`en-GB`", "en-GB"],
    ["```text\r\nfr\r\n```", "fr"],
    ["```\nDE\n```", "de"],
    ['"ja"', "ja"],
    ['{"code":"eng"}', "en"],
    ['```json\n{"reason":"A word","code":"ko"}\n```', "ko"],
  ];
  for (const [reply, expected] of valid)
    assert.equal(await detect(reply), expected, reply);

  const invalid = [
    "und",
    "zxx",
    "mul",
    "mul-US",
    "unknown",
    "xx-XX",
    "Language: en",
    "fr, de",
    "`en` or `de`",
    '```json\n{"code":"fr"}',
    "```\nfr\n```\nEnglish",
    '{"code":false}',
    '{"code":"en","alternative":"fr"}',
    '{"reason":"fr","code":"en or fr"}',
    '{"code":"en","reason":["fr"]}',
    '["de"]',
    '[{"code":"fr"}]',
    '{"code":"ja"',
  ];
  for (const reply of invalid) assert.equal(await detect(reply), "zh", reply);
  assert.equal(calls, valid.length + invalid.length);
});

test("local classification, successful model detection and fallback are distinguishable", async () => {
  const config = defaultConfig();
  const phrase = "请帮我看一下这个词是什么意思。";
  let starts = 0;
  const classify = (
    sample: string,
    reply = "en-US",
    credentials = async () => ({}),
  ) =>
    detectLanguageWithSource(
      config,
      sample,
      new AbortController().signal,
      credentials,
      async () => reply,
      () => starts++,
    );
  assert.deepEqual(await classify(phrase), { code: "zh", source: "local" });
  config.languageDetection = {
    mode: "llm",
    providerId: config.defaults.textProfileId,
  };
  assert.deepEqual(await classify("안녕"), { code: "ko", source: "local" });
  assert.equal(starts, 0);
  assert.deepEqual(await classify(phrase), { code: "en-US", source: "model" });
  assert.deepEqual(await classify(phrase, "und"), {
    code: "zh",
    source: "fallback",
  });
  assert.deepEqual(await classify(phrase, "{"), {
    code: "zh",
    source: "fallback",
  });
  assert.deepEqual(
    await classify(phrase, "en", async () => {
      throw Error("unavailable");
    }),
    { code: "zh", source: "fallback" },
  );
  assert.equal(starts, 4);
});

test("cancelling language detection never reports a late result or a fallback", async () => {
  const config = defaultConfig();
  config.languageDetection = {
    mode: "llm",
    providerId: config.defaults.textProfileId,
  };
  const abort = new AbortController();
  let calls = 0;
  const detect = () =>
    detectLanguageWithSource(
      config,
      "请帮忙检查一下这个词。",
      abort.signal,
      async () => ({}),
      async () => {
        calls++;
        abort.abort();
        return "de";
      },
      () => calls++,
    );
  await assert.rejects(detect, { name: "AbortError" });
  await assert.rejects(detect, { name: "AbortError" });
  assert.equal(calls, 2);
});

test("addresses and non-linguistic selections never start a detector request", async () => {
  const config = defaultConfig();
  config.languageDetection = {
    mode: "llm",
    providerId: config.defaults.textProfileId,
  };
  let starts = 0;
  for (const sample of [
    "2026-12-30 18:00:00",
    "☀️ 🌙 🐦 📚 2026",
    "１２３４５６７８９００",
    "https://example.org/readme?topic=日本語",
    "reader+trial@example.org",
    "www.example.org/articles",
    "<https://example.org/번역>",
    "https://example.com/a\nhttps://example.net/b",
  ]) {
    assert.equal(basicLanguage(sample), "und", sample);
    assert.deepEqual(
      await detectLanguageWithSource(
        config,
        sample,
        new AbortController().signal,
        async () => ({}),
        async () => "en",
        () => starts++,
      ),
      { code: "und", source: "local" },
      sample,
    );
  }
  assert.equal(starts, 0);
});

test("language samples preserve prose after an address and complete characters at the limit", async () => {
  const config = defaultConfig();
  config.languageDetection = {
    mode: "llm",
    providerId: config.defaults.textProfileId,
  };
  const samples: string[] = [];
  const run = (input: string) =>
    detectLanguage(
      config,
      input,
      new AbortController().signal,
      async () => ({}),
      async (_, messages) => {
        samples.push((messages[1] as { content: string }).content);
        return "zh";
      },
    );
  const short = "https://example.org。这个词是什么意思？";
  assert.equal(await run(short), "zh");
  assert.equal(samples.length, 0);
  assert.equal(
    basicLanguage("https://example.org；请检查第二个句子的语法。"),
    "zh",
  );
  assert.equal(basicLanguage("https://example.com/어휘、行きましょう。"), "ja");
  await run(
    "请先阅读https://example.org/lesson，然后联系reader+trial@example.org一起复习。",
  );
  assert.equal(samples[0].replace(/\s/gu, ""), "请先阅读，然后联系一起复习。");
  for (const end of ["𠮷", "e\u0301", "👩‍💻"]) {
    await run("a".repeat(499) + end + " tail");
    assert.equal(samples.at(-1), "a".repeat(499));
  }
});

test("short questions can contain unquoted foreign words without changing direction", () => {
  for (const [text, language] of [
    ["What does こんにちは mean?", "en"],
    ["How do I pronounce 한글?", "en"],
    ["Where do you hear 안녕하세요?", "en"],
    ["What is the difference between は and が?", "en"],
    ["Please look up 日本語 in the dictionary.", "en"],
    ["Is は really the right particle?", "en"],
    ["How do I say 谢谢?", "en"],
    ["我想知道ありがとう是什么意思。", "zh"],
    ["韩语 안녕하세요 用中文怎么说？", "zh"],
    ["韓文 안녕하세요 用中文怎麼說？", "zh"],
    ["中文句子里出现 한글 会怎样？", "zh"],
    ["你好和こんにちは的区别是什么？", "zh"],
    ["请问ありがとう怎么读？", "zh"],
    ["如何用日文表达こんにちは？", "zh"],
    ["한국어로 ありがとう는 뭐예요?", "ko"],
    ["한국어 と 한글", "ja"],
    ["안녕하세요 は日本語で何と言いますか。", "ja"],
    ["今日は本当にありがとう。", "ja"],
    ["新幹線 の 時間 を 調べて", "ja"],
    ["韓國語는 재미있어요", "ko"],
    ["日本語 ありがとう", "ja"],
    ["如何（いかが）", "ja"],
    ["ご予定は如何ですか？", "ja"],
    ["The Beatles の歌詞", "ja"],
    [
      "What does it mean? この記事の意味を日本語で詳しく説明してください。",
      "ja",
    ],
  ])
    assert.equal(basicLanguage(text), language, text);
});
