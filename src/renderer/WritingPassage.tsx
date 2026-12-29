import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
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
  const selected = parts.find(
    (part) => part.start === active && part.index >= 0,
  );
  const hints = selected
    ? marks.filter(
        (mark) => mark.start <= selected.start && mark.end >= selected.end,
      )
    : [];
  useLayoutEffect(() => {
    if (tip.current) tip.current.scrollTop = 0;
  }, [active]);

  // A streamed card can move its React slot into a new shadow tree. A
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
    const next = event.relatedTarget;
    if (
      next instanceof Node &&
      (tip.current?.contains(next) || anchor.current?.contains(next))
    )
      return;
    setActive(undefined);
  }

  const passage = parts.map((part) => {
    if (part.index < 0 || !part.text.trim()) return part.text;
    const mark = marks[part.index];
    return (
      <span
        key={part.start}
        role="button"
        tabIndex={0}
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
        onPointerEnter={(event) => {
          if (!event.buttons) setActive(part.start);
        }}
        onPointerLeave={leave}
        onFocus={() => setActive(part.start)}
        onClick={() => setActive(part.start)}
        onKeyDown={(event) => {
          if (
            (event.key === "Enter" || event.key === " ") &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !event.shiftKey &&
            !isComposing(event.nativeEvent)
          ) {
            event.preventDefault();
            setActive(part.start);
          }
        }}
        onBlur={() => {
          if (part === selected) setActive(undefined);
        }}
      >
        {part.text}
      </span>
    );
  });
  return (
    <>
      <div className="writing-marked">{passage}</div>
      {!!hints.length && (
        <div
          id={id}
          ref={tip}
          popover="manual"
          className="annotation-tip"
          role="tooltip"
          onPointerLeave={leave}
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
