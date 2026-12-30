import { z } from "zod";
import {
  MAX_LAYOUT_LENGTH,
  OutputViewSchema,
  parseOutput,
  snapshotOutput,
  renameLayoutFields,
  fieldNameError,
} from "./action-output";
import type { Action } from "./config";
import { legacyBookName, resolveNoteColumns } from "./notebases";
import { graphemePrefix, graphemeSuffix } from "./names";
import type { Config } from "./config";
import { t } from "./i18n";
import type { Interaction } from "./api";

export function noteSourceApp(session: Interaction | null) {
  if (session?.restored) return session.restored.sourceApp;
  if (session?.comparison) return session.comparison.sourceApp;
  if (session?.selection) return session.selection.app;
  if (session?.source === "image") return t("导入的图片");
  if (session?.source === "capture") return t("屏幕截图");
  if (session?.source === "clipboard") return t("剪贴板");
  return "";
}

export const notebookKey = legacyBookName;
export function notebookName(action: Action) {
  return action.notebook?.trim() || t(notebookKey(action));
}
const MAX_NOTE_RESULT_LENGTH = 1_000_000;
const MAX_NOTE_TITLE_LENGTH = 250;

function noteTitle(value: string | number | null | undefined) {
  return value == null
    ? undefined
    : graphemePrefix(String(value), MAX_NOTE_TITLE_LENGTH);
}
export const NoteInputSchema = z
  .object({
    notebook: z.string().trim().min(1).max(80),
    notebaseId: z.string().min(1).max(640).optional(),
    cells: z
      .record(
        z.string().max(100),
        z.union([z.string().max(MAX_NOTE_RESULT_LENGTH), z.number(), z.null()]),
      )
      .optional(),
    actionId: z.string().min(1).max(100),
    actionName: z.string().min(1).max(100),
    format: z.enum(["markdown", "dictionary", "writing"]),
    outputView: OutputViewSchema.optional(),
    title: z.string().max(MAX_NOTE_TITLE_LENGTH).optional(),
    source: z.string().min(1).max(100000),
    excerpt: z.string().max(100000).optional(),
    result: z.string().min(1).max(MAX_NOTE_RESULT_LENGTH),
    sourceApp: z.string().max(250),
    model: z.string().max(200),
    targetLanguage: z.string().max(80),
  })
  .strict();
export type NoteInput = z.infer<typeof NoteInputSchema>;
// The list only carries a short prefix. In the confirmation, keep real titles
// intact and show both ends if the title itself was clipped from the source.
export function noteDeletePreview({
  title,
  source,
}: Pick<NoteInput, "title" | "source">) {
  const name = title?.trim();
  if (name && name !== noteTitle(source)?.trim()) return name;
  const text = source.trim();
  if (text.length <= MAX_NOTE_TITLE_LENGTH) return text;
  return (
    graphemePrefix(text, 160).trimEnd() +
    " … " +
    graphemeSuffix(text, 80).trimStart()
  );
}
export function noteOutput(
  action: Action,
  source: string,
  raw: string,
): Pick<NoteInput, "result" | "outputView" | "title"> {
  const view = snapshotOutput(action);
  if (!view) return { result: raw };
  const values = parseOutput(raw, view.outputSchema);
  const titleField = view.outputSchema.find(
    (f) => f.id === action.noteTitleField,
  );
  const title =
    titleField &&
    (titleField.source === "selection" ? source : values[titleField.name]);
  const names = view.outputSchema.map(
    (f) => action.noteLabels?.[f.id] || f.name,
  );
  if (
    new Set(names).size !== names.length ||
    names.some((n) => fieldNameError(n))
  )
    throw Error(t("笔记字段名必须有效且唯一"));
  const fields = view.outputSchema.map((f, i) => ({ ...f, name: names[i] }));
  const changes = new Map(
    view.outputSchema
      .map((f, i) => [f.name, names[i]] as const)
      .filter(([from, to]) => from !== to),
  );
  const layout =
    view.layout && changes.size
      ? renameLayoutFields(view.layout, changes)
      : view.layout;
  const result = JSON.stringify(
    Object.fromEntries(
      view.outputSchema.flatMap((f, i) =>
        f.source === "model" ? [[names[i], values[f.name]]] : [],
      ),
    ),
  );
  // A column label may shadow a variable or exceed the storage limit. Keep
  // the original schema and JSON together. The mapped cells are independent.
  const keepOriginal =
    layout === null ||
    (layout?.length ?? 0) > MAX_LAYOUT_LENGTH ||
    result.length > MAX_NOTE_RESULT_LENGTH;
  return {
    title: noteTitle(title),
    outputView: keepOriginal ? view : { outputSchema: fields, layout },
    result: keepOriginal ? raw : result,
  };
}
export function mapNoteToBook(
  config: Config,
  action: Action,
  input: NoteInput,
): NoteInput {
  const resolved = resolveNoteColumns(config, action);
  if (!resolved.ok) throw Error(resolved.error);
  const { book, fields, columns } = resolved;
  const values = action.outputSchema
    ? parseOutput(input.result, fields)
    : undefined;
  const mapped = columns.map(({ field, column }) => ({
    field,
    column,
    value:
      field.source === "selection"
        ? input.source
        : values
          ? values[field.name]
          : input.result,
  }));
  const cells = Object.fromEntries(mapped.map((m) => [m.column.id, m.value]));
  const primary =
    mapped.find((m) => m.field.id === action.noteTitleField) ??
    mapped.find((m) => m.column.id === book.columns[0].id);
  const title = noteTitle(primary?.value);
  const labels = Object.fromEntries(
    mapped.map((m) => [m.field.id, m.column.name]),
  );
  const view =
    action.outputSchema && mapped.length === fields.length
      ? noteOutput(
          { ...action, noteLabels: labels },
          input.source,
          input.result,
        )
      : !action.outputSchema && mapped.length === fields.length
        ? { result: input.result, outputView: undefined }
        : {
            outputView: {
              outputSchema: mapped.map(({ field, column }) => ({
                ...field,
                name: column.name,
                source: "model" as const,
              })),
            },
            result: JSON.stringify(
              Object.fromEntries(mapped.map((m) => [m.column.name, m.value])),
            ),
          };
  return {
    ...input,
    ...view,
    title,
    notebook: book.name,
    notebaseId: book.id,
    cells,
  };
}
export const MAX_SUGGESTIONS = 2;
export const normalizeTerm = (term: string) =>
  term.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();

export type SuggestionCardData = {
  id: string;
  notebook: string;
  needsConnection?: boolean;
  items: { term: string; summary: string; existingId?: string }[];
};
export type LocalNote = NoteInput & {
  id: string;
  created: number;
  invalidOutput?: true;
};
export type NoteSummary = Pick<
  LocalNote,
  "id" | "created" | "source" | "actionName" | "notebook"
> & { notebaseId: string | null };
export type NoteQuery = {
  search: string;
  notebook: string;
  offset: number;
  notebaseId?: string;
  focusId?: string;
};
export type NotePage = {
  notes: NoteSummary[];
  total: number;
  notebooks: string[];
  destinations: { id: string; name: string }[];
  offset: number;
};
export const NOTE_PAGE_SIZE = 30;
