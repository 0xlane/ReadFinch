import type { Action } from "./config";
import {
  displayFields,
  streamingValues,
  type OutputView,
} from "./action-output";
import { t } from "./i18n";

const roles: Record<string, string> = {
  subject: "主语",
  predicate: "谓语",
  object: "宾语",
  complement: "补语",
  attributive: "定语",
  adverbial: "状语",
  appositive: "同位语",
  connector: "连接词",
};

export function sentenceRole({ role, type }: { role?: string; type?: string }) {
  if (typeof role === "string" && role) return role;
  return t(
    typeof type === "string" && Object.hasOwn(roles, type)
      ? roles[type]
      : "句子成分",
  );
}

// Only these built-in fields encode annotations inside a string. Other fields,
// including JSON returned by custom commands, are already user-facing text.
function readableField(id: string, value: string) {
  const forms = id === "dictionary-context-term";
  if (!forms && id !== "sentence-analysis-annotations") return value;
  let marks: unknown;
  try {
    marks = JSON.parse(value);
  } catch {
    return value;
  }
  if (!Array.isArray(marks)) return value;
  const lines: string[] = [];
  for (const mark of marks) {
    if (typeof mark?.text !== "string" || !mark.text.trim()) return value;
    if (forms) {
      lines.push(mark.text);
      continue;
    }
    if (
      [
        mark.role,
        mark.type,
        mark.head,
        mark.obstacle,
        mark.restore,
        mark.note,
      ].some((part) => part != null && typeof part !== "string")
    )
      return value;
    lines.push(
      [
        sentenceRole(mark) + " · " + mark.text,
        string(mark.head) && t("关联词") + " · " + mark.head,
        string(mark.obstacle),
        string(mark.restore),
        string(mark.note),
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
  return lines.join(forms ? " · " : "\n\n");
}

export function structuredResult(text: string, partial = false) {
  const body = text
    .trimStart()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/, "");
  try {
    const value = JSON.parse(body);
    if (value && typeof value === "object" && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {}
  if (partial && body.startsWith("{")) {
    const fields: Record<string, unknown> = {};
    for (const match of body.matchAll(
      /"(\w+)"\s*:\s*"((?:[^"\\]|\\.)*)(?:"|$)/g,
    )) {
      try {
        fields[match[1]] = JSON.parse(
          '"' + match[2].replace(/\\u[0-9a-f]{0,3}$/i, "") + '"',
        );
      } catch {}
    }
    if (Object.keys(fields).length) return fields;
  }
  return null;
}
const string = (v: unknown) => (typeof v === "string" ? v : "");

// Older dictionary notes have no output schema. Keep the same reading order
// as their card, including the example and collapsed memory tips.
function dictionaryText(data: Record<string, unknown>, selection: string) {
  const body = [
    [data.phonetic, data.partOfSpeech, data.difficulty]
      .map(string)
      .filter(Boolean)
      .join(" · "),
    string(data.definition),
    [data.example, data.translation].map(string).filter(Boolean).join("\n"),
    string(data.memoryTips) && t("记忆技巧") + "\n" + data.memoryTips,
  ].filter(Boolean);
  if (!body.length && !string(data.term)) return "";
  return [string(data.term) || selection, ...body].filter(Boolean).join("\n\n");
}

export function copyableResult(
  text: string,
  format: Action["format"],
  view?: OutputView,
  selection = "",
) {
  if (view) {
    const fields = displayFields(
      view.outputSchema,
      streamingValues(text),
      selection,
    );
    const revision = fields.find(
      (f) => f.id === "improve-writing-improved",
    )?.value;
    if (format === "writing" && typeof revision === "string") return revision;
    return fields
      .map((field) => {
        if (field.value === null || field.value === "") return "";
        const value =
          field.source === "model"
            ? readableField(field.id, String(field.value))
            : String(field.value);
        return !value || fields.length === 1
          ? value
          : field.name + "\n" + value;
      })
      .filter(Boolean)
      .join("\n\n");
  }
  if (format === "markdown") return text;
  const data = structuredResult(text);
  if (format === "dictionary" && data)
    return dictionaryText(data, selection) || text;
  return format === "writing" && (data?.revision || data?.improved)
    ? string(data.revision || data.improved)
    : text;
}
