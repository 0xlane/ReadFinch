import { t } from "../shared/i18n";
import {
  clearSpeechError,
  speakText,
  stopSpeaking,
  useSpeechStatus,
} from "./speech";
import { useEffect, useId } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { WritingResult } from "./WritingResult";
import { LoaderCircle, Square, Volume2 } from "lucide-react";
import type { Action } from "../shared/config";
import type { OutputView } from "../shared/action-output";
import { structuredResult } from "../shared/result-text";
import { SchemaResult } from "./SchemaResult";
export { copyableResult } from "../shared/result-text";

const string = (v: unknown) => (typeof v === "string" ? v : "");
export function Speak({ text, language }: { text: string; language?: string }) {
  const speech = useSpeechStatus();
  // The same text can be read in different languages by different controls.
  // Keep the stop button attached to its reader even while the draft changes.
  const key = useId();
  useEffect(() => () => stopSpeaking(key), [key]);
  useEffect(() => clearSpeechError(key), [key, text, language]);
  const selected = speech.key === key;
  const loading = selected && speech.status === "loading";
  const playing = loading || (selected && speech.status === "playing");
  function read(tag?: string) {
    stopSpeaking(key);
    void speakText(text, tag, { key });
  }
  const label = playing ? t("停止朗读") : t("朗读");
  return (
    <button
      className="icon-button"
      aria-label={label}
      title={
        loading
          ? t("正在准备音频，点击停止")
          : selected && speech.error
            ? speech.error
            : label
      }
      aria-busy={loading}
      aria-pressed={playing}
      disabled={!playing && !text.trim()}
      onClick={() => (playing ? stopSpeaking(key) : read(language))}
    >
      {loading ? (
        <LoaderCircle size={15} className="spin" />
      ) : playing ? (
        <Square size={12} fill="currentColor" />
      ) : (
        <Volume2 size={17} />
      )}
    </button>
  );
}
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
