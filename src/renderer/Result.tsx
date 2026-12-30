import { t } from "../shared/i18n";
import { speakText, stopSpeaking, useVoices } from "./speech";
import { useId, useMemo } from "react";
import { SpeechButton } from "./SpeechButton";
import languages from "../shared/target-languages.json";
import { speechTag, type SpeechConfig } from "../shared/tts";
import { MarkdownAnswer } from "./MarkdownAnswer";
import { WritingResult } from "./WritingResult";
import { ChevronDown } from "lucide-react";
import type { Action } from "../shared/config";
import type { OutputView } from "../shared/action-output";
import { resultContent } from "../shared/result-text";
import { SchemaResult } from "./SchemaResult";
export { copyableResult } from "../shared/result-text";

const string = (v: unknown) => (typeof v === "string" ? v : "");
export function Speak({
  text,
  language,
  settings,
  sourceShortcut,
}: {
  text: string;
  language?: string;
  settings?: SpeechConfig;
  sourceShortcut?: boolean;
}) {
  const voices = useVoices();
  const locale = document.documentElement.lang || "zh-CN";
  const options = useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: "language" });
    const tags = new Set([
      ...languages.map((l) => l.code),
      ...Object.keys(settings?.languageVoices ?? {}).map(speechTag),
      ...voices.map((v) => speechTag(v.lang)),
    ]);
    tags.delete("und");
    return Array.from(tags, (tag) => (
      <option key={tag} value={tag}>
        {names.of(tag) ?? tag}
      </option>
    ));
  }, [voices, settings?.languageVoices, locale]);
  const key = useId();
  function read(tag?: string) {
    stopSpeaking(key);
    void speakText(text, tag, { key });
  }
  return (
    <span className="speak-tools">
      <SpeechButton
        text={text}
        language={language}
        readerKey={key}
        sourceShortcut={sourceShortcut}
      />
      <span className="speak-language" title={t("选择语言朗读")}>
        <ChevronDown size={12} aria-hidden="true" />
        <select
          aria-label={t("选择语言朗读")}
          value=""
          disabled={!text.trim()}
          onChange={(e) => {
            if (!e.target.value) return;
            read(e.target.value);
          }}
        >
          <option disabled value="">
            {t("选择语言朗读")}
          </option>
          {options}
        </select>
      </span>
    </span>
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
  const { data, plain } = resultContent(
    text,
    format,
    !finished || status === "error",
  );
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
  return plain ? (
    <MarkdownAnswer text={plain} source={source} finished={finished} />
  ) : null;
}
