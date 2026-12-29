import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent,
} from "react";
import {
  annotationSegments,
  writingLabel,
  type Annotation,
  type locateAnnotations,
} from "../shared/annotations";
import { t } from "../shared/i18n";
import { printedText, spaceLabel } from "../shared/writing-format";
import { isComposing } from "./keyboard";

export function WritingFix({
  item,
  inline = false,
}: {
  item: Annotation;
  inline?: boolean;
}) {
  const { replacement, text, tier } = item;
  // Models sometimes leave a blank fix for praise. Only corrections use
  // an empty replacement to mean the author should remove the phrase.
  if (
    replacement === undefined ||
    printedText(replacement) === printedText(text) ||
    (tier === "good" && !replacement.trim())
  )
    return null;
  return (
    <>
      {inline && " → "}
      <b>{spaceLabel(replacement) ?? (replacement || t("删掉"))}</b>
    </>
  );
}

export function WritingPassage({
  source,
  ranges,
  hideFixes,
}: {
  source: string;
  ranges: ReturnType<typeof locateAnnotations>;
  hideFixes: boolean;
}) {
  const id = useId();
  const tip = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const [active, setActive] = useState<number>();
  const [cursor, setCursor] = useState<number>();
  // A sentence-level suggestion may surround a more specific correction.
  // Start with the shortest applicable quote and keep every enclosing note.
  const { marks, parts } = useMemo(() => {
    const priority = ({ tier }: Annotation) =>
      tier === "error" ? 0 : tier === "good" ? 2 : 1;
    const marks = [...ranges].sort(
      (a, b) => a.text.length - b.text.length || priority(a) - priority(b),
    );
    return { marks, parts: annotationSegments(source, marks) };
  }, [source, ranges]);
  const words = parts.filter((part) => part.index >= 0 && part.text.trim());
  const selected = words.find((part) => part.start === active);
  // Hovering another correction shouldn't move the reader's Tab stop.
  const current = words.find((part) => part.start === cursor) ?? words[0];
  const hints = selected
    ? marks.filter(
        (mark) => mark.start <= selected.start && mark.end >= selected.end,
      )
    : [];
  // Keying by the active word resets scrolling and the last CSS anchor
  // position on page jumps. A streamed card can also move its React slot. A
  // detached popover automatically closes, even if focus returns to the word.
  useLayoutEffect(() => {
    const node = tip.current;
    if (node?.isConnected && !node.matches(":popover-open")) node.showPopover();
  });
  useLayoutEffect(() => {
    if (active === undefined) return;
    const close = () => setActive(undefined);
    function key(event: KeyboardEvent) {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !isComposing(event)
      ) {
        event.preventDefault();
        if (tip.current?.matches(":focus-within"))
          anchor.current?.focus({ preventScroll: true });
        close();
      }
    }
    document.addEventListener("keydown", key);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("keydown", key);
      window.removeEventListener("blur", close);
    };
  }, [active]);

  function leave(event: PointerEvent) {
    // Scrolling a focused word into view can move both it and its tooltip
    // out from under a stationary pointer. Keep the keyboard hint open.
    if (
      anchor.current?.matches(":focus-visible") ||
      tip.current?.matches(":focus-within")
    )
      return;
    const next = event.relatedTarget;
    if (
      next instanceof Node &&
      (tip.current?.contains(next) || anchor.current?.contains(next))
    )
      return;
    setActive(undefined);
  }

  function navigate(event: ReactKeyboardEvent<HTMLSpanElement>, start: number) {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      isComposing(event.nativeEvent)
    )
      return;
    const word = event.currentTarget;
    const key = event.key;
    if (key === "Enter" || key === " ") {
      event.preventDefault();
      setActive(start);
      return;
    }
    if (
      key === "ArrowUp" ||
      key === "ArrowDown" ||
      key === "PageUp" ||
      key === "PageDown"
    ) {
      const node = tip.current;
      if (active !== start || !node || node.scrollHeight <= node.clientHeight)
        return;
      event.preventDefault();
      const step = key.startsWith("Page") ? node.clientHeight * 0.85 : 40;
      node.scrollTop += key.endsWith("Down") ? step : -step;
      return;
    }
    // All other parts of the passage are text nodes, including the
    // whitespace between two adjacent annotations.
    const target =
      key === "ArrowLeft"
        ? word.previousElementSibling
        : key === "ArrowRight"
          ? word.nextElementSibling
          : key === "Home"
            ? word.parentElement?.firstElementChild
            : key === "End"
              ? word.parentElement?.lastElementChild
              : undefined;
    if (target === undefined) return;
    event.preventDefault();
    if (target instanceof HTMLElement) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }

  const passage = parts.map((part) => {
    if (part.index < 0 || !part.text.trim()) return part.text;
    const mark = marks[part.index];
    return (
      <span
        key={part.start}
        role="button"
        tabIndex={part === current ? 0 : -1}
        aria-keyshortcuts="ArrowLeft ArrowRight Home End"
        aria-description={t("使用左右方向键浏览标注")}
        className={
          "writing-annotation " +
          (mark.tier === "good"
            ? "good"
            : mark.tier === "error"
              ? "error"
              : "awkward")
        }
        aria-describedby={part === selected ? id : undefined}
        ref={part === selected ? anchor : undefined}
        onPointerMove={(event) => {
          // Passing another phrase on the way to copy a hint shouldn't
          // replace a focused note or discard its text selection.
          if (
            !event.buttons &&
            part !== selected &&
            !tip.current?.matches(":focus-within")
          )
            setActive(part.start);
        }}
        onPointerLeave={leave}
        onFocus={() => {
          setCursor(part.start);
          setActive(part.start);
        }}
        onClick={() => setActive(part.start)}
        onKeyDown={(event) => navigate(event, part.start)}
        onBlur={(event) => {
          // Clicking or selecting the note transfers focus to its scroll area.
          if (part === selected && !tip.current?.contains(event.relatedTarget))
            setActive(undefined);
        }}
      >
        {part.text}
      </span>
    );
  });
  return (
    <>
      <div className="writing-marked">{passage}</div>
      {/* Explicitly skip the scrollable tooltip in Chromium's Tab order.
          Its trigger handles scrolling without losing keyboard focus. */}
      {!!hints.length && (
        <div
          key={active}
          id={id}
          ref={tip}
          popover="manual"
          className="annotation-tip"
          role="tooltip"
          tabIndex={-1}
          onPointerLeave={leave}
          onBlur={(event) => {
            if (event.relatedTarget !== anchor.current) setActive(undefined);
          }}
        >
          {hints.map((item, index) => (
            <div className="writing-hint" key={index}>
              <strong>{writingLabel(item) || t("修改建议")}</strong>
              {hints.length > 1 && <small>{item.text}</small>}
              {!hideFixes && item.note && <span>{item.note}</span>}
              {!hideFixes && <WritingFix item={item} />}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
