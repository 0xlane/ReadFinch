import type { OutputField } from "../shared/action-output";
import type { Action } from "../shared/config";
import { t } from "../shared/i18n";
import { noteFields, type LocalNotebase } from "../shared/notebases";

export function NoteColumnSelect({
  action,
  book,
  field,
  value,
  onChange,
  required = false,
}: {
  action: Action;
  book: LocalNotebase;
  field: OutputField;
  value: string | null | undefined;
  onChange: (value: string | null | undefined) => void;
  required?: boolean;
}) {
  const used = new Set(
    noteFields(action)
      .filter((f) => f.id !== field.id)
      .map((f) => action.noteConnection?.mappings[f.id]),
  );
  const choices = book.columns.filter(
    (c) => c.type === field.type && !used.has(c.id),
  );
  const invalid = !!value && !choices.some((c) => c.id === value);
  return (
    <select
      aria-label={t("映射字段「{0}」", field.name)}
      required={required}
      aria-invalid={invalid || undefined}
      value={value === null ? "!skip" : (value ?? "")}
      onChange={(e) => {
        const next = e.target.value;
        onChange(next === "!skip" ? null : next || undefined);
      }}
    >
      <option value="">{t("选择字段")}</option>
      <option value="!skip">{t("不保存此字段")}</option>
      {value && invalid && (
        <option value={value} disabled>
          {t("字段已失效")}
        </option>
      )}
      {choices.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}
