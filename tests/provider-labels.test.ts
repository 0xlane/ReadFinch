import assert from "node:assert/strict";
import test from "node:test";
import { createProvider, defaultConfig } from "../src/shared/config";
import {
  providerDescription,
  providerName,
  withProviderNames,
} from "../src/shared/provider-labels";
import { PROVIDER_PRESETS } from "../src/shared/provider-presets";

test("every catalog preset has an English label and description without changing stored values", () => {
  const config = defaultConfig();
  config.providers = PROVIDER_PRESETS.map((p) => createProvider(p.id, p.id));
  const saved = structuredClone(config);
  const view = withProviderNames(config, "en");
  for (const [index, preset] of PROVIDER_PRESETS.entries()) {
    const provider = config.providers[index];
    assert.equal(providerName(provider, "zh-CN"), preset.name);
    assert.equal(providerDescription(provider, "zh-CN"), preset.description);
    assert.doesNotMatch(
      providerName(provider, "en"),
      /\p{Script=Han}/u,
      preset.id,
    );
    assert.doesNotMatch(
      providerDescription(provider, "en"),
      /\p{Script=Han}/u,
      preset.id,
    );
    assert.equal(view.providers[index].name, providerName(provider, "en"));
    assert.equal(view.providers[index].id, provider.id);
  }
  assert.deepEqual(config, saved);
});

test("translate only generated labels for the matching preset and leave account edits alone", () => {
  const account = createProvider("google-translate", "test");
  assert.equal(providerName(account, "en"), "Google Translate");
  for (const number of [2, 9, 10, 124]) {
    const name = account.name + " " + number;
    assert.equal(
      providerName({ ...account, name }, "en"),
      "Google Translate " + number,
    );
  }
  for (const name of [
    "通用",
    "Microsoft 翻译",
    "Google 翻译 2026 研究",
    "Google 翻译 01",
    "Google 翻译·项目",
    "Google Translate",
  ]) {
    assert.equal(providerName({ ...account, name }, "en"), name);
    assert.equal(providerName({ ...account, name }, "zh-CN"), name);
  }
  for (const description of ["OpenAI 模型", "设置", "这是我的翻译账号", ""]) {
    assert.equal(
      providerDescription({ ...account, description }, "en"),
      description,
    );
  }
});
