import { z } from "zod";
import type { Action, Config } from "./config";
import {
  fieldNameError,
  OutputFieldSchema,
  type OutputField,
} from "./action-output";
import { actionLabel, getLocale, t, translate } from "./i18n";
import { uniqueName } from "./names";

const bookId = z
  .string()
  .min(1)
  .max(640)
  .regex(/^[\w-]+$/);
const column = OutputFieldSchema.pick({ id: true, name: true, type: true });
export const LocalNotebaseSchema = z.strictObject({
  id: bookId,
  name: z.string().trim().min(1).max(80),
  columns: z
    .array(column)
    .min(1)
    .max(6400)
    .refine(
      (cs) =>
        new Set(cs.map((c) => c.id)).size === cs.length &&
        new Set(cs.map((c) => c.name)).size === cs.length,
    ),
});
export const NoteConnectionSchema = z.strictObject({
  // A future remote account has its own provider namespace and catalog.
  providerId: z.string().min(1).max(100),
  notebaseId: bookId,
  mappings: z.record(
    OutputFieldSchema.shape.id,
    OutputFieldSchema.shape.id.nullable(),
  ),
});
export type LocalNotebase = z.infer<typeof LocalNotebaseSchema>;
export type NoteConnection = z.infer<typeof NoteConnectionSchema>;
export const LOCAL_NOTES = "local";

export function noteFields(action: Action): OutputField[] {
  return (
    action.outputSchema ?? [
      {
        id: "selection",
        name: t("原文"),
        type: "string",
        source: "selection",
        description: "",
      },
      {
        id: "result",
        name: t(action.id === "translate" ? "译文" : "结果"),
        type: "string",
        source: "model",
        description: "",
      },
    ]
  );
}
export const normalizeColumn = (s: string) =>
  s.normalize("NFKC").trim().toLowerCase();

type Destination = Pick<LocalNotebase, "id" | "name">;

// Merging two catalogs can yield different IDs with the same display name.
// Number the configured books first so save prompts and filters always agree.
// The labels never become part of the saved note or its connection.
export function notebaseLabels(
  books: readonly Destination[],
  saved: readonly Destination[] = [],
  locale = getLocale(),
) {
  const labels = new Map<string, string>();
  const used = new Set(
    ["全部笔记本", "未连接"].map((key) =>
      normalizeColumn(translate(key, locale)),
    ),
  );
  function append(items: readonly Destination[]) {
    const counts = new Map<string, number>();
    const numbers = new Map<string, number>();
    for (const { name } of items) {
      const key = normalizeColumn(name);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const { id, name } of items) {
      const key = normalizeColumn(name);
      let label = name;
      if (counts.get(key) !== 1 || used.has(key)) {
        let n = numbers.get(key) ?? 0;
        do {
          label = translate("{0}（{1}）", locale, name, ++n);
        } while (
          counts.has(normalizeColumn(label)) ||
          used.has(normalizeColumn(label))
        );
        numbers.set(key, n);
      }
      labels.set(id, label);
      used.add(normalizeColumn(label));
    }
  }
  append(books);
  append(
    saved
      .filter((b) => !labels.has(b.id))
      .map(({ id, name }) => ({
        id,
        name: translate("历史笔记 · {0}", locale, name),
      })),
  );
  return labels;
}

export function notebaseLabel(config: Config, book?: Destination) {
  return (
    book && (notebaseLabels(config.localNotebases).get(book.id) ?? book.name)
  );
}

export function connectNotebase(
  action: Action,
  book: LocalNotebase,
): NoteConnection {
  const used = new Set<string>();
  const mappings: NoteConnection["mappings"] = {};
  for (const field of noteFields(action)) {
    const match = book.columns.find(
      (c) =>
        !used.has(c.id) &&
        c.type === field.type &&
        normalizeColumn(c.name) === normalizeColumn(field.name),
    );
    if (match) {
      mappings[field.id] = match.id;
      used.add(match.id);
    }
  }
  return { providerId: LOCAL_NOTES, notebaseId: book.id, mappings };
}
export class ColumnNameError extends Error {
  readonly fieldId: string;
  constructor(fieldId: string, message: string) {
    super(message);
    this.fieldId = fieldId;
  }
}
export function createNotebase(
  config: Config,
  action: Action,
  requestedName?: string,
  columnNames: Record<string, string> = {},
  titleFieldId?: string,
) {
  const names = new Set(
    config.localNotebases.map((b) => normalizeColumn(b.name)),
  );
  const name = uniqueName(
    (requestedName ?? actionLabel(action)).trim(),
    (candidate) => {
      if (!names.has(normalizeColumn(candidate))) return false;
      if (requestedName !== undefined) throw Error(t("已有同名笔记库"));
      return true;
    },
  );
  if (!name) throw Error(t("请输入笔记库名称"));
  const fields = noteFields(action);
  const columns = fields.map((f) => ({
    id: crypto.randomUUID(),
    name: (columnNames[f.id] ?? f.name).trim(),
    type: f.type,
  }));
  const seen = new Set<string>();
  for (const [index, item] of columns.entries()) {
    if (seen.has(item.name))
      throw new ColumnNameError(fields[index].id, t("已有同名字段"));
    if (!column.safeParse(item).success)
      throw new ColumnNameError(
        fields[index].id,
        fieldNameError(item.name) || t("笔记字段名必须有效且唯一"),
      );
    seen.add(item.name);
  }
  const primaryIndex = fields.findIndex((f) => f.id === titleFieldId);
  const book = { id: crypto.randomUUID(), name, columns: [...columns] };
  if (primaryIndex > 0)
    book.columns.unshift(...book.columns.splice(primaryIndex, 1));
  const connection: NoteConnection = {
    providerId: LOCAL_NOTES,
    notebaseId: book.id,
    mappings: Object.fromEntries(fields.map((f, i) => [f.id, columns[i].id])),
  };
  return {
    ...config,
    localNotebases: [...config.localNotebases, book],
    actions: config.actions.map((a) =>
      a.id === action.id
        ? { ...a, noteConnection: connection, noteTitleField: undefined }
        : a,
    ),
  };
}
export function connectedBook(config: Config, action: Action) {
  const binding = action.noteConnection;
  return binding?.providerId === LOCAL_NOTES
    ? config.localNotebases.find((b) => b.id === binding.notebaseId)
    : undefined;
}
// Settings should flag exactly the same connections that would fail on save.
export function resolveNoteColumns(config: Config, action: Action) {
  const fail = (error: string) => ({ ok: false as const, error });
  const binding = action.noteConnection;
  if (!binding || binding.providerId !== LOCAL_NOTES)
    return fail(t("请先连接可用的本地笔记库"));
  const book = connectedBook(config, action);
  if (!book) return fail(t("连接的笔记库不可用，请重新选择"));
  const fields = noteFields(action);
  if (
    Object.entries(binding.mappings).some(
      ([id, col]) => col && !fields.some((f) => f.id === id),
    )
  )
    return fail(t("字段映射已失效，请重新选择笔记库字段"));
  const columns: {
    field: OutputField;
    column: LocalNotebase["columns"][number];
  }[] = [];
  const used = new Set<string>();
  for (const field of fields) {
    const id = binding.mappings[field.id];
    if (!id) continue;
    const column = book.columns.find((c) => c.id === id);
    if (!column || column.type !== field.type)
      return fail(t("字段映射已失效，请重新选择笔记库字段"));
    if (used.has(id)) return fail(t("同一笔记库字段只能映射一次"));
    used.add(id);
    columns.push({ field, column });
  }
  if (!columns.length) return fail(t("至少映射一个要保存的字段"));
  return { ok: true as const, book, fields, columns };
}
export function legacyBookName(action: Action) {
  return (
    action.notebook?.trim() ||
    (action.id === "dictionary"
      ? "生词本"
      : action.format === "writing"
        ? "写作摘录"
        : action.id === "translate"
          ? "翻译摘录"
          : "阅读摘录")
  );
}
export function legacyBookId(name: string) {
  return (
    "v9-" +
    Array.from(new TextEncoder().encode(name), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("")
  );
}
export function migrateNoteConnections(actions: Action[]) {
  const books = new Map<string, LocalNotebase>();
  const migrated = actions.map((action) => {
    const name = legacyBookName(action);
    const book =
      books.get(name) ??
      ({ id: legacyBookId(name), name, columns: [] } as LocalNotebase);
    books.set(name, book);
    const binding: NoteConnection = {
      providerId: LOCAL_NOTES,
      notebaseId: book.id,
      mappings: {},
    };
    for (const f of noteFields(action)) {
      const label = action.noteLabels?.[f.id] || f.name;
      let c = book.columns.find((c) => c.name === label && c.type === f.type);
      if (!c) {
        let unique = label;
        for (let i = 2; book.columns.some((c) => c.name === unique); i++)
          unique = label.slice(0, 74) + " " + i;
        c = {
          id: "column-" + (book.columns.length + 1),
          name: unique,
          type: f.type,
        };
        book.columns.push(c);
      }
      binding.mappings[f.id] = c.id;
    }
    return { ...action, noteConnection: binding };
  });
  return { localNotebases: [...books.values()], actions: migrated };
}
