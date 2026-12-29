import { t } from "./i18n";
import type { Annotation } from "./annotations";

export function writingFix({ text, replacement, tier }: Annotation) {
  // Models sometimes leave a blank fix for praise. Only corrections use
  // an empty replacement to mean the author should remove the phrase.
  if (
    replacement === undefined ||
    printedText(replacement) === printedText(text) ||
    (tier === "good" && !replacement.trim())
  )
    return;
  return spaceLabel(replacement) ?? (replacement || t("删掉"));
}

// Keep punctuation, casing, emoji joiners, spelling and actual spacing edits
// distinct while comparing equivalent renderings of the same text.
export function printedText(value: string) {
  return value
    .normalize("NFC")
    .replace(/[\u00ad\u200b\u2060\ufeff]/gu, "")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n/g, "\n");
}

export function spaceLabel(value: string) {
  if (!value || value.trim()) return;
  const counts = new Map<string, number>();
  for (const char of value.replace(/\r\n/g, "\n")) {
    const kind =
      char === "\t"
        ? "制表符"
        : /[\r\n\u2028\u2029]/u.test(char)
          ? "换行"
          : char === "\u00a0"
            ? "不换行空格"
            : char === "\u3000"
              ? "全角空格"
              : "空格";
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return Array.from(counts, ([kind, count]) =>
    count === 1 ? t(kind) : t(kind) + " × " + count,
  ).join(" · ");
}
