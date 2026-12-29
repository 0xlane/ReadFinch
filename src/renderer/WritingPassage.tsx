import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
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
  const item = ranges.find((mark) => mark.start === active);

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

  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const mark of ranges) {
    if (mark.start < cursor) continue;
    parts.push(source.slice(cursor, mark.start));
    parts.push(
      <span
        key={mark.start}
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
        aria-describedby={mark === item ? id : undefined}
        ref={mark === item ? anchor : undefined}
        onPointerEnter={(event) => {
          if (!event.buttons) setActive(mark.start);
        }}
        onPointerLeave={leave}
        onFocus={() => setActive(mark.start)}
        onClick={() => setActive(mark.start)}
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
            setActive(mark.start);
          }
        }}
        onBlur={() => {
          if (mark === item) setActive(undefined);
        }}
      >
        {mark.text}
      </span>,
    );
    cursor = mark.end;
  }
  parts.push(source.slice(cursor));
  return (
    <>
      <div className="writing-marked">{parts}</div>
      {item && (
        <div
          id={id}
          ref={tip}
          popover="manual"
          className="annotation-tip"
          role="tooltip"
          onPointerLeave={leave}
        >
          <strong>{writingLabel(item) || t("修改建议")}</strong>
          {!hideFixes && item.note && <span>{item.note}</span>}
          {!hideFixes && <WritingFix item={item} />}
        </div>
      )}
    </>
  );
}
