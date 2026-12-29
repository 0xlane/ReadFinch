import { useId, useState } from "react";
import { ArrowRight, Database, Plus } from "lucide-react";
import type { Action, Config } from "../shared/config";
import {
  ColumnNameError,
  connectedBook,
  connectNotebase,
  createNotebase,
  notebaseLabels,
  noteFields,
} from "../shared/notebases";
import { t, actionLabel } from "../shared/i18n";
import { ActionDialog } from "./ActionFields";
import { NoteColumnSelect } from "./NoteColumnSelect";

export function NotebaseConnection({
  action,
  mappingError,
  config,
  onChange,
}: {
  action: Action;
  mappingError?: string;
  config: Config;
  onChange: (c: Config) => void;
}) {
  const [creating, setCreating] = useState(false),
    [name, setName] = useState(""),
    [error, setError] = useState<Error>();
  const errorId = useId();
  const invalidField =
    error instanceof ColumnNameError ? error.fieldId : undefined;
  const nameError = !!error && !invalidField;
  const [columnNames, setColumnNames] = useState<Record<string, string>>({}),
    [primary, setPrimary] = useState("");
  const binding = action.noteConnection,
    book = connectedBook(config, action),
    fields = noteFields(action);
  function update(patch: Partial<Action>) {
    onChange({
      ...config,
      actions: config.actions.map((a) =>
        a.id === action.id ? { ...a, ...patch } : a,
      ),
    });
  }
  const missing = !!binding && !book;
  const labels = notebaseLabels(config.localNotebases);
  return (
    <div className="command-fields notebook-mapping">
      <div>
        <h3>
          <Database size={16} /> {t("连接笔记库")}
        </h3>
        <p className="hint">
          {t("选择保存结果的笔记库，再为每个输出字段选择对应的列。")}
        </p>
      </div>
      <div className="book-picker-row">
        <select
          aria-label={t("选择笔记库")}
          title={book && labels.get(book.id)}
          value={missing ? "!unavailable" : (book?.id ?? "")}
          onChange={(e) => {
            const next = config.localNotebases.find(
              (b) => b.id === e.target.value,
            );
            update({
              noteConnection: next ? connectNotebase(action, next) : undefined,
              noteTitleField: undefined,
            });
          }}
        >
          <option value="">{t("未连接")}</option>
          {missing && (
            <option value="!unavailable" disabled>
              {t("连接的笔记库不可用，请重新选择")}
            </option>
          )}
          <optgroup label={t("本地笔记库")}>
            {config.localNotebases.map((b) => (
              <option key={b.id} value={b.id}>
                {labels.get(b.id)}
              </option>
            ))}
          </optgroup>
        </select>
        <button
          className="secondary compact"
          onClick={() => {
            setError(undefined);
            setName(actionLabel(action));
            setColumnNames({});
            setPrimary(fields[0].id);
            setCreating(true);
          }}
        >
          <Plus size={14} />
          {t("新建笔记库")}
        </button>
      </div>
      {mappingError && (
        <small role="alert" className="form-error">
          {mappingError}
        </small>
      )}
      {!binding && (
        <p className="hint">
          {t("也可以在第一次保存结果时，用这条指令的字段创建笔记库。")}
        </p>
      )}
      {binding && book && (
        <section className="book-mappings">
          <h3>{t("字段映射")}</h3>
          <div className="book-map-line book-map-head">
            <span>{t("指令输出字段")}</span>
            <span />
            <span>{t("笔记库字段")}</span>
          </div>
          {fields.map((f) => (
            <label className="book-map-line" key={f.id}>
              <span>
                {f.name}
                <small>{t(f.type === "number" ? "数字" : "文本")}</small>
              </span>
              <ArrowRight size={13} />
              <NoteColumnSelect
                action={action}
                book={book}
                field={f}
                value={binding.mappings[f.id]}
                onChange={(value) => {
                  const mappings = { ...binding.mappings };
                  if (value === undefined) delete mappings[f.id];
                  else mappings[f.id] = value;
                  update({ noteConnection: { ...binding, mappings } });
                }}
              />
            </label>
          ))}
          {Object.entries(binding.mappings)
            .filter(([id, col]) => col && !fields.some((f) => f.id === id))
            .map(([id, col]) => (
              <div className="book-map-line" key={id}>
                <span>{t("指令字段已删除")}</span>
                <ArrowRight size={13} />
                <button
                  className="text-button"
                  onClick={() => {
                    const mappings = { ...binding.mappings };
                    delete mappings[id];
                    update({ noteConnection: { ...binding, mappings } });
                  }}
                >
                  {t("移除映射")} ·{" "}
                  {book.columns.find((c) => c.id === col)?.name ??
                    t("字段已失效")}
                </button>
              </div>
            ))}
          {fields.some((f) => binding.mappings[f.id] === undefined) && (
            <p className="hint">{t("未映射的字段不会写入笔记。")}</p>
          )}
        </section>
      )}
      {creating && (
        <ActionDialog title={t("新建笔记库")} close={() => setCreating(false)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              try {
                onChange(
                  createNotebase(config, action, name, columnNames, primary),
                );
                setCreating(false);
              } catch (e) {
                setError(e as Error);
                const key =
                  e instanceof ColumnNameError
                    ? "column-" + e.fieldId
                    : "book-name";
                const target = event.currentTarget.elements.namedItem(key);
                if (target instanceof HTMLInputElement) {
                  const section = target.closest("details");
                  if (section) section.open = true;
                  target.focus();
                  target.select();
                }
              }
            }}
          >
            <label className="field">
              <span>{t("笔记库名称")}</span>
              <input
                data-initial-focus
                name="book-name"
                maxLength={80}
                aria-label={t("笔记库名称")}
                aria-invalid={nameError || undefined}
                aria-describedby={nameError ? errorId : undefined}
                value={name}
                onChange={(e) => {
                  if (nameError) setError(undefined);
                  setName(e.target.value);
                }}
              />
              {nameError && (
                <small className="form-error" id={errorId} role="alert">
                  {error?.message}
                </small>
              )}
            </label>
            <p className="hint">
              {t("使用当前指令的输出字段建库，并自动连接。")}
            </p>
            <details className="book-create-fields">
              <summary>
                {t("笔记库字段")} · {fields.length}
              </summary>
              {fields.map((f) => (
                <label className="book-map-line" key={f.id}>
                  <span>{f.name}</span>
                  <ArrowRight size={13} />
                  <input
                    name={"column-" + f.id}
                    maxLength={80}
                    aria-label={t("新建列「{0}」", f.name)}
                    aria-invalid={invalidField === f.id || undefined}
                    aria-describedby={
                      invalidField === f.id ? errorId : undefined
                    }
                    value={columnNames[f.id] ?? f.name}
                    onChange={(e) => {
                      if (invalidField) setError(undefined);
                      setColumnNames({
                        ...columnNames,
                        [f.id]: e.target.value,
                      });
                    }}
                  />
                  {invalidField === f.id && (
                    <small className="form-error" id={errorId} role="alert">
                      {error?.message}
                    </small>
                  )}
                </label>
              ))}
              <label className="field">
                <span>{t("笔记标题")}</span>
                <select
                  value={primary}
                  onChange={(e) => setPrimary(e.target.value)}
                >
                  {fields.map((f) => (
                    <option value={f.id} key={f.id}>
                      {columnNames[f.id] ?? f.name}
                    </option>
                  ))}
                </select>
              </label>
            </details>
            <footer>
              <button
                type="button"
                className="secondary"
                onClick={() => setCreating(false)}
              >
                {t("取消")}
              </button>
              <button className="primary" type="submit">
                {t("创建并连接")}
              </button>
            </footer>
          </form>
        </ActionDialog>
      )}
    </div>
  );
}
