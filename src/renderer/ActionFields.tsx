import {
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { GripVertical, Pencil, Plus, Trash2, X } from "lucide-react";
import { t } from "../shared/i18n";
import type { Action } from "../shared/config";
import type { LocalNotebase } from "../shared/notebases";
import { alignWritingSystem } from "../shared/action-templates";
import { NoteColumnSelect } from "./NoteColumnSelect";
import { guardToggleKey, reorderWithArrows } from "./keyboard";
import {
  fieldNameError,
  layoutFieldReferences,
  MAX_LAYOUT_LENGTH,
  renameLayoutField,
  type OutputField,
} from "../shared/action-output";

export function ActionDialog({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    id = useId();
  // Close while the trigger is still connected so Chromium can restore focus.
  useLayoutEffect(() => {
    const node = dialog.current!;
    // React's autoFocus fires before a modal is visible. Give Chromium the
    // intended target before showModal runs its focusing steps.
    const initial = node.querySelector<HTMLElement>("[data-initial-focus]");
    if (initial) initial.autofocus = true;
    node.showModal();
    if (initial instanceof HTMLInputElement) initial.select();
    return () => node.close();
  }, []);
  return (
    <dialog
      className="action-dialog"
      aria-labelledby={id}
      ref={dialog}
      onKeyDown={(event) => {
        if (
          event.repeat &&
          event.key === "Enter" &&
          (event.target instanceof HTMLButtonElement ||
            event.target instanceof HTMLInputElement)
        )
          event.preventDefault();
      }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) {
          const b = dialog.current.getBoundingClientRect();
          if (
            e.clientX < b.left ||
            e.clientX > b.right ||
            e.clientY < b.top ||
            e.clientY > b.bottom
          )
            close();
        }
      }}
    >
      <header>
        <h2 id={id}>{title}</h2>
        <button className="icon-button" aria-label={t("关闭")} onClick={close}>
          <X size={16} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
const tokens = [
  ["selection", "选中的文字"],
  ["paragraphs", "补充上下文"],
  ["targetLanguage", "目标语言"],
  ["sourceLanguage", "源语言"],
  ["sourceApp", "来源应用"],
] as const;
export function TextTokens({
  label,
  value,
  change,
  locked = false,
  rows = 4,
  limit = 16000,
}: {
  label: string;
  value: string;
  change: (s: string) => void;
  locked?: boolean;
  rows?: number;
  limit?: number;
}) {
  const area = useRef<HTMLTextAreaElement>(null),
    id = useId();
  const [insertionBlocked, setInsertionBlocked] = useState(false);
  return (
    <div className="action-prompt">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        ref={area}
        aria-describedby={insertionBlocked ? id + "-limit" : undefined}
        rows={rows}
        value={value}
        maxLength={limit}
        readOnly={locked}
        spellCheck={false}
        onChange={(e) => {
          setInsertionBlocked(false);
          change(e.target.value);
        }}
      />
      {!locked && (
        <div className="prompt-tokens">
          {tokens.map(([key, description]) => (
            <button
              key={key}
              type="button"
              title={t(description)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                const a = area.current!,
                  token = "{{" + key + "}}",
                  start = a.selectionStart,
                  end = a.selectionEnd;
                if (value.length - (end - start) + token.length > limit) {
                  setInsertionBlocked(true);
                  return;
                }
                setInsertionBlocked(false);
                // Let Chromium record the insertion as one native undo step,
                // including the original selection when activated by keyboard.
                a.focus({ preventScroll: true });
                a.setSelectionRange(start, end);
                if (document.execCommand("insertText", false, token)) return;
                change(value.slice(0, start) + token + value.slice(end));
                requestAnimationFrame(() => {
                  a.setSelectionRange(
                    start + token.length,
                    start + token.length,
                  );
                });
              }}
            >
              {"{{" + key + "}}"}
            </button>
          ))}
        </div>
      )}
      {insertionBlocked && (
        <small id={id + "-limit"} className="form-error" role="alert">
          {t(
            "未插入变量。此处最多可输入 {0} 个字符，请缩短文字或选中要替换的内容。",
            limit,
          )}
        </small>
      )}
    </div>
  );
}
export function ActionFields({
  action,
  book,
  locked,
  update,
}: {
  action: Action;
  book?: LocalNotebase;
  locked: boolean;
  update: (changes: Partial<Action>) => void;
}) {
  const fields = action.outputSchema!;
  const nameId = useId();
  const [draft, setDraft] = useState<OutputField | null>(null),
    [deleting, setDeleting] = useState<OutputField | null>(null);
  const [mapping, setMapping] = useState<string | null>();
  const rows = useRef<HTMLDivElement>(null);
  const reveal = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!reveal.current) return;
    const button = rows.current?.querySelector<HTMLButtonElement>(
      `[data-edit-field="${CSS.escape(reveal.current)}"]`,
    );
    reveal.current = undefined;
    button?.focus({ preventScroll: true });
    button?.closest(".schema-row")?.scrollIntoView({ block: "nearest" });
  }, [fields]);
  const dragging = useRef(""),
    [dragOver, setDragOver] = useState("");
  const before = fields.find((f) => f.id === draft?.id);
  const previousColumn = before && action.noteConnection?.mappings[before.id];
  const remap = !!(
    book &&
    before &&
    draft &&
    previousColumn &&
    before.type !== draft.type &&
    !book.columns.some((c) => c.id === previousColumn && c.type === draft.type)
  );
  const name = draft?.name.trim() ?? "";
  const checkingRefs = !!(before || deleting);
  const refs = useMemo(
    () =>
      checkingRefs && action.layout
        ? layoutFieldReferences(action.layout)
        : undefined,
    [action.layout, checkingRefs],
  );
  const layout = useMemo(
    () =>
      before && action.layout && name && before.name !== name
        ? renameLayoutField(action.layout, before.name, name, refs)
        : action.layout,
    [action.layout, before, name, refs],
  );
  function validateName(field: OutputField) {
    const error = fieldNameError(name);
    if (error) return error;
    if (fields.some((f) => f.id !== field.id && f.name === name))
      return t("已有同名字段");
    // Migrated commands can still have separate notebook field names.
    const labels = action.noteLabels;
    if (labels && !labels[field.id]) {
      const conflict = fields.find((f) => labels[f.id] === name);
      if (conflict)
        return t(
          "「{0}」已用作「{1}」的笔记字段名，请换一个名字。",
          name,
          conflict.name,
        );
    }
    if (layout === null)
      return t(
        "「{0}」与版式中的局部变量同名。请换一个字段名或先修改版式。",
        name,
      );
    if (layout && layout.length > MAX_LAYOUT_LENGTH)
      return t(
        "改名后版式会超过 {0} 个字符，请缩短字段名或版式。",
        MAX_LAYOUT_LENGTH,
      );
    return "";
  }
  const nameError = draft && validateName(draft);
  const showNameError = !!(nameError && (draft?.name || before));
  const typeError =
    draft?.source === "selection" &&
    !fields.some((f) => f.id !== draft.id && f.source === "model");
  const needsMapping = remap && mapping === undefined;
  const blocked = !!nameError || typeError || needsMapping;
  function schemaChange(outputSchema: OutputField[]) {
    return {
      outputSchema,
      system: alignWritingSystem(action.system, fields, outputSchema),
    };
  }
  function commit() {
    if (!draft || blocked || layout === null) return;
    const next = {
      ...draft,
      name,
      description: draft.source === "selection" ? "" : draft.description.trim(),
    };
    const outputSchema = before
      ? fields.map((f) => (f.id === next.id ? next : f))
      : [...fields, next];
    let sample = action.sample;
    if (
      sample &&
      (before?.type !== next.type || before?.source !== next.source)
    )
      sample = {
        ...sample,
        values: {
          ...sample.values,
          [next.id]: next.type === "number" ? 0 : "",
        },
      };
    const noteConnection = action.noteConnection;
    if (!before) reveal.current = next.id;
    update({
      ...schemaChange(outputSchema),
      sample,
      layout,
      noteConnection:
        remap && noteConnection && mapping !== undefined
          ? {
              ...noteConnection,
              mappings: { ...noteConnection.mappings, [next.id]: mapping },
            }
          : noteConnection,
    });
    setDraft(null);
  }
  function move(id: string, index: number) {
    const from = fields.findIndex((f) => f.id === id);
    if (from < 0 || from === index || index < 0 || index >= fields.length)
      return;
    const next = [...fields];
    next.splice(index, 0, ...next.splice(from, 1));
    update({ outputSchema: next });
  }
  return (
    <section className="output-fields">
      <div className="section-line">
        <h3>{t("输出 Schema")}</h3>
        {!locked && (
          <button
            className="secondary compact"
            disabled={fields.length >= 64}
            onClick={() =>
              setDraft({
                id: crypto.randomUUID(),
                name: "",
                type: "string",
                source: "model",
                description: "",
              })
            }
          >
            <Plus size={14} />
            {t("添加字段")}
          </button>
        )}
      </div>
      <div className="schema-rows" ref={rows}>
        {fields.map((f, i) => (
          <div
            className="schema-row"
            key={f.id}
            data-drag-over={dragOver === f.id}
            onDragOver={(e) => {
              if (dragging.current) {
                e.preventDefault();
                setDragOver(f.id);
              }
            }}
            onDrop={(e) => {
              if (!dragging.current) return;
              e.preventDefault();
              move(dragging.current, i);
              dragging.current = "";
              setDragOver("");
            }}
          >
            {!locked && (
              <span
                className="field-grip"
                role="button"
                tabIndex={0}
                draggable
                title={t("拖动或使用上下方向键排序")}
                aria-label={t("移动字段「{0}」", f.name)}
                aria-keyshortcuts="ArrowUp ArrowDown"
                onDragStart={(e) => {
                  dragging.current = f.id;
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={() => {
                  dragging.current = "";
                  setDragOver("");
                }}
                onKeyDown={(e) =>
                  reorderWithArrows(e, (step) => move(f.id, i + step))
                }
              >
                <GripVertical size={15} />
              </span>
            )}
            <div className="schema-copy">
              <div>
                <strong>{f.name}</strong>
                <span className="type-tag">
                  {t(
                    f.source === "selection"
                      ? "选中的文字"
                      : f.type === "number"
                        ? "数字"
                        : "字符串",
                  )}
                </span>
              </div>
              <small title={f.description}>
                {f.source === "selection"
                  ? t("原样保存选中的文字。")
                  : f.description || t("暂无描述")}
              </small>
            </div>
            {!locked && (
              <div className="row-buttons">
                <button
                  className="icon-button"
                  aria-label={t("编辑字段「{0}」", f.name)}
                  data-edit-field={f.id}
                  onKeyDown={guardToggleKey}
                  onClick={() => {
                    setMapping(undefined);
                    setDraft({ ...f });
                  }}
                >
                  <Pencil size={14} />
                </button>
                <button
                  className="icon-button"
                  title={t("删除字段")}
                  aria-label={t("删除字段「{0}」", f.name)}
                  disabled={
                    f.source === "model" &&
                    fields.filter((f) => f.source === "model").length === 1
                  }
                  onClick={() => setDeleting(f)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      {draft && (
        <ActionDialog
          title={t(before ? "编辑输出字段" : "添加输出字段")}
          close={() => setDraft(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              commit();
            }}
          >
            <div className="field">
              <label htmlFor={nameId}>{t("字段名")}</label>
              <input
                id={nameId}
                data-initial-focus
                aria-invalid={showNameError || undefined}
                aria-describedby={showNameError ? nameId + "-error" : undefined}
                maxLength={80}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder={t("字段名")}
              />
              {showNameError && (
                <small
                  role="alert"
                  className="form-error"
                  id={nameId + "-error"}
                >
                  {nameError}
                </small>
              )}
            </div>
            <label className="field">
              {t("字段类型")}
              <select
                aria-label={t("字段类型")}
                aria-invalid={typeError || undefined}
                aria-describedby={
                  typeError ? nameId + "-type-error" : undefined
                }
                value={draft.source === "selection" ? "selection" : draft.type}
                onChange={(e) => {
                  setMapping(undefined);
                  setDraft({
                    ...draft,
                    source:
                      e.target.value === "selection" ? "selection" : "model",
                    type: e.target.value === "number" ? "number" : "string",
                  });
                }}
              >
                <option value="string">{t("字符串")}</option>
                <option value="number">{t("数字")}</option>
                <option value="selection">{t("选中的文字")}</option>
              </select>
            </label>
            {typeError && (
              <small
                role="alert"
                className="form-error"
                id={nameId + "-type-error"}
              >
                {t("至少保留一个由 AI 生成的字段")}
              </small>
            )}
            {remap && book && (
              <label className="field">
                {t("笔记库字段")}
                <span className="hint">
                  {t("原笔记列不支持新类型。请选择其他列，或不保存此字段。")}
                </span>
                <NoteColumnSelect
                  action={action}
                  book={book}
                  field={draft}
                  value={mapping}
                  onChange={setMapping}
                  required
                />
              </label>
            )}
            {draft.source === "selection" ? (
              <p className="hint">{t("原样保存选中的文字。")}</p>
            ) : (
              <TextTokens
                label={t("描述")}
                value={draft.description}
                limit={2000}
                change={(description) => setDraft({ ...draft, description })}
              />
            )}
            <footer>
              <button
                type="button"
                className="secondary"
                onClick={() => setDraft(null)}
              >
                {t("取消")}
              </button>
              <button className="primary" disabled={blocked} type="submit">
                {t("保存")}
              </button>
            </footer>
          </form>
        </ActionDialog>
      )}
      {deleting && (
        <ActionDialog
          title={t("删除输出字段？")}
          close={() => setDeleting(null)}
        >
          <p>{t("将从本指令移除「{0}」。", deleting.name)}</p>
          {refs?.some((ref) => ref.name === deleting.name) && (
            <p className="hint">
              {t("当前版式使用了此字段。删除后，相关内容可能不再显示。")}
            </p>
          )}
          {action.noteConnection?.mappings[deleting.id] && (
            <>
              <p className="hint">
                {t(
                  "同时移除此字段的笔记库映射。笔记库的列和已保存的笔记不受影响。",
                )}
              </p>
              {!fields.some(
                (f) =>
                  f.id !== deleting.id && action.noteConnection?.mappings[f.id],
              ) && (
                <p className="form-error">
                  {t("删除后需在「笔记库」中重新映射字段，才能保存新笔记。")}
                </p>
              )}
            </>
          )}
          <footer>
            <button className="secondary" onClick={() => setDeleting(null)}>
              {t("取消")}
            </button>
            <button
              className="secondary danger"
              onClick={() => {
                const values = { ...action.sample?.values },
                  noteLabels = { ...action.noteLabels },
                  mappings = { ...action.noteConnection?.mappings };
                delete values[deleting.id];
                delete noteLabels[deleting.id];
                delete mappings[deleting.id];
                // The originating delete button is about to disappear. Land
                // on a safe edit control in the same position or the last row.
                const index = fields.findIndex((f) => f.id === deleting.id);
                reveal.current = (fields[index + 1] ?? fields[index - 1])?.id;
                update({
                  ...schemaChange(fields.filter((f) => f.id !== deleting.id)),
                  sample: action.sample && { ...action.sample, values },
                  noteLabels,
                  noteConnection: action.noteConnection && {
                    ...action.noteConnection,
                    mappings,
                  },
                  noteTitleField:
                    action.noteTitleField === deleting.id
                      ? undefined
                      : action.noteTitleField,
                });
                setDeleting(null);
              }}
            >
              {t("删除")}
            </button>
          </footer>
        </ActionDialog>
      )}
    </section>
  );
}
