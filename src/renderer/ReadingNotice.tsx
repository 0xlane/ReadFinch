import { X } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { t } from "../shared/i18n";
import { clearSpeechError, useSpeechStatus } from "./speech";

export function ReadingNotice({
  children,
  onDismiss,
  tone = "error",
}: {
  children: ReactNode;
  onDismiss: () => void;
  tone?: "error" | "info";
}) {
  const root = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const notice = root.current;
    return () => {
      if (
        notice?.contains(document.activeElement) &&
        previous.current?.isConnected
      )
        previous.current.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      className={`alert ${tone} reading-notice`}
      role={tone === "error" ? "alert" : "status"}
      ref={root}
      onFocus={({ currentTarget, relatedTarget }) => {
        if (
          relatedTarget instanceof HTMLElement &&
          !currentTarget.contains(relatedTarget)
        )
          previous.current = relatedTarget;
      }}
    >
      <div>{children}</div>
      <button
        className="icon-button"
        aria-label={t("关闭通知")}
        title={t("关闭通知")}
        onClick={onDismiss}
      >
        <X size={15} />
      </button>
    </div>
  );
}

export function CaptureNotice() {
  const [message, setMessage] = useState("");
  useEffect(() => {
    const reset = () => setMessage("");
    const offError = window.readfinch.on("captureError", setMessage);
    const offHide = window.readfinch.on("hidden", reset);
    const offSession = window.readfinch.on("interaction", reset);
    return () => {
      offError();
      offHide();
      offSession();
    };
  }, []);
  if (!message) return null;
  return (
    <ReadingNotice onDismiss={() => setMessage("")}>
      {message}{" "}
      <button
        className="text-button"
        onClick={() => void window.readfinch.call("capture")}
      >
        {t("重试截图")}
      </button>
    </ReadingNotice>
  );
}

export function SpeechNotice({
  windowFooter = false,
}: {
  windowFooter?: boolean;
}) {
  const narration = useSpeechStatus();
  if (!narration.error) return null;
  const notice = (
    <ReadingNotice onDismiss={() => clearSpeechError(narration.key)}>
      {narration.error}{" "}
      <button
        className="text-button"
        onClick={() =>
          void window.readfinch.call("settingsOpen", {
            tab: "tts",
            speechLanguage: narration.language,
          })
        }
      >
        {t("文本转语音")}
      </button>
    </ReadingNotice>
  );
  // Leave the reading area unobscured even when the note is many screens long.
  const shell = windowFooter && document.querySelector(".settings-shell");
  return shell ? createPortal(notice, shell) : notice;
}
