import type { TextProfile } from "../shared/config";
import { t } from "../shared/i18n";
import languages from "../shared/target-languages.json";
import {
  request,
  responseJson,
  providerAuth,
  ProviderError,
  interruptionError,
  endpointUrl,
  type Connection,
  type TranslationInput,
} from "./provider-http";

// DeepL uses regional variants for output and base codes for input.
const deepLTargets = new Set([
  "de-CH",
  "de-DE",
  "en-GB",
  "en-US",
  "es-419",
  "es-ES",
  "fr-CA",
  "fr-FR",
  "pt-BR",
  "pt-PT",
]);

function language(value: string, provider: string, target: boolean) {
  if (value === "auto") {
    if (provider === "deepl") return undefined;
    return provider === "microsoft-translate" ? "" : "auto";
  }
  const deepL = provider === "deepl" || provider === "deeplx";
  const code = languages.find((l) => l.name === value)?.code ?? value;
  const fallback = deepL ? code.toUpperCase() : code;
  let locale: Intl.Locale;
  try {
    locale = new Intl.Locale(code.replaceAll("_", "-"));
  } catch {
    return fallback;
  }
  const { language: base, region } = locale;
  if (base === "zh") {
    // An explicit script wins over the region, including zh-Hans-HK.
    const script = locale.maximize().script;
    if (script !== "Hans" && script !== "Hant") return fallback;
    if (provider === "microsoft-translate") return "zh-" + script;
    if (provider === "deepl")
      return target ? "ZH-" + script.toUpperCase() : "ZH";
    if (provider === "deeplx") return script === "Hant" ? "ZH-HANT" : "ZH";
    if (!target && locale.baseName === "zh") return "zh";
    return script === "Hant" ? "zh-TW" : "zh-CN";
  }
  // Preserve provider-specific codes outside the built-in languages.
  if (!base || (base !== "pt" && !languages.some((l) => l.code === base)))
    return fallback;
  const dialect = region ? base + "-" + region : base;
  if (deepL)
    return (target && deepLTargets.has(dialect) ? dialect : base).toUpperCase();
  if (dialect === "fr-CA" || dialect === "pt-PT") return dialect;
  if (provider === "google-translate" && target) return dialect;
  return base;
}
const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const decodeHtml = (text: string) =>
  text.replace(
    /&#(x[0-9a-f]+|\d+);|&(amp|lt|gt|quot|apos);/gi,
    (full, code, named) => {
      if (code) {
        const n =
          code[0].toLowerCase() === "x"
            ? parseInt(code.slice(1), 16)
            : Number(code);
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : full;
      }
      return (
        (
          { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<
            string,
            string
          >
        )[named.toLowerCase()] ?? full
      );
    },
  );
// The desktop Google endpoint uses a GET query. Keep layout characters out of
// the translation and leave space in the URL for percent encoding and parameters.
async function googleText(
  text: string,
  translate: (query: string) => Promise<string>,
) {
  const parts: string[] = [];
  let batch: number[] = [];
  let bytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    const result = await translate(batch.map((i) => parts[i]).join("\n"));
    const lines = result.trim().split(/\r\n?|\n/);
    if (batch.length === 1) parts[batch[0]] = result.trim();
    else if (
      lines.length === batch.length &&
      lines.every((line) => line.trim())
    )
      batch.forEach((i, n) => {
        parts[i] = lines[n].trim();
      });
    else {
      // Some gateways collapse newlines. Never attach a translation to the
      // wrong bullet or silently lose an entire paragraph.
      for (const i of batch) parts[i] = (await translate(parts[i])).trim();
    }
    batch = [];
    bytes = 0;
  };
  const limit = 1800;
  for (const line of text.split(/(\r\n?|\n)/)) {
    if (!line.trim() || /^\s*[-_*~=]{3,}\s*$/.test(line)) {
      parts.push(line);
      continue;
    }
    const prefix = line.match(/^[ \t]*(?:[-–—*•▪◦‣⁃][ \t]+)?/u)![0];
    parts.push(prefix);
    let piece = "",
      size = 0;
    const add = async () => {
      const content = piece.trim();
      if (!content) {
        parts.push(piece);
        return;
      }
      if (bytes + size + 1 > limit || batch.length >= 24) await flush();
      const index = piece.indexOf(content);
      parts.push(
        piece.slice(0, index),
        content,
        piece.slice(index + content.length),
      );
      batch.push(parts.length - 2);
      bytes += size + 1;
    };
    for (const char of line.slice(prefix.length)) {
      const width = Buffer.byteLength(char);
      // Prefer a nearby word/sentence boundary to splitting a long line mid-word.
      if (
        size + width > limit ||
        (size >= 1500 && /[\s。！？.!?]$/u.test(piece))
      ) {
        await add();
        piece = "";
        size = 0;
      }
      piece += char;
      size += width;
    }
    await add();
  }
  await flush();
  return parts.join("");
}

export async function translateText(
  profile: Connection<TextProfile>,
  input: TranslationInput,
  key: string | undefined,
  signal: AbortSignal,
  onText: (text: string) => void,
) {
  const deadline = AbortSignal.any([
    signal,
    AbortSignal.timeout(profile.timeoutMs),
  ]);
  if (profile.preset === "deeplx") key = key?.trim();
  const headers = providerAuth(profile, key);
  const source = language(input.sourceLanguage, profile.preset, false),
    target = language(input.targetLanguage, profile.preset, true);
  let url = profile.endpoint,
    init: RequestInit,
    parse: (value: any) => unknown;
  switch (profile.preset) {
    case "deepl": {
      if (new URL(url).hostname === "api.deepl.com" && key?.endsWith(":fx"))
        url = url.replace("api.deepl.com", "api-free.deepl.com");
      if (!/\/v2\/translate\/?$/.test(url))
        url = endpointUrl(url, "v2/translate");
      init = {
        method: "POST",
        headers,
        body: JSON.stringify({
          text: [input.text],
          source_lang: source,
          target_lang: target,
        }),
      };
      parse = (data) => data.translations?.[0]?.text;
      break;
    }
    case "deeplx":
      if (url.includes("{{apiKey}}") && !key)
        throw new ProviderError(
          "credential",
          t("此服务尚未配置 API Key，请在设置中添加"),
        );
      url = url.replaceAll("{{apiKey}}", () => encodeURIComponent(key ?? ""));
      init = {
        method: "POST",
        headers,
        body: JSON.stringify({
          text: input.text,
          source_lang: source,
          target_lang: target,
        }),
      };
      parse = (data) => data.data;
      break;
    case "google-translate": {
      const query = new URL(url);
      for (const [name, value] of Object.entries({
        client: "gtx",
        sl: source || "auto",
        tl: target || "en",
        dt: "t",
      }))
        query.searchParams.set(name, value);
      url = query.href;
      init = { method: "GET", headers };
      parse = (data) =>
        Array.isArray(data?.[0])
          ? data[0]
              .map((part: any) =>
                typeof part?.[0] === "string" ? part[0] : "",
              )
              .join("")
          : undefined;
      break;
    }
    case "microsoft-translate": {
      const query = new URL(url);
      query.searchParams.set("from", source || "");
      query.searchParams.set("to", target || "en");
      query.searchParams.set("isEnterpriseClient", "false");
      url = query.href;
      init = {
        method: "POST",
        headers,
        body: JSON.stringify([escapeHtml(input.text)]),
      };
      parse = (data) =>
        typeof data?.[0]?.translations?.[0]?.text === "string"
          ? decodeHtml(data[0].translations[0].text)
          : undefined;
      break;
    }
    default:
      throw new ProviderError("capability", t("纯翻译提供商只能用于翻译"));
  }
  try {
    async function fetchText(address: string) {
      deadline.throwIfAborted();
      const data = await responseJson(
        await request(address, init, deadline, profile.timeoutMs, profile),
      );
      const value = parse(data);
      if (typeof value !== "string" || !value.trim())
        throw new ProviderError("protocol", t("服务未返回有效的翻译结果"));
      return value;
    }
    const text =
      profile.preset === "google-translate"
        ? await googleText(input.text, (part) => {
            const query = new URL(url);
            query.searchParams.set("q", part);
            return fetchText(query.href);
          })
        : await fetchText(url);
    if (!text.trim())
      throw new ProviderError("protocol", t("服务未返回有效的翻译结果"));
    deadline.throwIfAborted();
    onText(text);
    return text;
  } catch (error) {
    if (signal.aborted) throw new ProviderError("cancelled", t("请求已取消"));
    if (deadline.aborted) throw interruptionError("timeout");
    throw error;
  }
}
