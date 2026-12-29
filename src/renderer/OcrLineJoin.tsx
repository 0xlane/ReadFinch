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
  const [last, setLast] = useState<{ before: string; after: string }>();
  const undo = last?.after === text;
  if (!undo && joined === text) return null;

  function apply() {
    const area = editor.current;
    if (!area || area.readOnly || area.value !== text) return;
    const next = undo ? last.before : joined;
    const scrollTop = area.scrollTop;
    area.focus({ preventScroll: true });
    area.select();
    // Chromium records insertText in the editor's native undo/redo history.
    // Assigning the controlled value directly would erase that history.
    if (!document.execCommand("insertText", false, next)) onChange(next);
    area.scrollTop = scrollTop;
    setLast(undo ? undefined : { before: text, after: next });
  }

  return (
    <button className="text-button" onClick={apply}>
      {undo ? <Undo2 size={13} /> : <AlignLeft size={13} />}
      {undo ? t("撤销合并") : t("合并断行")}
    </button>
  );
}
