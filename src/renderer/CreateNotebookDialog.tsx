import { useId, useLayoutEffect, useRef } from "react";
import { t } from "../shared/i18n";
import { guardToggleKey, isComposing } from "./keyboard";

export function CreateNotebookDialog({
  description,
  busy,
  error,
  onCancel,
  onCreate,
}: {
  description: string;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onCreate: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  const descriptionId = useId();
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    // Disabling both buttons during a save moves focus to the document.
    if (error && !busy && !dialog.current?.contains(document.activeElement))
      create.current?.focus();
  }, [busy, error]);
  return (
    <dialog
      className="save-book-prompt"
      ref={dialog}
      aria-label={t("创建笔记库？")}
      aria-describedby={descriptionId}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        if (busy || isComposing(event.nativeEvent)) event.preventDefault();
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <strong>{t("创建笔记库？")}</strong>
      <p id={descriptionId}>{description}</p>
      {error && <div role="alert">{error}</div>}
      <div className="save-book-actions">
        <button
          type="button"
          className="secondary compact"
          disabled={busy}
          onKeyDown={guardToggleKey}
          onClick={onCancel}
        >
          {t("取消")}
        </button>
        <button
          type="button"
          className="primary compact"
          ref={create}
          disabled={busy}
          onKeyDown={guardToggleKey}
          onClick={onCreate}
        >
          {busy ? t("保存中…") : t("创建并保存")}
        </button>
      </div>
    </dialog>
  );
}
