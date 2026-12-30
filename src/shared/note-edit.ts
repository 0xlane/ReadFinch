import type { Action } from "./config";
import { matchingBuiltinOutput } from "./action-language";
import { parseOutput } from "./action-output";
import { noteFields, type LocalNotebase } from "./notebases";
import type { NoteInput } from "./notes";
import { t } from "./i18n";

// Use the schema that produced this card, even if the interface locale changed.
export function prepareNoteEdit(
  input: NoteInput,
  current: Action,
  book?: LocalNotebase,
) {
  const action = matchingBuiltinOutput(current, input.outputView?.outputSchema);
  if (!action) throw Error(t("指令已变更，请重新运行"));
  const values = action.outputSchema
    ? parseOutput(input.result, action.outputSchema)
    : undefined;
  const binding = action.noteConnection;
  if (binding && !book) throw Error(t("连接的笔记库不可用，请重新选择"));
  const fields = noteFields(action).flatMap((field) => {
    const columnId = binding?.mappings[field.id];
    if (binding && !columnId) return [];
    const column = book?.columns.find((c) => c.id === columnId);
    if (binding && column?.type !== field.type)
      throw Error(t("字段映射已失效，请重新选择笔记库字段"));
    const value =
      field.source === "selection"
        ? input.source
        : values
          ? values[field.name]
          : input.result;
    return [
      { field, label: column?.name ?? field.name, value: String(value ?? "") },
    ];
  });
  if (!fields.length) throw Error(t("至少映射一个要保存的字段"));
  // Multiple selection columns all read the same source, so edit it once.
  const sources = fields.filter(({ field }) => field.source === "selection");
  if (sources.length > 1)
    sources[0].label = sources.map((f) => f.label).join(" / ");
  return {
    input,
    fields: fields.filter(
      (f) => f.field.source !== "selection" || f === sources[0],
    ),
    values,
  };
}
export type NoteEdit = ReturnType<typeof prepareNoteEdit>;

export function applyNoteEdits(
  edit: NoteEdit,
  changes: Map<string, string>,
): NoteInput {
  const note = { ...edit.input };
  const values = edit.values && { ...edit.values };
  for (const { field, value } of edit.fields) {
    const change = changes.get(field.id);
    if (change === undefined || change === value) continue;
    if (field.source === "selection") note.source = change;
    else if (!values) note.result = change;
    else if (field.type === "string") values[field.name] = change;
    else {
      const parsed = change.trim() ? Number(change) : null;
      if (parsed !== null && !Number.isFinite(parsed))
        throw Error(t("字段「{0}」的类型应为 {1}", field.name, field.type));
      values[field.name] = parsed;
    }
  }
  if (values) note.result = JSON.stringify(values);
  if (!note.source.trim() || !note.result.trim())
    throw Error(t("原文和结果不能为空"));
  return note;
}
