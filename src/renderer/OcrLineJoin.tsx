import { useEffect, useMemo, useState, type RefObject } from "react";
import { AlignLeft, Undo2 } from "lucide-react";
import { cleanupLines } from "../shared/ocr-lines";
import { t } from "../shared/i18n";
import { replaceEditorText } from "./replaceEditorText";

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
  useEffect(() => {
    const area = editor.current;
    if (!last || !area) return;
    // A new edit can recreate the joined string, but undo would now target
    // the user's last edit. Only native history can restore our undo button.
    const input = (event: Event) => {
      const type = (event as InputEvent).inputType;
      if (
        type !== "historyUndo" &&
        type !== "historyRedo" &&
        area.value === last.after
      )
        setLast(undefined);
    };
    area.addEventListener("input", input);
    return () => area.removeEventListener("input", input);
  }, [editor, last]);
  const undo = last?.after === text;
  if (!undo && joined === text) return null;

  function apply() {
    const area = editor.current;
    if (!area || area.readOnly || area.value !== text) return;
    const scrollTop = area.scrollTop;
    if (undo) {
      area.focus({ preventScroll: true });
      if (document.activeElement !== area) return;
      // Re-inserting thousands of line breaks one at a time can stall the
      // window. Undo the original edit instead and keep native redo working.
      if (last.recorded) document.execCommand("undo");
      if (area.value !== last.before) onChange(last.before);
      area.scrollTop = scrollTop;
      return;
    }
    const recorded = replaceEditorText(area, joined);
    if (!recorded) onChange(joined);
    setLast({ before: text, after: joined, recorded });
    area.scrollTop = scrollTop;
  }

  return (
    <button className="text-button" onClick={apply}>
      {undo ? <Undo2 size={13} /> : <AlignLeft size={13} />}
      {undo ? t("撤销合并") : t("合并断行")}
    </button>
  );
}
