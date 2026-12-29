import type { Action } from "./config";
import {
  annotationData,
  annotationItems,
  locateAnnotations,
  writingLabel,
  type Annotation,
} from "./annotations";
import { writingFix } from "./writing-format";
import {
  displayFields,
  parseOutput,
  parseOutputJSON,
  streamingValues,
  type OutputField,
  type OutputView,
} from "./action-output";
import { t } from "./i18n";
import { sentenceDetails, sentenceRole } from "./sentence-labels";

function writingAdvice(marks: unknown[], selection: string) {
  // Follow the passage, as the card does. If a saved or edited passage
  // no longer matches, keep all the model's quotes in the supplied order.
  const supplied: Annotation[] = [];
  for (const item of marks) {
    if (!item || typeof item !== "object") return;
    const mark = item as Record<string, unknown>;
    if (typeof mark.text !== "string" || !mark.text.trim()) return;
    if (
      [
        mark.replacement,
        mark.fix,
        mark.type,
        mark.tier,
        mark.tag,
        mark.note,
      ].some((part) => part != null && typeof part !== "string")
    )
      return;
    supplied.push(annotationData(mark, mark.text));
  }
  const located = locateAnnotations(selection, marks);
  const items =
    located.length === marks.length
      ? located.sort((a, b) => a.start - b.start)
      : supplied;
  return items
    .map((item) => {
      const fix = writingFix(item);
      return [
        item.text + (fix ? " → " + fix : ""),
        writingLabel(item),
        item.note,
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");
}

// Only these built-in fields encode annotations inside a string. Other fields,
// including JSON returned by custom commands, are already user-facing text.
function readableField(
  id: string,
  value: string,
  partial: boolean,
  selection: string,
) {
  const forms = id === "dictionary-context-term";
  const writing = id === "improve-writing-annotations";
  if (!forms && !writing && id !== "sentence-analysis-annotations")
    return value;
  const marks = annotationItems(value, partial);
  if (!marks) return value;
  if (writing) return writingAdvice(marks, selection) ?? value;
  const lines: string[] = [];
  for (const item of marks) {
    if (!item || typeof item !== "object") return value;
    const mark = item as Record<string, unknown>;
    if (typeof mark.text !== "string" || !mark.text.trim()) return value;
    if (forms) {
      lines.push(mark.text);
      continue;
    }
    if (
      [
        mark.role,
        mark.type,
        mark.form,
        mark.sense,
        mark.head,
        mark.obstacle,
        mark.restore,
        mark.note,
      ].some((part) => part != null && typeof part !== "string")
    )
      return value;
    const details = sentenceDetails(mark);
    lines.push(
      [
        sentenceRole(mark) + " · " + mark.text,
        details.form,
        details.head,
        details.obstacle,
        details.restore,
        string(mark.note),
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
  return lines.join(forms ? " · " : "\n\n");
}

export function structuredResult(text: string, partial = false) {
  try {
    const value = parseOutputJSON(text);
    if (value && typeof value === "object" && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {
    if (partial) {
      const fields = streamingValues(text);
      if (Object.keys(fields).length) return { ...fields };
    }
  }
  return null;
}
const string = (v: unknown) => (typeof v === "string" ? v : "");

function revisionField(field: OutputField) {
  return (
    field.id === "improve-writing-improved" &&
    field.source === "model" &&
    field.type === "string"
  );
}

export function revisionText(value: unknown) {
  return typeof value === "string" && value.trim() ? value : "";
}

// Return a revision only for an explicit writing field. Other custom cards
// can still be valid results, but their formatted text must never replace a selection.
export function validateActionResult(
  raw: string,
  action: Pick<Action, "format" | "outputSchema">,
) {
  const fields = action.outputSchema;
  const values = fields && parseOutput(raw, fields);
  if (action.format !== "writing") return;
  let revision: string;
  if (fields && values) {
    const field = fields.find(revisionField);
    if (!field) return;
    revision = revisionText(values[field.name]);
  } else {
    const data = structuredResult(raw);
    // An older, user-edited prompt can return plain text. It remains readable
    // and copyable, but doesn't identify a revision for native replacement.
    if (!data) return;
    revision = revisionText(data.revision || data.improved);
  }
  if (!revision) throw Error(t("模型未返回改后版本，请重新生成。"));
  return revision;
}

export function canReplaceWith(text: string) {
  return text.length <= 100000 && !!text.trim() && !text.includes("\0");
}

export function replacementText(raw: string, action: Action) {
  if (action.format !== "writing") return "";
  try {
    const revision = validateActionResult(raw, action);
    return revision && canReplaceWith(revision) ? revision : "";
  } catch {
    return "";
  }
}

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

// Older commands can return either plain text or a dictionary/writing object.
// Keep their partial fields readable after Stop or a network interruption.
export function resultContent(
  text: string,
  format: Action["format"],
  partial: boolean,
) {
  if (format === "markdown") return { data: null, plain: text };
  const data = structuredResult(text, partial);
  const inObject =
    partial && (data || /^\s*(?:```(?:json)?\s*)?\{/i.test(text));
  return { data, plain: inObject ? "" : text };
}

export function copyableResult(
  text: string,
  format: Action["format"],
  view?: OutputView,
  selection = "",
  partial = false,
) {
  if (view) {
    const fields = displayFields(
      view.outputSchema,
      streamingValues(text),
      selection,
    );
    const revision = fields.find(revisionField);
    if (format === "writing" && revision) return revisionText(revision.value);
    return fields
      .map((field) => {
        if (field.value === null || field.value === "") return "";
        const value =
          field.source === "model"
            ? readableField(field.id, String(field.value), partial, selection)
            : String(field.value);
        return !value || fields.length === 1
          ? value
          : field.name + "\n" + value;
      })
      .filter(Boolean)
      .join("\n\n");
  }
  const { data, plain } = resultContent(text, format, partial);
  if (format === "dictionary" && data)
    return dictionaryText(data, selection) || plain;
  return format === "writing" && data
    ? revisionText(data.revision || data.improved)
    : plain;
}
