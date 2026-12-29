import { useMemo, useState, type RefObject } from "react";
import { AlignLeft, Undo2 } from "lucide-react";
import { cleanupLines } from "../shared/config";
import { t } from "../shared/i18n";

export function OcrLineJoin({
  editor,
  text,
  onChange,
}: {
  editor: RefObject<HTMLTextAreaElement | null>;
  text: string;
  onChange: (value: string) => void;
}) {
  const joined = useMemo(() => cleanupLines(text), [text]);
  const [last, setLast] = useState<{
    before: string;
    after: string;
    recorded: boolean;
  }>();
  const undo = last?.after === text;
  if (!undo && joined === text) return null;

  function apply() {
    const area = editor.current;
    if (!area || area.readOnly || area.value !== text) return;
    const scrollTop = area.scrollTop;
    area.focus({ preventScroll: true });
    if (undo) {
      // Re-inserting thousands of line breaks one at a time can stall the
      // window. Undo the original edit instead and keep native redo working.
      if (last.recorded) document.execCommand("undo");
      if (area.value !== last.before) onChange(last.before);
      area.scrollTop = scrollTop;
      return;
    }
    area.select();
    // Chromium records insertText in the editor's native undo/redo history.
    // Assigning the controlled value directly would erase that history.
    // OCR can supply more than the manual input limit. This edit only
    // rearranges existing text, so allow the entire string for this one
    // operation.
    const limit = area.maxLength;
    const extend = limit >= 0 && joined.length > limit;
    try {
      if (extend) area.maxLength = joined.length;
      const recorded = document.execCommand("insertText", false, joined);
      if (!recorded) onChange(joined);
      setLast({ before: text, after: joined, recorded });
    } finally {
      if (extend) area.maxLength = limit;
    }
    area.scrollTop = scrollTop;
  }

  return (
    <button className="text-button" onClick={apply}>
      {undo ? <Undo2 size={13} /> : <AlignLeft size={13} />}
      {undo ? t("撤销合并") : t("合并断行")}
    </button>
  );
}
