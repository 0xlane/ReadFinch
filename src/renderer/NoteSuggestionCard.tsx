import { useState } from "react";
import { ArrowUpRight, BookmarkPlus, BookOpen, Check } from "lucide-react";
import { t } from "../shared/i18n";
import type { SuggestionCardData } from "../shared/notes";
import { CreateNotebookDialog } from "./CreateNotebookDialog";

export function NoteSuggestionCard({ data }: { data: SuggestionCardData }) {
  const [selected, setSelected] = useState(() =>
    data.items.map((item) => !item.existingId),
  );
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const indexes = data.items.flatMap((item, index) =>
    !item.existingId && selected[index] ? [index] : [],
  );
  const allSaved = data.items.every((item) => item.existingId);
  const savedId =
    data.items.find((item) => item.existingId === saved)?.existingId ??
    data.items.find((item) => item.existingId)?.existingId;
  const showSaved = allSaved || (saved === savedId && !indexes.length);
  function view(noteId: string) {
    void window.readfinch
      .call("settingsOpen", { tab: "notes", noteId })
      .catch((e) => setError(e.message));
  }
  async function save(create = false) {
    setBusy(true);
    setError("");
    try {
      const [id] = await window.readfinch.call("saveSuggestions", {
        id: data.id,
        indexes,
        create,
      });
      setSaved(id);
      setConfirm(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="suggestion-card" aria-label={t("猜你想存")}>
      <header>
        <h3>
          <BookmarkPlus size={16} aria-hidden="true" />
          {t("猜你想存")}
        </h3>
        <button
          type="button"
          className="suggestion-toggle"
          role="switch"
          aria-checked="true"
          aria-label={t("显示猜你想存")}
          disabled={busy}
          onClick={() =>
            void window.readfinch
              .call("disableNoteSuggestions")
              .catch((e) => setError(e.message))
          }
        >
          <span aria-hidden="true" />
          {t("显示猜你想存")}
        </button>
      </header>
      <p>{t("勾选想要复习的词或短语。")}</p>
      <div className="suggestion-choices">
        {data.items.map(({ term, summary, existingId }, i) => (
          <div className="suggestion-choice" key={term}>
            <label>
              <input
                type="checkbox"
                checked={!existingId && selected[i]}
                disabled={busy || !!existingId}
                aria-label={term}
                onChange={(e) =>
                  setSelected(
                    selected.map((v, j) => (j === i ? e.target.checked : v)),
                  )
                }
              />
              <span>
                <strong>{term}</strong>
                <small>{summary}</small>
              </span>
            </label>
            {existingId && (
              <button
                className="text-button"
                onClick={() => view(existingId)}
                title={t("在笔记库中查看")}
              >
                <Check size={13} />
                {t("已收录")}
              </button>
            )}
          </div>
        ))}
      </div>
      {error && !confirm && <p role="alert">{error}</p>}
      {confirm && (
        <CreateNotebookDialog
          description={t(
            "按「{0}」的输出字段创建本地笔记库，并保存所选词条。",
            data.notebook,
          )}
          busy={busy}
          error={error}
          onCancel={() => {
            setError("");
            setConfirm(false);
          }}
          onCreate={() => void save(true)}
        />
      )}
      <footer>
        {savedId ? (
          <button
            className="text-button suggestion-link"
            onClick={() => view(savedId)}
          >
            <BookOpen size={14} />
            {data.notebook}
            <ArrowUpRight size={13} />
          </button>
        ) : (
          <span className="suggestion-book">
            <BookOpen size={14} />
            {data.notebook}
          </span>
        )}
        <button
          className="primary suggestion-save"
          disabled={busy || !indexes.length}
          onClick={() =>
            data.needsConnection ? setConfirm(true) : void save()
          }
        >
          {showSaved && <Check size={14} />}
          {t(busy ? "保存中…" : showSaved ? "已保存" : "保存")}
        </button>
      </footer>
    </section>
  );
}
