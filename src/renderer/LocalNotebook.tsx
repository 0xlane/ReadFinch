import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  LibraryBig,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { getLocale, t } from "../shared/i18n";
import {
  NOTE_PAGE_SIZE,
  noteDeletePreview,
  type LocalNote,
  type NotePage,
  type NoteSummary,
} from "../shared/notes";
import { notebaseLabels, type LocalNotebase } from "../shared/notebases";
import { currentShortcutPlatform, formatShortcut } from "../shared/shortcuts";
import {
  isComposing,
  readingBlock,
  readingShortcut,
  selectReadingBlock,
} from "./keyboard";
import { ActionDialog } from "./ActionFields";
import { useCopyFeedback } from "./useCopyFeedback";
import { Result, copyableResult } from "./Result";
import { ReadingNotice, SpeechNotice } from "./ReadingNotice";

const mac = currentShortcutPlatform() === "darwin";

function focusControl(target?: HTMLElement | null) {
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "nearest" });
}

function rememberReadingPosition(page: HTMLElement | null) {
  const article = page?.querySelector('article[data-open="true"]');
  const viewport = article?.closest(".settings-content");
  if (!article || !viewport) return;
  const { top, bottom } = article.getBoundingClientRect();
  const bounds = viewport.getBoundingClientRect();
  if (bottom <= bounds.top || top >= bounds.bottom) return;
  return () => {
    if (article.isConnected)
      viewport.scrollTop += article.getBoundingClientRect().top - top;
  };
}

export function LocalNotebook({
  noteId,
  books,
}: {
  noteId?: string;
  books: LocalNotebase[];
}) {
  const [data, setData] = useState<
    (NotePage & { search: string; book: string }) | null
  >(null);
  const [search, setSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const [pendingAction, setPendingAction] = useState<"open" | "focus" | null>(
    null,
  );
  const [book, setBook] = useState("");
  const [offset, setOffset] = useState(0);
  const pageReady =
    data?.offset === offset && data.search === search && data.book === book;
  const [selected, setSelected] = useState(noteId ?? "");
  // Follow an expanded record across page boundaries on refresh. Opening a
  // row itself shouldn't start another list query.
  const readingId = useEffectEvent(() => selected || undefined);
  const [note, setNote] = useState<LocalNote | null>(null);
  const [failedNote, setFailedNote] = useState("");
  const [missingNote, setMissingNote] = useState(false);
  const [retryRead, setRetryRead] = useState(0);
  const [revision, setRevision] = useState(0);
  const [listFailure, setListFailure] = useState<
    "list" | { offset: number; edge: "page" | "last" } | null
  >(null);
  const retryList = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState<NoteSummary | null>(null);
  const { copy, copied, copyError, resetCopy } = useCopyFeedback(selected);
  const original = note?.excerpt || note?.source || "";
  const copiedSource = copied?.target === "source";
  const copiedResult =
    copied?.target === "result" || copied?.target === "shortcut";
  const output = useMemo(() => {
    if (!note) return "";
    if (note.invalidOutput) return note.result;
    return copyableResult(
      note.result,
      note.format,
      note.outputView,
      note.source,
    );
  }, [note]);
  const pageRef = useRef<HTMLDivElement>(null);
  const clickedText = useRef<Element | null>(null);
  const restoreReading = useRef<(() => void) | undefined>(undefined);
  const reveal = useRef<
    | "page"
    | "last"
    | "note"
    | "link"
    | { deleted: string; position: number }
    | null
  >(noteId ? "link" : null);
  function changePage(next: number, edge: "page" | "last" = "page") {
    reveal.current = edge;
    setMissingNote(false);
    setListFailure(null);
    setPendingAction(null);
    setSelected("");
    setOffset(next);
  }
  function navigateRow(
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    const { key, nativeEvent } = event;
    if (
      (key === "Enter" || key === " ") &&
      (event.repeat || isComposing(nativeEvent))
    ) {
      event.preventDefault();
      return;
    }
    // The old row can still own focus when Enter immediately follows an
    // arrow across a page boundary. Activate the destination row only.
    if ((key === "Enter" || key === " ") && !pageReady) {
      event.preventDefault();
      setPendingAction("open");
      return;
    }
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      isComposing(nativeEvent) ||
      !["ArrowDown", "ArrowUp", "Home", "End"].includes(key)
    )
      return;
    event.preventDefault();
    if (!pageReady) return;
    reveal.current = null;
    const next =
      key === "Home"
        ? 0
        : key === "End"
          ? data.notes.length - 1
          : index + (key === "ArrowDown" ? 1 : -1);
    if (next < 0) {
      if (offset) changePage(offset - NOTE_PAGE_SIZE, "last");
      else focusControl(searchInput.current);
    } else if (next === data.notes.length) {
      if (offset + next < data.total) changePage(offset + NOTE_PAGE_SIZE);
    } else {
      focusControl(
        pageRef.current?.querySelectorAll<HTMLButtonElement>(".note-row")[next],
      );
    }
  }
  function resetFilter() {
    reveal.current = null;
    setMissingNote(false);
    setListFailure(null);
    setPendingAction(null);
    setSelected("");
    setOffset(0);
  }
  const copyReading = useEffectEvent((event: KeyboardEvent) => {
    if (!pageReady || note?.id !== selected || !output.trim()) return;
    const article = pageRef.current?.querySelector('article[data-open="true"]');
    const viewport = article?.closest(".settings-content");
    if (!article || !viewport) return;
    // A note can stay expanded as the reader moves to another row or scrolls
    // away. Never copy an unrelated result from elsewhere in Settings.
    const focus = document.activeElement;
    if (focus === document.body) {
      if (!article.contains(clickedText.current)) return;
    } else if (
      !focus?.matches(".note-row, .note-copy-result") ||
      !article.contains(focus)
    )
      return;
    const rect = article.getBoundingClientRect();
    const bounds = viewport.getBoundingClientRect();
    if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) return;
    event.preventDefault();
    void copy(output, "shortcut");
  });
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      const intent = readingShortcut(event, mac);
      if (intent === "copy") return copyReading(event);
      if (intent === "select") {
        const detail = pageRef.current?.querySelector(".note-detail");
        const focused = document.activeElement;
        // A closed or still loading row has no readable body yet. Native
        // Select All would include the previous note and the settings sidebar.
        if (focused?.matches(".note-row")) event.preventDefault();
        if (
          !detail ||
          (focused !== document.body &&
            !detail.closest("article")?.contains(focused))
        )
          return;
        if (
          selectReadingBlock(
            clickedText.current,
            detail,
            detail.querySelector(".note-source"),
          )
        )
          event.preventDefault();
        return;
      }
      if (
        event.defaultPrevented ||
        isComposing(event) ||
        event.altKey ||
        event.shiftKey ||
        !(mac
          ? event.metaKey && !event.ctrlKey
          : event.ctrlKey && !event.metaKey) ||
        event.key.toLowerCase() !== "f" ||
        document.querySelector("dialog[open], select:open")
      )
        return;
      event.preventDefault();
      reveal.current = null;
      setPendingAction(null);
      searchInput.current?.focus();
      searchInput.current?.select();
    }
    window.addEventListener("keydown", shortcut);
    return () => {
      window.removeEventListener("keydown", shortcut);
    };
  }, []);
  // List and detail arrive independently. Only scroll for an explicit navigation,
  // never when a background save refreshes the notebook.
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!page || !data) return;
    if (!reveal.current && !pendingAction) restoreReading.current?.();
    restoreReading.current = undefined;
    if (pendingAction) {
      if (!pageReady) return;
      setPendingAction(null);
      const match =
        reveal.current === "last" ? data.notes.at(-1) : data.notes[0];
      if (!match) return;
      if (pendingAction === "focus") {
        reveal.current = null;
        focusControl(page.querySelector<HTMLButtonElement>(".note-row"));
        return;
      }
      reveal.current = "link";
      if (match.id !== selected) {
        setSelected(match.id);
        return;
      }
    }
    if (!reveal.current) return;
    if (typeof reveal.current === "object") {
      const { deleted, position } = reveal.current;
      // Wait for the refreshed page, including a step back from an empty
      // final page. Don't steal focus if the reader already moved on.
      if (data.offset !== offset || data.notes.some((n) => n.id === deleted))
        return;
      if (document.activeElement === document.body) {
        const rows = page.querySelectorAll<HTMLButtonElement>(".note-row");
        const index = Math.min(position - data.offset, rows.length - 1);
        focusControl(rows[index] ?? searchInput.current);
      }
    } else if (reveal.current === "page" || reveal.current === "last") {
      if (data.offset !== offset) return;
      const last = reveal.current === "last";
      if (!last) page.scrollIntoView({ block: "start" });
      focusControl(
        page.querySelector<HTMLButtonElement>(
          last ? "article:last-child .note-row" : ".note-row",
        ),
      );
    } else {
      if (note?.id !== selected && failedNote !== selected) return;
      const row = page.querySelector<HTMLButtonElement>(
        '.note-row[aria-expanded="true"]',
      );
      const article = row?.closest("article");
      if (!row || !article) return;
      const viewport = article.closest(".settings-content");
      row.focus({ preventScroll: true });
      article.scrollIntoView({
        block:
          viewport && article.offsetHeight > viewport.clientHeight
            ? "start"
            : reveal.current === "link"
              ? "center"
              : "nearest",
      });
    }
    reveal.current = null;
  }, [data, offset, note, failedNote, selected, pendingAction, pageReady]);
  useEffect(
    () =>
      window.readfinch.on("notesChanged", () => {
        setListFailure(null);
        setRevision((n) => n + 1);
      }),
    [],
  );
  const listFailed = useEffectEvent(() => {
    setPendingAction(null);
    if (
      data &&
      data.book === book &&
      data.search === search &&
      data.offset !== offset
    ) {
      // Roll back to the page we can still read. Keep the failed destination
      // separately so Retry can repeat the original keyboard navigation.
      setListFailure({
        offset,
        edge: reveal.current === "last" ? "last" : "page",
      });
      reveal.current = null;
      setOffset(data.offset);
    } else {
      setListFailure("list");
    }
  });
  useLayoutEffect(() => {
    if (
      listFailure &&
      (listFailure !== "list" || document.activeElement === document.body)
    ) {
      retryList.current?.focus({ preventScroll: true });
      retryList.current?.parentElement?.scrollIntoView({ block: "nearest" });
    }
  }, [listFailure]);
  useEffect(() => {
    if (listFailure) return;
    let current = true;
    const timer = setTimeout(
      () =>
        void window.readfinch
          .call("notesList", {
            search: search.trim(),
            notebook: "",
            notebaseId: book,
            offset,
            focusId: readingId(),
          })
          .then((page) => {
            if (!current) return;
            if (
              book &&
              !books.some((b) => b.id === book) &&
              !page.destinations.some((b) => b.id === book)
            ) {
              setBook("");
              setOffset(0);
              return;
            }
            if (offset && !page.notes.length) {
              setOffset(Math.max(0, offset - NOTE_PAGE_SIZE));
              return;
            }
            restoreReading.current = rememberReadingPosition(pageRef.current);
            setData({ ...page, search, book });
            setOffset(page.offset);
            setSelected((id) =>
              page.notes.some((n) => n.id === id) ? id : "",
            );
          })
          .catch(() => {
            if (current) listFailed();
          }),
      reveal.current === "page" || reveal.current === "last" ? 0 : 100,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [book, offset, search, revision, books, listFailure]);
  // Saved notes are immutable. The list clears a deleted selection, but
  // unrelated saves must not remount the result and discard text selections.
  useEffect(() => {
    let current = true;
    clickedText.current = null;
    setNote(null);
    setFailedNote("");
    if (selected) {
      setMissingNote(false);
      void window.readfinch
        .call("noteGet", { id: selected })
        .then((n) => {
          if (!current) return;
          if (n) return setNote(n);
          // A bookmark or stale row can outlive its note. Clear the pending
          // jump and re-read the list without that ID.
          reveal.current = null;
          setSelected("");
          setMissingNote(true);
          setRevision((r) => r + 1);
          focusControl(searchInput.current);
        })
        .catch(() => {
          if (current) setFailedNote(selected);
        });
    }
    return () => {
      current = false;
    };
  }, [selected, retryRead]);
  const locale = getLocale();
  const destinations = useMemo(
    () => notebaseLabels(books, data?.destinations, locale),
    [books, data?.destinations, locale],
  );
  function notebookLabel(summary: NoteSummary) {
    return destinations.get(summary.notebaseId ?? "") ?? summary.notebook;
  }
  const failureNotice = listFailure && (
    <div className="alert error note-read-notice" role="alert">
      <span>
        {listFailure === "list"
          ? t("暂时无法读取笔记列表。")
          : t(
              "暂时无法读取第 {0} 页。",
              Math.floor(listFailure.offset / NOTE_PAGE_SIZE) + 1,
            )}
      </span>
      <button
        className="text-button"
        ref={retryList}
        onClick={() => {
          if (listFailure === "list") {
            setListFailure(null);
            // Following a bookmark starts both reads before either is visible.
            if (!data && selected && !note) setRetryRead((n) => n + 1);
            searchInput.current?.focus();
          } else changePage(listFailure.offset, listFailure.edge);
        }}
      >
        {t("重试")}
      </button>
    </div>
  );
  return (
    <div
      className="page providers-page notebook-page"
      ref={pageRef}
      onPointerDownCapture={(event) => {
        clickedText.current = readingBlock(event.nativeEvent.composedPath()[0]);
      }}
    >
      <header className="page-heading">
        <div>
          <h1>{t("本地笔记库")}</h1>
          <p>{t("在这里重读从划词结果中保存的内容。")}</p>
        </div>
      </header>
      <div className="notebook-controls">
        <label className="notebook-search">
          <Search size={17} aria-hidden />
          <input
            ref={searchInput}
            type="search"
            aria-keyshortcuts={mac ? "Meta+F" : "Control+F"}
            title={formatShortcut("CommandOrControl+F")}
            aria-label={t("搜索笔记")}
            placeholder={t("搜索原文、释义或结果")}
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            value={search}
            onBlur={() => setPendingAction(null)}
            onKeyDown={(event) => {
              if (isComposing(event.nativeEvent)) return;
              if (event.key === "Enter" && search.trim()) {
                event.preventDefault();
                if (listFailure === "list") setListFailure(null);
                setPendingAction("open");
              } else if (
                event.key === "ArrowDown" &&
                !event.ctrlKey &&
                !event.altKey &&
                !event.metaKey &&
                !event.shiftKey
              ) {
                event.preventDefault();
                if (listFailure === "list") setListFailure(null);
                setPendingAction("focus");
              }
            }}
            onChange={(e) => {
              setSearch(e.target.value);
              resetFilter();
            }}
          />
        </label>
        <select
          aria-label={t("筛选笔记本")}
          title={destinations.get(book)}
          value={book}
          onChange={(e) => {
            setBook(e.target.value);
            resetFilter();
          }}
        >
          <option value="">{t("全部笔记本")}</option>
          {Array.from(destinations, ([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>
      {missingNote && (
        <div className="alert note-read-notice" role="status">
          <span>{t("找不到这条笔记，可能已被删除。")}</span>
          <button
            className="icon-button"
            aria-label={t("关闭通知")}
            title={t("关闭通知")}
            onClick={() => {
              setMissingNote(false);
              focusControl(searchInput.current);
            }}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {(listFailure === "list" || listFailure?.edge === "last") &&
        failureNotice}
      {data &&
        (!listFailure || pageReady) &&
        (data.notes.length ? (
          <>
            <div className="notes-count" role="status">
              {t("共 {0} 条笔记", data.total)}
            </div>
            <div className="note-list" aria-busy={!pageReady}>
              {data.notes.map((n, index) => (
                <article
                  key={n.id}
                  data-open={selected === n.id}
                  aria-busy={
                    selected === n.id &&
                    note?.id !== n.id &&
                    failedNote !== n.id
                  }
                >
                  <button
                    className="note-row"
                    aria-expanded={selected === n.id}
                    onKeyDown={(event) => navigateRow(event, index)}
                    onClick={() => {
                      if (!pageReady) return;
                      reveal.current = selected === n.id ? null : "note";
                      setSelected(selected === n.id ? "" : n.id);
                    }}
                  >
                    <span className="note-mark">
                      <Bookmark size={17} />
                    </span>
                    <span className="note-identity">
                      <strong>{n.source}</strong>
                      <small>
                        {notebookLabel(n)} · {n.actionName}
                      </small>
                    </span>
                    <time>
                      {new Date(n.created).toLocaleDateString(
                        document.documentElement.lang,
                      )}
                    </time>
                    <ChevronDown size={15} />
                  </button>
                  {selected === n.id && failedNote === n.id && (
                    <div className="alert error note-read-notice" role="alert">
                      <span>{t("暂时无法读取这条笔记。")}</span>
                      <button
                        className="text-button"
                        onClick={() => {
                          reveal.current = "note";
                          setRetryRead((attempt) => attempt + 1);
                        }}
                      >
                        {t("重试")}
                      </button>
                    </div>
                  )}
                  {note?.id === n.id && selected === n.id && (
                    <div className="note-detail">
                      <div className="note-source-heading">
                        <h3>{t(note.excerpt ? "选中的原文" : "原文")}</h3>
                        <button
                          className="icon-button"
                          aria-label={t("复制原文")}
                          title={copiedSource ? t("已复制") : t("复制原文")}
                          disabled={!original}
                          onClick={() => void copy(original, "source")}
                        >
                          {copiedSource ? (
                            <Check size={14} />
                          ) : (
                            <Copy size={14} />
                          )}
                        </button>
                        {copyError === "source" && (
                          <small role="alert">{t("复制失败，请重试")}</small>
                        )}
                      </div>
                      <p className="note-source">{original}</p>
                      <h3>{t("保存的结果")}</h3>
                      {note.invalidOutput && (
                        <p className="alert" role="status">
                          {t("无法还原这条笔记的版式，已显示保存的原始结果。")}
                        </p>
                      )}
                      {note.invalidOutput ||
                      (note.actionId === "translate" &&
                        note.format === "markdown" &&
                        !note.outputView) ? (
                        <p className="rf-translation">{note.result}</p>
                      ) : (
                        <Result
                          source={note.source}
                          text={note.result}
                          format={note.format}
                          view={note.outputView}
                          targetLanguage={note.targetLanguage}
                          finished
                        />
                      )}
                      <SpeechNotice windowFooter />
                      <div className="note-provenance">
                        {[
                          note.sourceApp,
                          note.model,
                          new Date(note.created).toLocaleString(
                            document.documentElement.lang,
                          ),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                      {copyError === "result" && (
                        <p role="alert">{t("复制失败，请重试")}</p>
                      )}
                      <footer>
                        <button
                          className="secondary note-copy-result"
                          disabled={!output.trim()}
                          aria-keyshortcuts={
                            output.trim()
                              ? mac
                                ? "Meta+C"
                                : "Control+C"
                              : undefined
                          }
                          title={
                            t("复制结果") +
                            " · " +
                            formatShortcut("CommandOrControl+C")
                          }
                          onClick={() => void copy(output)}
                        >
                          {copiedResult ? (
                            <Check size={14} />
                          ) : (
                            <Copy size={14} />
                          )}{" "}
                          {copiedResult ? t("已复制") : t("复制结果")}
                        </button>
                        <span className="grow" />
                        <button
                          className="text-button danger"
                          aria-haspopup="dialog"
                          onClick={() =>
                            setConfirming({
                              ...n,
                              notebook: notebookLabel(n),
                              source: noteDeletePreview(note),
                            })
                          }
                        >
                          <Trash2 size={14} />
                          {t("删除笔记")}
                        </button>
                      </footer>
                    </div>
                  )}
                </article>
              ))}
            </div>
            {data.total > NOTE_PAGE_SIZE && (
              <div className="notes-pagination">
                <button
                  className="icon-button"
                  disabled={!data.offset || !pageReady}
                  aria-label={t("上一页")}
                  onClick={() => changePage(data.offset - NOTE_PAGE_SIZE)}
                >
                  <ChevronLeft size={16} />
                </button>
                <span>
                  {Math.floor(data.offset / NOTE_PAGE_SIZE) + 1} /{" "}
                  {Math.ceil(data.total / NOTE_PAGE_SIZE)}
                </span>
                <button
                  className="icon-button"
                  aria-label={t("下一页")}
                  disabled={
                    !pageReady || data.offset + NOTE_PAGE_SIZE >= data.total
                  }
                  onClick={() => changePage(data.offset + NOTE_PAGE_SIZE)}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
            {listFailure &&
              listFailure !== "list" &&
              listFailure.edge === "page" &&
              failureNotice}
          </>
        ) : (
          <div className="notes-empty" role="status">
            <span>
              {search || book ? <Search size={27} /> : <LibraryBig size={30} />}
            </span>
            <h2>
              {search || book ? t("没有匹配的笔记") : t("还没有保存的笔记")}
            </h2>
            <p>
              {search || book
                ? t("试试其他关键词或笔记本。")
                : t("划选文字，运行指令后，点击结果旁的书签即可保存。")}
            </p>
          </div>
        ))}
      {confirming && (
        <DeleteNoteDialog
          note={confirming}
          close={() => setConfirming(null)}
          deleted={() => {
            if (data)
              reveal.current = {
                deleted: confirming.id,
                position:
                  data.offset +
                  data.notes.findIndex((n) => n.id === confirming.id),
              };
            setConfirming(null);
            setSelected("");
          }}
        />
      )}
      {(copied?.target === "shortcut" || copyError === "shortcut") && (
        <NoteCopyNotice failed={copyError === "shortcut"} dismiss={resetCopy} />
      )}
    </div>
  );
}

function NoteCopyNotice({
  failed,
  dismiss,
}: {
  failed: boolean;
  dismiss: () => void;
}) {
  const shell = document.querySelector(".settings-shell");
  return (
    shell &&
    createPortal(
      failed ? (
        <ReadingNotice onDismiss={dismiss}>
          {t("复制失败，请重试")}
        </ReadingNotice>
      ) : (
        <div className="reading-notice note-copy-success" role="status">
          <Check size={14} /> {t("已复制结果")}
        </div>
      ),
      shell,
    )
  );
}

function DeleteNoteDialog({
  note,
  close,
  deleted,
}: {
  note: NoteSummary;
  close: () => void;
  deleted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function remove() {
    setBusy(true);
    setError("");
    try {
      await window.readfinch.call("noteDelete", { id: note.id });
      deleted();
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  }
  return (
    <ActionDialog title={t("删除笔记？")} close={() => !busy && close()}>
      <div className="note-delete-preview">
        <div dir="auto">{note.source}</div>
        <small>
          <span title={note.actionName}>{note.actionName}</span>
          <time>
            {new Date(note.created).toLocaleString(
              document.documentElement.lang,
            )}
          </time>
        </small>
      </div>
      <p className="note-delete-warning">
        {t("将从「{0}」中删除这条笔记，删除后无法撤销。", note.notebook)}
      </p>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      <footer>
        <button className="secondary" disabled={busy} onClick={close}>
          {t("取消")}
        </button>
        <button
          className="secondary danger"
          disabled={busy}
          onClick={(event) => {
            if (event.detail <= 1) void remove();
          }}
        >
          {t("确认删除")}
        </button>
      </footer>
    </ActionDialog>
  );
}
