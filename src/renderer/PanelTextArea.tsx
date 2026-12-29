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
  maxLength = MAX_INPUT_LENGTH,
  rejectOverflow = false,
  onChange,
  onPaste,
  ...props
}: ComponentPropsWithRef<"textarea"> & { rejectOverflow?: boolean }) {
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
    const exceeds =
      text.length > available &&
      text.replaceAll("\r\n", "\n").length > available;
    setLimited(exceeds);
    return exceeds;
  }
  useLayoutEffect(() => {
    const el = field.current!;
    let compositionSpace: number | undefined;
    function before(event: InputEvent) {
      if (el.readOnly || event.isComposing || event.defaultPrevented) return;
      const text = event.inputType === "insertLineBreak" ? "\n" : event.data;
      if (text != null) {
        if (check(text) && rejectOverflow) event.preventDefault();
      } else if (!event.inputType.startsWith("insert")) setLimited(false);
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
  }, [rejectOverflow]);
  return (
    <>
      <textarea
        {...props}
        ref={field}
        maxLength={maxLength}
        aria-describedby={limited ? description : props["aria-describedby"]}
        onChange={(event) => {
          if (rejectOverflow) setLimited(false);
          onChange?.(event);
        }}
        onPaste={(event) => {
          onPaste?.(event);
          if (event.defaultPrevented || props.readOnly) return;
          // A settings field autosaves immediately. Never replace a valid
          // prompt with just the prefix that happens to fit.
          if (
            check(event.clipboardData.getData("text/plain")) &&
            rejectOverflow
          )
            event.preventDefault();
        }}
      />
      {limited && (
        <span
          className={rejectOverflow ? "helper form-error" : "microcopy"}
          id={description}
          role="status"
        >
          {rejectOverflow
            ? t(
                "此处最多可输入 {0} 个字符，请缩短后重试。",
                maxLength.toLocaleString(),
              )
            : t("输入已超出上限，部分内容未插入。请分段处理。")}
        </span>
      )}
    </>
  );
}
