import { X } from "lucide-react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { t } from "../shared/i18n";
import { clearSpeechError, useSpeechStatus } from "./speech";

export function ReadingNotice({
  children,
  onDismiss,
}: {
  children: ReactNode;
  onDismiss: () => void;
}) {
  return (
    <div className="alert error reading-notice" role="alert">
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
