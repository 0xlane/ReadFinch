import { LoaderCircle, Square, Volume2 } from "lucide-react";
import { useEffect, useId } from "react";
import { t } from "../shared/i18n";
import { panelButton } from "./panel-shortcuts";
import { guardToggleKey } from "./keyboard";
import {
  clearSpeechError,
  speakText,
  stopSpeaking,
  useSpeechStatus,
} from "./speech";

export function SpeechButton({
  text,
  language,
  label = t("朗读"),
  size = 17,
  readerKey,
  sourceShortcut,
}: {
  text: string;
  language?: string;
  label?: string;
  size?: number;
  readerKey?: string;
  sourceShortcut?: boolean;
}) {
  const speech = useSpeechStatus();
  // Identical passages can have independent readers. A companion language
  // menu can share this button's key so either control can stop playback.
  const id = useId();
  const key = readerKey ?? id;
  useEffect(() => () => stopSpeaking(key), [key]);
  useEffect(() => clearSpeechError(key), [key, text, language]);
  const selected = speech.key === key;
  const loading = selected && speech.status === "loading";
  const playing = loading || (selected && speech.status === "playing");
  const action = playing ? t("停止朗读") : label;
  const error = selected ? speech.error : "";
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={action}
      aria-description={error || undefined}
      title={loading ? t("正在准备音频，点击停止") : error || action}
      {...(sourceShortcut
        ? panelButton("read", loading || error ? undefined : action)
        : {})}
      aria-busy={loading}
      aria-pressed={playing}
      disabled={!playing && !text.trim()}
      onKeyDown={guardToggleKey}
      onClick={() =>
        playing ? stopSpeaking(key) : void speakText(text, language, { key })
      }
    >
      {loading ? (
        <LoaderCircle size={15} className="spin" />
      ) : playing ? (
        <Square size={12} fill="currentColor" />
      ) : (
        <Volume2 size={size} />
      )}
    </button>
  );
}
