import {
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithRef,
} from "react";
import { t } from "../shared/i18n";
import { MAX_INPUT_LENGTH } from "../shared/api";

// Keep native maxlength, selection and undo. Chromium shortens the input
// event (or skips it entirely) when the insertion doesn't fit. Only
// beforeinput still has the original text, including a final surrogate pair.
export function PanelTextArea({
  ref,
  onPaste,
  ...props
}: ComponentPropsWithRef<"textarea">) {
  const field = useRef<HTMLTextAreaElement>(null);
  const description = useId();
  const [limited, setLimited] = useState(false);
  useLayoutEffect(() => {
    if (props.readOnly) setLimited(false);
  }, [props.readOnly]);
  useImperativeHandle(ref, () => field.current!, []);
  function space() {
    const el = field.current!;
    return el.maxLength - el.textLength + (el.selectionEnd - el.selectionStart);
  }
  function check(text: string, available = space()) {
    // Textareas normalize CRLF before counting UTF-16 code units.
    setLimited(
      text.length > available &&
        text.replaceAll("\r\n", "\n").length > available,
    );
  }
  useLayoutEffect(() => {
    const el = field.current!;
    let compositionSpace: number | undefined;
    function before(event: InputEvent) {
      if (el.readOnly || event.isComposing || event.defaultPrevented) return;
      if (event.data != null) check(event.data);
      else if (event.inputType === "insertLineBreak") check("\n");
      else if (!event.inputType.startsWith("insert")) setLimited(false);
    }
    function start() {
      compositionSpace = space();
    }
    function end(event: CompositionEvent) {
      if (compositionSpace !== undefined && event.data)
        check(event.data, compositionSpace);
      compositionSpace = undefined;
    }
    el.addEventListener("beforeinput", before);
    el.addEventListener("compositionstart", start);
    el.addEventListener("compositionend", end);
    return () => {
      el.removeEventListener("beforeinput", before);
      el.removeEventListener("compositionstart", start);
      el.removeEventListener("compositionend", end);
    };
  }, []);
  return (
    <>
      <textarea
        {...props}
        ref={field}
        maxLength={MAX_INPUT_LENGTH}
        aria-describedby={limited ? description : props["aria-describedby"]}
        onPaste={(event) => {
          onPaste?.(event);
          if (!event.defaultPrevented && !props.readOnly)
            check(event.clipboardData.getData("text/plain"));
        }}
      />
      {limited && (
        <span className="microcopy" id={description} role="status">
          {t("输入已超出上限，部分内容未插入。请分段处理。")}
        </span>
      )}
    </>
  );
}
