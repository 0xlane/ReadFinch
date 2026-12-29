import {
  Fragment,
  type PointerEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  annotationSegments,
  locateAnnotations,
  locateHead,
} from "../shared/annotations";
import { SpeechButton } from "./SpeechButton";
import { isComposing } from "./keyboard";
import { t } from "../shared/i18n";
import {
  isSentenceClause,
  isSentenceModifier,
  sentenceDetails,
  sentenceRole,
  sentenceRoleCode,
} from "../shared/sentence-labels";

// Highlight across annotation boundaries without splitting words into more
// Tab stops or replacing text nodes underneath an existing selection.
function highlightHead(
  paragraph: HTMLElement,
  { start, end }: { start: number; end: number },
) {
  const nodes = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
  const range = new Range();
  let offset = 0;
  while (nodes.nextNode()) {
    const node = nodes.currentNode as Text;
    if (start >= offset && start < offset + node.length)
      range.setStart(node, start - offset);
    if (end <= offset + node.length) {
      range.setEnd(node, end - offset);
      break;
    }
    offset += node.length;
  }
  const key = "rf-sentence-head";
  const highlight = CSS.highlights.get(key) ?? new Highlight();
  highlight.priority = -1; // Find results remain visible above this hint.
  highlight.add(range);
  CSS.highlights.set(key, highlight);
  return () => {
    highlight.delete(range);
    if (!highlight.size) CSS.highlights.delete(key);
  };
}

export function SentenceResult({
  source,
  marks,
}: {
  source: string;
  marks: string;
}) {
  const [current, setCurrent] = useState<number>();
  const [skeleton, setSkeleton] = useState(false),
    [chunks, setChunks] = useState(false);
  const focusTarget = useRef<HTMLSpanElement>(null);
  const focusAfterMove = useRef(false);
  useLayoutEffect(() => {
    if (!focusAfterMove.current) return;
    focusAfterMove.current = false;
    focusTarget.current?.focus({ preventScroll: true });
    focusTarget.current?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  });
  const ranges = useMemo(
    () => locateAnnotations(source, marks),
    [source, marks],
  );
  if (!ranges.length) return <p className="sentence-original">{source}</p>;
  const modifiers = ranges.filter(isSentenceModifier);
  const collapsed = modifiers.filter(
    (r) =>
      !modifiers.some(
        (other) =>
          other !== r &&
          other.start <= r.start &&
          other.end >= r.end &&
          other.text.length > r.text.length,
      ),
  );
  // Keep the full index while folded so reopening can restore the reader's
  // place. The inspector and its navigation only count visible annotations.
  const parts = annotationSegments(source, ranges).map((part) => ({
    ...part,
    fold: collapsed.find((r) => r.start <= part.start && r.end > part.start),
  }));
  const kept = parts.filter((part) => !part.fold && part.text.trim());
  // Keep model indices stable as annotations stream in. Only the navigation
  // order follows the text, with a clause before the words that open it.
  const all = ranges
    .map((_, i) => i)
    .sort(
      (a, b) =>
        ranges[a].start - ranges[b].start || ranges[b].end - ranges[a].end,
    );
  const main = all.filter((i) =>
    kept.some(
      (part) => part.start >= ranges[i].start && part.end <= ranges[i].end,
    ),
  );
  const canFold = main.length > 0 && main.length < all.length;
  const folded = skeleton && canFold;
  const visible = folded ? main : all;
  const clauses = folded ? [] : all.filter((i) => isSentenceClause(ranges[i]));
  const active = current ?? all[0];
  let index = visible.indexOf(active);
  if (index < 0) {
    const start = ranges[active]?.start ?? 0;
    index = Math.max(
      0,
      visible.findLastIndex((i) => ranges[i].start <= start),
    );
  }
  const selected = ranges[visible[index]];
  const details = sentenceDetails(selected);
  const head = !folded && locateHead(source, selected);
  const selectedParts = parts.filter(
    (part) => part.start >= selected.start && part.end <= selected.end,
  );
  // A noun phrase can include a folded relative clause. Keep its spoken
  // label and the inspector in sync with what remains in the sentence.
  const quote = folded
    ? selectedParts
        .map((part, i) =>
          part.fold ? (selectedParts[i - 1]?.fold ? "" : "…") : part.text,
        )
        .join("")
    : selected.text;
  // Outer clauses can share their first word with a nested annotation.
  // Give only the first visible part of the current annotation a Tab stop.
  const anchor = selectedParts.find(
    (part) => !(folded && part.fold) && part.text.trim(),
  );
  function move(to: number, focus = false) {
    if (to === index || to < 0 || to >= visible.length) return;
    focusAfterMove.current = focus;
    setCurrent(visible[to]);
  }
  function inspect(i: number) {
    return {
      onClick: () => setCurrent(i),
      onPointerMove(event: PointerEvent<HTMLElement>) {
        // Unfolding can put a word underneath a stationary pointer.
        if (
          !event.buttons &&
          (event.movementX || event.movementY) &&
          current !== i
        )
          setCurrent(i);
      },
    };
  }
  const breaks = new Set(
    ranges
      .filter(
        (r) =>
          r.start > 0 &&
          !ranges.some((other) => other.start < r.start && other.end > r.start),
      )
      .map((r) => r.start),
  );
  return (
    <div
      className="sentence-analysis"
      onKeyDown={(event) => {
        const el = event.target;
        if (
          !(el instanceof HTMLElement) ||
          !el.matches(".sentence-fragment, .sentence-clause, .sentence-step") ||
          event.defaultPrevented ||
          event.ctrlKey ||
          event.altKey ||
          event.metaKey ||
          event.shiftKey ||
          isComposing(event.nativeEvent)
        )
          return;
        const target =
          event.key === "ArrowLeft"
            ? index - 1
            : event.key === "ArrowRight"
              ? index + 1
              : event.key === "Home"
                ? 0
                : event.key === "End"
                  ? visible.length - 1
                  : undefined;
        if (target === undefined) return;
        event.preventDefault();
        move(target, !el.classList.contains("sentence-step"));
      }}
    >
      <div className="sentence-modes">
        <button
          type="button"
          disabled={!canFold}
          aria-pressed={folded}
          onClick={() => setSkeleton(!skeleton)}
        >
          {t("只看主干")}
        </button>
        <button
          type="button"
          disabled={!breaks.size}
          aria-pressed={chunks}
          onClick={() => setChunks(!chunks)}
        >
          {t("断句")}
        </button>
      </div>
      <p
        className="sentence-original"
        ref={(node) => {
          if (node && head) return highlightHead(node, head);
        }}
      >
        {parts.map((part) => {
          const hidden = folded && part.fold;
          if (hidden)
            return part.start === hidden.start ? (
              <button
                key={part.start}
                className="clause-fold"
                title={hidden.text}
                aria-label={t("展开{0}", sentenceRole(hidden))}
                onClick={() => {
                  focusAfterMove.current = true;
                  setSkeleton(false);
                  setCurrent(ranges.indexOf(hidden));
                }}
              >
                {isSentenceClause(hidden) ? sentenceRole(hidden) + " …" : "…"}
              </button>
            ) : null;
          if (part.index < 0) return part.text;
          const within = clauses.filter(
            (i) => ranges[i].start <= part.start && ranges[i].end >= part.end,
          );
          const marking = {
            "data-depth": within.length || undefined,
            "data-selected":
              part.start >= selected.start && part.end <= selected.end,
          };
          return (
            <Fragment key={part.start}>
              {chunks && breaks.has(part.start) && (
                <span className="sentence-break" aria-hidden="true" />
              )}
              {/* A clause may be wholly covered by its inner words. Give it a
                  direct target without adding any text to the source range. */}
              {within.map((i) => {
                const clause = ranges[i];
                if (clause.start !== part.start) return null;
                const label = sentenceRole(clause);
                return (
                  <button
                    key={i}
                    type="button"
                    className="sentence-clause"
                    data-label={label}
                    aria-label={label + " · " + clause.text}
                    aria-pressed={visible[index] === i}
                    tabIndex={-1}
                    {...inspect(i)}
                  />
                );
              })}
              {!part.text.trim() ? (
                <span {...marking}>{part.text}</span>
              ) : (
                <span
                  role="button"
                  tabIndex={part === anchor ? 0 : -1}
                  ref={part === anchor ? focusTarget : undefined}
                  aria-keyshortcuts="ArrowLeft ArrowRight Home End"
                  aria-description={t("使用左右方向键浏览标注")}
                  className="sentence-fragment"
                  data-role={sentenceRoleCode(ranges[part.index])}
                  {...marking}
                  aria-label={[
                    part === anchor ? quote : part.text,
                    sentenceRole(
                      part === anchor ? selected : ranges[part.index],
                    ),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  {...inspect(part.index)}
                  onKeyDown={(e) => {
                    if (
                      (e.key === "Enter" || e.key === " ") &&
                      !e.ctrlKey &&
                      !e.metaKey &&
                      !e.altKey &&
                      !e.shiftKey &&
                      !isComposing(e.nativeEvent)
                    ) {
                      e.preventDefault();
                      setCurrent(part === anchor ? visible[index] : part.index);
                    }
                  }}
                >
                  {part.text}
                </span>
              )}
            </Fragment>
          );
        })}
      </p>
      <section className="sentence-inspector" aria-label={t("句子成分")}>
        <div className="sentence-inspector-heading">
          <strong data-role={sentenceRoleCode(selected)}>
            {sentenceRole(selected)}
          </strong>
          <div className="sentence-nav">
            <SpeechButton text={source} label={t("朗读原句")} size={15} />
            <button
              type="button"
              className="sentence-step"
              aria-label={t("上一处标注")}
              aria-disabled={index === 0}
              tabIndex={index === 0 ? -1 : 0}
              title={t("上一处标注") + " (←)"}
              onClick={() => move(index - 1)}
            >
              <ChevronLeft size={15} />
            </button>
            <small title={t("使用左右方向键浏览标注")}>
              {index + 1} / {visible.length}
            </small>
            <button
              type="button"
              className="sentence-step"
              aria-label={t("下一处标注")}
              aria-disabled={index === visible.length - 1}
              tabIndex={index === visible.length - 1 ? -1 : 0}
              title={t("下一处标注") + " (→)"}
              onClick={() => move(index + 1)}
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
        <div className="sentence-detail" aria-live="polite">
          <div className="sentence-facts">
            <span className="sentence-quote">{quote}</span>
            {details.form && <small>{details.form}</small>}
            {details.head && <small>{details.head}</small>}
            {details.obstacle && (
              <small className="sentence-obstacle">{details.obstacle}</small>
            )}
          </div>
          {details.restore && <p>{details.restore}</p>}
          {selected.note && <p>{selected.note}</p>}
        </div>
      </section>
    </div>
  );
}
