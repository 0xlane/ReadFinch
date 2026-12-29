import { Liquid } from "liquidjs";
import { z } from "zod";
import { t } from "./i18n";

const fieldId = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[\w-]+$/);
export function fieldNameError(name: string) {
  if (!name.trim()) return t("请输入字段名");
  if (
    ["ctx", "forloop", "__proto__", "constructor", "prototype"].includes(
      name.trim(),
    )
  )
    return t("此名称已被版式保留");
  return "";
}
export const OutputFieldSchema = z.strictObject({
  id: fieldId,
  name: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .refine((name) => !fieldNameError(name)),
  type: z.enum(["string", "number"]),
  source: z.enum(["model", "selection"]),
  description: z.string().max(2000),
});
export type OutputField = z.infer<typeof OutputFieldSchema>;
export const OutputSchema = z
  .array(OutputFieldSchema)
  .min(1)
  .max(64)
  .superRefine((fields, ctx) => {
    if (
      new Set(fields.map((f) => f.id)).size !== fields.length ||
      new Set(fields.map((f) => f.name)).size !== fields.length
    )
      ctx.addIssue({ code: "custom", message: t("字段名和 ID 必须唯一") });
    if (!fields.some((f) => f.source === "model"))
      ctx.addIssue({
        code: "custom",
        message: t("至少保留一个由 AI 生成的字段"),
      });
    if (fields.some((f) => f.source === "selection" && f.type !== "string"))
      ctx.addIssue({ code: "custom", message: t("原文字段必须是字符串") });
  });
export const MAX_LAYOUT_LENGTH = 32_768;
export const LayoutSchema = z.string().max(MAX_LAYOUT_LENGTH);
export const SampleSchema = z.strictObject({
  selection: z.string().max(6000),
  targetLanguage: z.string().max(80),
  explanationLanguage: z.string().max(80).optional(),
  values: z.record(
    fieldId,
    z.union([z.string().max(6000), z.number(), z.null()]),
  ),
});
export type OutputSample = z.infer<typeof SampleSchema>;
export const OutputViewSchema = z.strictObject({
  outputSchema: OutputSchema,
  layout: LayoutSchema.optional(),
});
export type OutputView = z.infer<typeof OutputViewSchema>;
export type FieldValues = Record<string, string | number | null>;

export function jsonContract(
  fields: OutputField[],
  expand: (s: string) => string = (s) => s,
) {
  const model = fields.filter((f) => f.source === "model");
  return {
    type: "object",
    additionalProperties: false,
    required: model.map((f) => f.name),
    properties: Object.fromEntries(
      model.map((f) => [
        f.name,
        { type: [f.type, "null"], description: expand(f.description) },
      ]),
    ),
  };
}
export function validateOutput(
  value: unknown,
  fields: OutputField[],
): FieldValues {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error(t("模型须返回一个 JSON 对象"));
  const data = value as Record<string, unknown>;
  const model = fields.filter((f) => f.source === "model");
  for (const f of model) {
    if (!Object.hasOwn(data, f.name))
      throw Error(t("模型结果缺少字段「{0}」", f.name));
    const v = data[f.name];
    if (
      v !== null &&
      (typeof v !== f.type || (typeof v === "number" && !Number.isFinite(v)))
    )
      throw Error(t("字段「{0}」的类型应为 {1}", f.name, f.type));
  }
  if (Object.keys(data).length !== model.length)
    throw Error(t("模型返回了 Schema 以外的字段"));
  return data as FieldValues;
}
function jsonStart(text: string) {
  return text.trimStart().replace(/^```(?:json)?\s*/i, "");
}

export function parseOutputJSON(text: string): unknown {
  const body = jsonStart(text).trimEnd();
  return JSON.parse(body.endsWith("```") ? body.slice(0, -3) : body);
}
export function parseOutput(text: string, fields: OutputField[]) {
  let value: unknown;
  try {
    value = parseOutputJSON(text);
  } catch {
    throw Error(t("模型未返回完整的 JSON 对象，请重试或检查提示词"));
  }
  return validateOutput(value, fields);
}
// Only consume consecutive top-level key/value pairs. A half-written escape must
// never make the visible prefix disappear or create a spurious nested field.
export function streamingValues(text: string): FieldValues {
  // A trailing fence can be part of an unfinished string. The scanner
  // already stops at the closing brace of the top-level object.
  const body = jsonStart(text);
  if (!body.startsWith("{")) return {};
  const output: FieldValues = Object.create(null);
  const pair =
    /\s*"((?:[^"\\]|\\.)*)"\s*:\s*(?:"((?:[^"\\]|\\.)*)("|\\?$)|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?)|(?:null))/iy;
  pair.lastIndex = 1;
  let match: RegExpExecArray | null;
  while ((match = pair.exec(body))) {
    try {
      const name = JSON.parse('"' + match[1] + '"');
      let part = match[2];
      if (part === undefined) {
        output[name] = match[4] ? Number(match[4]) : null;
      } else {
        const partial = match[3] !== '"';
        if (partial)
          part = part.replace(/(?<!\\)(?:\\\\)*\\u[\da-f]{0,3}$/i, (m) =>
            m.slice(0, m.lastIndexOf("\\u")),
          );
        const value: string = JSON.parse('"' + part + '"');
        // A literal or escaped surrogate pair can span two stream events.
        output[name] = partial ? value.replace(/[\uD800-\uDBFF]$/, "") : value;
      }
    } catch {
      break;
    }
    const comma = /^\s*,/.exec(body.slice(pair.lastIndex));
    if (!comma) break;
    pair.lastIndex += comma[0].length;
  }
  return output;
}
export function displayFields(
  fields: OutputField[],
  values: FieldValues,
  selection: string,
) {
  return fields.map((f) => ({
    ...f,
    value:
      f.source === "selection"
        ? selection
        : Object.hasOwn(values, f.name)
          ? values[f.name]
          : null,
  }));
}
export function snapshotOutput(action: {
  outputSchema?: OutputField[];
  layout?: string;
}): OutputView | undefined {
  return action.outputSchema
    ? { outputSchema: action.outputSchema, layout: action.layout }
    : undefined;
}
export function fieldExpression(name: string) {
  return "[" + JSON.stringify(name) + "]";
}
export const fieldRow = `{% if f.value != nil and f.value != "" %}
<section><small>{{ f.name }}</small><p>{{ f.value }}</p></section>
{% endif %}`;
export const defaultLayout = `{% for f in ctx.fields %}${fieldRow}{% endfor %}`;
type FieldReference = { name: string; start: number; end: number };
const analyzer = new Liquid({ templates: {}, parseLimit: MAX_LAYOUT_LENGTH });

// A name can refer to a field, an assignment or a loop variable in the same
// layout. Only rewrite global reads, at the positions identified by Liquid.
export function layoutFieldReferences(layout: string) {
  const refs: FieldReference[] = [];
  const lines = [0];
  for (let i = 0; i < layout.length; i++)
    if (layout[i] === "\n") lines.push(i + 1);
  const bracket = /\[\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')\s*\]/y;
  try {
    const { globals } = analyzer.parseAndAnalyzeSync(layout, undefined, {
      partials: false,
    });
    for (const group of Object.values(globals)) {
      for (const { segments, location } of group) {
        const name = segments[0];
        if (typeof name !== "string" || !name) continue;
        const start = lines[location.row - 1] + location.col - 1;
        bracket.lastIndex = start;
        const token =
          bracket.exec(layout)?.[0] ??
          (layout.startsWith(name, start) ? name : "");
        if (token) refs.push({ name, start, end: start + token.length });
      }
    }
  } catch {
    // Don't guess which parts of a syntactically incomplete layout to change.
    return [];
  }
  return refs.sort((a, b) => a.start - b.start);
}

export function renameLayoutFields(
  layout: string,
  names: ReadonlyMap<string, string>,
  refs = layoutFieldReferences(layout),
) {
  let result = "",
    offset = 0;
  for (const { name, start, end } of refs) {
    const next = names.get(name);
    if (!next || next === name || start < offset) continue;
    result += layout.slice(offset, start) + fieldExpression(next);
    offset = end;
  }
  if (!offset) return layout;
  result += layout.slice(offset);
  // A global inside a loop can become a local read after the rename. The
  // number of global reads must stay constant, even for simultaneous swaps.
  // Skip re-parsing while typing names that cannot occur in this layout.
  if (
    result.length <= MAX_LAYOUT_LENGTH &&
    layout.includes("{%") &&
    Array.from(names.values()).some((name) => layout.includes(name)) &&
    layoutFieldReferences(result).length !== refs.length
  )
    return null;
  return result;
}

export function renameLayoutField(
  layout: string,
  oldName: string,
  newName: string,
  refs?: FieldReference[],
) {
  return renameLayoutFields(layout, new Map([[oldName, newName]]), refs);
}
