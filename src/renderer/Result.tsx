import { t } from "../shared/i18n";
import { SpeechButton as Speak } from "./SpeechButton";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { WritingResult } from "./WritingResult";
import type { Action } from "../shared/config";
import type { OutputView } from "../shared/action-output";
import { structuredResult } from "../shared/result-text";
import { SchemaResult } from "./SchemaResult";
export { Speak };
export { copyableResult } from "../shared/result-text";

const string = (v: unknown) => (typeof v === "string" ? v : "");

export function Result({
  text,
  format,
  source,
  finished,
  view,
  targetLanguage = "",
  status,
  autoplay,
}: {
  text: string;
  format: Action["format"];
  source: string;
  finished: boolean;
  view?: OutputView;
  targetLanguage?: string;
  status?: string;
  autoplay?: boolean;
}) {
  if (view)
    return (
      <SchemaResult
        view={view}
        text={text}
        source={source}
        targetLanguage={targetLanguage}
        finished={finished}
        status={status}
        autoplay={autoplay}
      />
    );
  const data = structuredResult(text, !finished);
  if (!finished && !data && format !== "markdown")
    return <span className="stream-caret" aria-label={t("正在生成")} />;
  if (data && format === "dictionary")
    return (
      <div className="dictionary">
        <div className="word-heading">
          <h2>{string(data.term) || source}</h2>
          <Speak text={string(data.term) || source} />
          {!!data.difficulty && (
            <span className="difficulty">{string(data.difficulty)}</span>
          )}
        </div>
        <div className="phonetic">
          {string(data.phonetic)}{" "}
          {!!data.partOfSpeech && <span>{string(data.partOfSpeech)}</span>}
        </div>
        <p className="definition">
          {string(data.definition)}
          {!finished && <span className="stream-caret" />}
        </p>
        {!!data.example && (
          <div className="example">
            <p>{string(data.example)}</p>
            {!!data.translation && <small>{string(data.translation)}</small>}
          </div>
        )}
        {!!data.memoryTips && (
          <details className="memory-tips">
            <summary>{t("记忆提示")}</summary>
            {string(data.memoryTips)
              .split("\n")
              .map((tip, index) => (
                <p key={index}>{tip}</p>
              ))}
          </details>
        )}
      </div>
    );
  if (data && format === "writing")
    return (
      <>
        <WritingResult
          data={data}
          source={source}
          pending={!finished && status !== "error"}
        />
        {!finished && <span className="stream-caret" />}
      </>
    );
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          a: ({ children }) => <span className="text-link">{children}</span>,
          img: () => null,
        }}
      >
        {text}
      </ReactMarkdown>
      {!finished && <span className="stream-caret" />}
    </div>
  );
}
