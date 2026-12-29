import { useMemo, useState } from "react";
import { Check, Copy } from "lucide-react";
import { diffLines, diffWordsWithSpace } from "diff";
import { locateAnnotations, writingLabel } from "../shared/annotations";
import { revisionText } from "../shared/result-text";
import { t } from "../shared/i18n";
import { useCopyFeedback } from "./useCopyFeedback";
import { WritingFix, WritingPassage } from "./WritingPassage";
const string = (value: unknown) => (typeof value === "string" ? value : "");
export function WritingResult({
  data,
  source,
  pending = false,
}: {
  data: Record<string, unknown>;
  source: string;
  pending?: boolean;
}) {
  const [showAnalysis, setShowAnalysis] = useState(true);
  const [showDiff, setShowDiff] = useState(false);
  const [studyMode, setStudyMode] = useState(false);
  const [showImproved, setShowImproved] = useState(true);
  const revision = revisionText(data.revision || data.improved);
  const unchanged = !pending && !!revision && revision === source;
  const { copy, copied, copyError } = useCopyFeedback(revision);
  const comparison = useMemo(() => {
    // The unwritten tail of a stream is not a deletion. Wait for the full
    // revision before doing a word comparison on the renderer thread.
    if (pending || !revision || source === revision) return;
    const words = diffWordsWithSpace(source, revision, {
      timeout: 25,
      maxEditLength: 1000,
    });
    if (words) return { parts: words, byLine: false };
    // A large rewrite can exceed the word budget. Only show a coarser
    // comparison when the two versions share some meaningful context.
    if (!source.includes("\n") && !revision.includes("\n")) return;
    const lines = diffLines(source, revision, {
      timeout: 10,
      maxEditLength: 500,
    });
    if (
      lines?.some((part) => !part.added && !part.removed && part.value.trim())
    )
      return { parts: lines, byLine: true };
  }, [source, revision, pending]);
  const revisedParts = comparison?.byLine ? undefined : comparison?.parts;
  const summary = string(data.explanation || data.summary);
  const ranges = useMemo(
    () =>
      locateAnnotations(source, data.annotations).sort(
        (a, b) => a.start - b.start,
      ),
    [source, data.annotations],
  );
  const canPractice = !unchanged || ranges.some((mark) => mark.tier !== "good");
  const hideFixes = canPractice && studyMode;
  const waiting = (
    <div className="writing-pending" role="status" aria-label={t("正在生成")} />
  );
  if (pending && !data.setting && !data.annotations && !revision && !summary)
    return waiting;
  return (
    <div className="writing rf-writing">
      <WritingPassage source={source} ranges={ranges} hideFixes={hideFixes} />
      {(!!data.setting || summary) && (
        <p className="writing-context">
          {!!data.setting && (
            <span className="writing-setting">{string(data.setting)}</span>
          )}
          {summary && <span className="writing-summary">{summary}</span>}
        </p>
      )}
      {canPractice && (
        <div className="writing-switches">
          <button
            aria-pressed={hideFixes}
            onClick={() => setStudyMode(!studyMode)}
          >
            {hideFixes ? t("显示答案") : t("藏答案")}
          </button>
          <span className="grow" />
          {(["error", "awkward", "good"] as const).map((tier, index) => {
            const count = ranges.filter(
              (item) => (item.tier || "awkward") === tier,
            ).length;
            return count ? (
              <span className={tier} key={tier}>
                {t(["错误", "欠妥", "亮点"][index])} {count}
              </span>
            ) : null;
          })}
        </div>
      )}
      {hideFixes && (
        <p className="microcopy">{t("先自己想想怎么改，再看答案。")}</p>
      )}
      {!hideFixes && (
        <>
          {revision ? (
            <section className="writing-revision">
              <header>
                {unchanged ? (
                  <span className="writing-show">
                    {t("改后版本与原文相同")}
                  </span>
                ) : (
                  <button
                    className="writing-show"
                    aria-expanded={showImproved}
                    onClick={() => setShowImproved(!showImproved)}
                  >
                    {showImproved ? t("改后") : t("显示改后版本")}
                  </button>
                )}
                <button
                  aria-label={copied ? t("已复制") : t("复制结果")}
                  disabled={pending}
                  onClick={() => void copy(revision)}
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                </button>
              </header>
              {showImproved && !unchanged && (
                <p className="revision">
                  {revisedParts?.map((part, index) =>
                    part.removed ? null : part.added ? (
                      <mark key={index}>{part.value}</mark>
                    ) : (
                      <span key={index}>{part.value}</span>
                    ),
                  ) ?? revision}
                </p>
              )}
              {copyError && (
                <small role="status">{t("复制失败，请重试")}</small>
              )}
            </section>
          ) : pending ? (
            waiting
          ) : null}
          {!!ranges.length && (
            <details
              className="writing-analysis"
              open={showAnalysis}
              onToggle={(event) => setShowAnalysis(event.currentTarget.open)}
            >
              <summary>
                {t("修改分析")} <small>{ranges.length}</small>
              </summary>
              <ol>
                {ranges.map((item, index) => (
                  <li key={item.start + "-" + index}>
                    <div>
                      <strong>{item.text}</strong>
                      <WritingFix item={item} inline />
                    </div>
                    {(item.tag || item.type) && (
                      <small>{writingLabel(item)}</small>
                    )}
                    {item.note && <p>{item.note}</p>}
                  </li>
                ))}
              </ol>
            </details>
          )}
          {comparison ? (
            <details
              open={showDiff}
              onToggle={(e) => setShowDiff(e.currentTarget.open)}
            >
              <summary>
                {t(comparison.byLine ? "按段落查看修改对比" : "查看修改对比")}
              </summary>
              <div className="diff" data-lines={comparison.byLine}>
                {showDiff &&
                  comparison.parts.map((part, index) =>
                    part.added ? (
                      <ins key={index}>{part.value}</ins>
                    ) : part.removed ? (
                      <del key={index}>{part.value}</del>
                    ) : (
                      <span key={index}>{part.value}</span>
                    ),
                  )}
              </div>
            </details>
          ) : !pending && revision && !unchanged ? (
            <small className="writing-summary">
              {t("改动较多，无法逐词对比。")}
            </small>
          ) : null}
        </>
      )}
    </div>
  );
}
