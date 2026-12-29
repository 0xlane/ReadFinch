// Chromium can report the candidate-confirmation key after compositionend.
// In that case the IME still owns the key even though isComposing is false.
export function isComposing(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229;
}

export function isResultCopy(event: KeyboardEvent, mac: boolean) {
  if (
    event.key.toLowerCase() !== "c" ||
    event.defaultPrevented ||
    event.repeat ||
    event.shiftKey ||
    event.altKey ||
    !(mac
      ? event.metaKey && !event.ctrlKey
      : event.ctrlKey && !event.metaKey) ||
    isComposing(event)
  )
    return false;
  // Leave native copying to Chromium whenever it has a selection or editor.
  const focused = document.activeElement;
  return (
    document.getSelection()?.isCollapsed &&
    !document.querySelector("dialog[open]") &&
    !focused?.closest("input, textarea, select, [role=textbox]") &&
    !(focused instanceof HTMLElement && focused.isContentEditable)
  );
}
