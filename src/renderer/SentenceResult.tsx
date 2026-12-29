import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { annotationSegments, locateAnnotations } from "../shared/annotations";
import { SpeechButton } from "./SpeechButton";
import { t } from "../shared/i18n";
import {
  isSentenceClause,
  isSentenceModifier,
  sentenceDetails,
  sentenceRole,
} from "../shared/sentence-labels";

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
  const ranges = locateAnnotations(source, marks);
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
    <div className="sentence-analysis">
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
      <p className="sentence-original">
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
                  setSkeleton(false);
                  setCurrent(ranges.indexOf(hidden));
                }}
              >
                {isSentenceClause(hidden) ? sentenceRole(hidden) + " …" : "…"}
              </button>
            ) : null;
          return part.index < 0 || !part.text.trim() ? (
            part.text
          ) : (
            <span
              key={part.start}
              role="button"
              tabIndex={0}
              className="sentence-fragment"
              data-role={ranges[part.index].type}
              data-break={chunks && breaks.has(part.start)}
              data-selected={
                part.start >= selected.start && part.end <= selected.end
              }
              aria-label={[part.text, sentenceRole(ranges[part.index])]
                .filter(Boolean)
                .join(" · ")}
              onPointerMove={(event) => {
                // Expanding a clause can put its first word under a still
                // pointer. Keep the whole clause selected until the user moves.
                if (
                  !event.buttons &&
                  (event.movementX || event.movementY) &&
                  current !== part.index
                )
                  setCurrent(part.index);
              }}
              onFocus={() => setCurrent(part.index)}
              onClick={() => setCurrent(part.index)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setCurrent(part.index);
                }
              }}
            >
              {part.text}
            </span>
          );
        })}
      </p>
      <section className="sentence-inspector" aria-label={t("句子成分")}>
        <div className="sentence-inspector-heading">
          <strong>{sentenceRole(selected)}</strong>
          <div className="sentence-nav">
            <SpeechButton text={source} label={t("朗读原句")} size={15} />
            <button
              type="button"
              aria-label={t("上一处标注")}
              disabled={index === 0}
              onClick={() => setCurrent(visible[index - 1])}
            >
              <ChevronLeft size={15} />
            </button>
            <small>
              {index + 1} / {visible.length}
            </small>
            <button
              type="button"
              aria-label={t("下一处标注")}
              disabled={index === visible.length - 1}
              onClick={() => setCurrent(visible[index + 1])}
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
        <div className="sentence-detail" aria-live="polite">
          <div className="sentence-facts">
            <span className="sentence-quote">{selected.text}</span>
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
