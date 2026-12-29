import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import {
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { t } from "../shared/i18n";
import { isComposing, selectedReadingRange } from "./keyboard";
import { findMatches, revealMatch } from "./result-find";
import "./result-find.css";

const limit = 256;

export function ResultFind({
  area,
  mac,
}: {
  area: RefObject<HTMLElement | null>;
  mac: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const [matches, setMatches] = useState<ReturnType<typeof findMatches> | null>(
    null,
  );
  const shouldReveal = useRef(true);
  const [search, setSearch] = useState<{
    query: string;
    selection?: StaticRange | null;
  } | null>(null);
  const query = search?.query ?? null;
  const [position, setPosition] = useState(0);
  const count = matches?.count ?? 0;
  const open = query !== null;

  function close() {
    setSearch(null);
    previous.current?.focus({ preventScroll: true });
    previous.current = null;
  }
  function move(step: number) {
    if (!matches || !count || !area.current) return;
    if (count === 1) revealMatch(matches.range(0), area.current);
    else {
      shouldReveal.current = true;
      setPosition((n) => (n + count + step) % count);
    }
    input.current?.focus({ preventScroll: true });
  }
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const find =
      !event.shiftKey &&
      event.key.toLowerCase() === "f" &&
      (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);
    if (
      (!find && !open) ||
      event.defaultPrevented ||
      event.altKey ||
      isComposing(event) ||
      document.querySelector("dialog[open], select:open")
    )
      return;
    if (find) {
      event.preventDefault();
      const selection = document.getSelection();
      const tree = selection?.anchorNode?.getRootNode();
      const anchor =
        tree instanceof ShadowRoot ? tree.host : selection?.anchorNode;
      const term =
        selection && anchor && area.current?.contains(anchor)
          ? selection.toString().trim()
          : "";
      if (!open && document.activeElement instanceof HTMLElement)
        previous.current = document.activeElement;
      if (term && term.length <= limit && !/[\r\n]/.test(term))
        setSearch({ query: term, selection: selectedReadingRange(selection) });
      else if (!open) setSearch({ query: "" });
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    } else if (open && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (
      open &&
      (event.key === "F3" ||
        (event.key === "Enter" && event.target === input.current))
    ) {
      event.preventDefault();
      move(event.shiftKey ? -1 : 1);
    }
  });
  // The first painted answer must already accept the Find shortcut.
  useLayoutEffect(() => {
    function key(event: KeyboardEvent) {
      onKey(event);
    }
    window.addEventListener("keydown", key, true);
    const off = window.readfinch.on("hidden", () => setSearch(null));
    return () => {
      off();
      window.removeEventListener("keydown", key, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (!open) return;
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [open]);

  useLayoutEffect(() => {
    const root = area.current;
    shouldReveal.current = true;
    if (!root || !query?.trim()) {
      setPosition(0);
      setMatches(null);
      return;
    }
    if (search?.selection) input.current?.select();
    let timer = 0;
    const observer = new MutationObserver(() => {
      if (!timer) timer = window.setTimeout(update, 100);
    });
    const update = (initial = false) => {
      timer = 0;
      observer.disconnect();
      const found = findMatches(root, query);
      setMatches(found);
      if (initial) setPosition(found.selectedIndex(search?.selection));
      else
        setPosition((index) => Math.min(index, Math.max(0, found.count - 1)));
      const highlight = new Highlight();
      // Common single characters can occur hundreds of thousands of times.
      if (found.count <= 1000)
        for (let i = 0; i < found.count; i++) highlight.add(found.range(i));
      CSS.highlights.set("rf-match", highlight);
      const options = {
        childList: true,
        characterData: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["open", "hidden", "aria-hidden"],
      };
      for (const tree of [root, ...found.shadows])
        observer.observe(tree, options);
    };
    update(true);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      CSS.highlights.delete("rf-match");
      CSS.highlights.delete("rf-current");
    };
  }, [area, query, search]);
  useLayoutEffect(() => {
    if (!area.current || !matches || !count || position >= count) {
      shouldReveal.current = true;
      CSS.highlights.delete("rf-current");
      return;
    }
    const match = matches.range(position);
    const current = new Highlight(match);
    current.priority = 1;
    CSS.highlights.set("rf-current", current);
    // Rebuilding the highlights during streaming must not yank the reader
    // back to a match they have intentionally scrolled past.
    if (shouldReveal.current) revealMatch(match, area.current);
    shouldReveal.current = false;
  }, [area, position, matches, count]);

  if (!open) return null;
  return (
    <div role="search" className="result-find">
      <Search size={15} aria-hidden="true" />
      <input
        ref={input}
        type="search"
        aria-label={t("在结果中查找")}
        placeholder={t("在结果中查找")}
        aria-keyshortcuts={mac ? "Meta+F" : "Control+F"}
        maxLength={limit}
        value={query}
        onChange={(e) => setSearch({ query: e.currentTarget.value })}
      />
      <span role="status" aria-live="polite">
        {query.trim() && (count ? position + 1 + " / " + count : t("无匹配"))}
      </span>
      <button
        className="icon-button"
        title={t("上一处匹配")}
        aria-label={t("上一处匹配")}
        disabled={!count}
        onClick={() => move(-1)}
      >
        <ChevronUp size={16} />
      </button>
      <button
        className="icon-button"
        title={t("下一处匹配")}
        aria-label={t("下一处匹配")}
        disabled={!count}
        onClick={() => move(1)}
      >
        <ChevronDown size={16} />
      </button>
      <button
        className="icon-button"
        title={t("关闭查找")}
        aria-label={t("关闭查找")}
        onClick={close}
      >
        <X size={16} />
      </button>
    </div>
  );
}
