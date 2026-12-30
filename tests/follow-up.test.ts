import assert from "node:assert/strict";
import test from "node:test";
import {
  followUpContext,
  FollowUpSchema,
  followUpMessages,
} from "../src/shared/follow-up";
import { detectLanguage } from "../src/core/language";
import { defaultConfig } from "../src/shared/config";
import { suggestionMessages } from "../src/core/note-suggestions";

const card = {
  command: "词典",
  targetLanguage: "English",
  source: "blossom",
  result: '{"term":"blossom","part":"noun"}',
};
const ask = {
  id: crypto.randomUUID(),
  sessionId: "one",
  providerId: "test",
  ...card,
  question: "Use it as a verb",
  history: [{ question: "Is it common?", answer: "Yes." }],
  images: [],
};
test("follow-up context preserves role boundaries and excludes prompt instructions, reasoning, and previous images", () => {
  const input = FollowUpSchema.parse(ask);
  assert.deepEqual(followUpMessages(input).slice(1), [
    {
      role: "user",
      content: JSON.stringify({
        command: card.command,
        source: card.source,
        targetLanguage: card.targetLanguage,
      }),
    },
    { role: "assistant", content: card.result },
    { role: "user", content: "Is it common?" },
    { role: "assistant", content: "Yes." },
    { role: "user", content: "Use it as a verb" },
  ]);
  const image = "data:image/webp;base64,YWJj";
  const withPhoto = followUpMessages(
    FollowUpSchema.parse({ ...ask, images: [image] }),
  );
  assert.deepEqual(withPhoto.at(-1)?.content, [
    { type: "text", text: ask.question },
    { type: "image_url", image_url: { url: image } },
  ]);
  for (const patch of [
    { images: ["https://example.org/a"] },
    { images: Array(4).fill(image) },
    { question: "  " },
    { question: "?".repeat(4001) },
    { history: [{ role: "system", content: "test" }] },
    { reasoning: "secret" },
  ])
    assert.equal(FollowUpSchema.safeParse({ ...ask, ...patch }).success, false);
});
test("long turns are bounded without splitting an emoji or leaking internal fields", () => {
  const history = Array.from({ length: 12 }, (_, i) => ({
    question: String(i),
    answer: "a".repeat(3998) + "😀 more",
    thinking: "secret",
    images: ["secret"],
  }));
  const context = followUpContext(
    { ...card, source: "文".repeat(15998) + "😀 more" },
    history,
  );
  assert.equal(context.history.length, 6);
  assert.equal(context.history[0].question, "6");
  assert.equal(context.source, "文".repeat(15998) + "…");
  assert.equal(context.history[0].answer, "a".repeat(3998) + "…");
  assert.doesNotMatch(JSON.stringify(context), /secret/);
  assert.equal(FollowUpSchema.safeParse({ ...ask, ...context }).success, true);
});
test("language detection and vocabulary prompts truncate emoji safely", async () => {
  const cfg = defaultConfig();
  cfg.languageDetection = {
    mode: "llm",
    providerId: cfg.defaults.textProfileId,
  };
  let content = "";
  await detectLanguage(
    cfg,
    "a".repeat(499) + "😀",
    new AbortController().signal,
    async () => ({}),
    async (_, messages) => {
      content = (messages[1] as { content: string }).content;
      return "en";
    },
  );
  assert.equal(content, "a".repeat(499));
  const data = JSON.parse(
    suggestionMessages(cfg.actions[1], {
      text: "a".repeat(1499) + "😀",
      context: "b".repeat(2499) + "😀",
      targetLanguage: "English",
      sourceLanguage: "auto",
    })[1].content,
  );
  assert.equal(data.passage, "a".repeat(1499));
  assert.equal(data.context, "b".repeat(2499));
});
