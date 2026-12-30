import { useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, Check, FilePenLine } from "lucide-react";
import type { Config } from "../shared/config";
import { t } from "../shared/i18n";
import { connectedBook, notebaseLabel } from "../shared/notebases";
import { panelButton } from "./panel-shortcuts";
import { CreateNotebookDialog } from "./CreateNotebookDialog";
import type { NoteInput } from "../shared/notes";
import {
  applyNoteEdits,
  prepareNoteEdit,
  type NoteEdit,
} from "../shared/note-edit";

export function SaveNote({
  config,
  draft,
  result,
}: {
  config: Config;
  draft: Omit<NoteInput, "result">;
  result: string;
}) {
  const action = config.actions.find((a) => a.id === draft.actionId);
  const book = action && connectedBook(config, action);
  const destination = notebaseLabel(config, book);
  const input = useMemo(() => ({ ...draft, result }), [draft, result]);
  const [savedInput, setSavedInput] = useState<NoteInput>();
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [edit, setEdit] = useState<NoteEdit>();
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!book) {
      setSaved("");
      return;
    }
    let sequence = 0;
    const refresh = async () => {
      const index = ++sequence;
      try {
        const id = await window.readfinch.call("existingNote", {
          note: savedInput ?? input,
        });
        if (sequence !== index) return;
        setSaved(id ?? "");
        if (!id) setSavedInput(undefined);
        else setConfirm(false);
      } catch {
        // The save operation validates the current binding and reports any error.
      }
    };
    void refresh();
    const off = window.readfinch.on("notesChanged", refresh);
    return () => {
      ++sequence;
      off();
    };
  }, [book?.id, savedInput, input]);

  useEffect(() => {
    if (!edit) return;
    dialog.current?.showModal();
    return window.readfinch.on("hidden", () => setEdit(undefined));
  }, [edit]);

  async function save(note: NoteInput) {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const id = await window.readfinch.call("saveNote", {
        note,
        create: !action?.noteConnection,
      });
      setSavedInput(note);
      setSaved(id);
      setConfirm(false);
      setEdit(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const hint = saved ? t("在笔记库中查看") : t("保存到本地笔记库");
  return (
    <>
      <button
        className={"icon-button note-bookmark" + (saved ? " saved" : "")}
        aria-label={hint}
        {...panelButton("save")}
        title={!saved && destination ? t("保存到「{0}」", destination) : hint}
        disabled={saving}
        onClick={() => {
          if (saved)
            void window.readfinch.call("settingsOpen", {
              tab: "notes",
              noteId: saved,
            });
          else if (action && !action.noteConnection) setConfirm(true);
          else void save(input);
        }}
      >
        {saved ? <Check size={16} /> : <Bookmark size={16} />}
      </button>
      {saved ? (
        <span className="microcopy">{t("已收录")}</span>
      ) : (
        action && (
          <button
            className="icon-button"
            title={t("编辑后保存")}
            aria-label={t("编辑后保存")}
            disabled={saving}
            onClick={() => {
              setConfirm(false);
              setError("");
              try {
                setEdit(prepareNoteEdit(input, action, book));
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            <FilePenLine size={16} />
          </button>
        )
      )}
      {confirm && action && !action.noteConnection && (
        <CreateNotebookDialog
          description={t(
            "按「{0}」的输出字段创建本地笔记库，并保存这次结果。",
            draft.actionName,
          )}
          busy={saving}
          error={error}
          onCancel={() => {
            setError("");
            setConfirm(false);
          }}
          onCreate={() => void save(input)}
        />
      )}
      {edit && (
        <dialog
          ref={dialog}
          className="panel-dialog"
          aria-label={t("编辑后保存")}
          onKeyDown={(e) => {
            if (e.key === "Escape") e.stopPropagation();
          }}
          onCancel={() => {
            setError("");
            setEdit(undefined);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const changes = new Map<string, string>();
              new FormData(e.currentTarget).forEach((value, key) =>
                changes.set(key, String(value)),
              );
              try {
                void save(applyNoteEdits(edit, changes));
              } catch (err) {
                setError((err as Error).message);
              }
            }}
          >
            <strong>{t("编辑后保存")}</strong>
            <p>
              {destination
                ? t("保存到「{0}」", destination)
                : t(
                    "按「{0}」的输出字段创建本地笔记库，并保存这次结果。",
                    draft.actionName,
                  )}
            </p>
            <div className="note-edit-fields">
              {edit.fields.map(({ field, label, value }) => (
                <label key={field.id}>
                  {label}
                  {field.type === "number" ? (
                    <input
                      name={field.id}
                      type="number"
                      step="any"
                      defaultValue={value}
                    />
                  ) : (
                    <textarea
                      name={field.id}
                      defaultValue={value}
                      rows={value.length > 80 || value.includes("\n") ? 4 : 1}
                      maxLength={
                        field.source === "selection" ? 100000 : 1000000
                      }
                    />
                  )}
                </label>
              ))}
            </div>
            {error && <span role="alert">{error}</span>}
            <footer>
              <button
                type="button"
                className="secondary compact"
                onClick={() => {
                  setError("");
                  setEdit(undefined);
                }}
              >
                {t("取消")}
              </button>
              <button className="primary compact" disabled={saving}>
                {action?.noteConnection ? t("保存") : t("创建并保存")}
              </button>
            </footer>
          </form>
        </dialog>
      )}
      {error && !edit && !confirm && (
        <span role="alert" className="note-save-error">
          {error}
        </span>
      )}
    </>
  );
}
