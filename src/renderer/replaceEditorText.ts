function insertPlainText(value: string) {
  if (!value.includes("\n"))
    return document.execCommand("insertText", false, value);
  // Chromium's insertText processes every remaining newline as a separate
  // edit. Insert a single escaped text node to keep paragraphs and native
  // undo without parsing any OCR output as markup. HTML drops nulls.
  if (value.includes("\0")) return false;
  const span = document.createElement("span");
  span.textContent = value;
  return document.execCommand("insertHTML", false, span.innerHTML);
}

// Replace the contents as a single native undo entry. An OCR result may be
// longer than the limit on manual typing. Allow the full edit, then restore
// the limit immediately.
export function replaceEditorText(area: HTMLTextAreaElement, value: string) {
  if (area.readOnly) return false;
  area.focus({ preventScroll: true });
  if (document.activeElement !== area) return false;
  area.select();
  const limit = area.maxLength;
  const extend = limit >= 0 && value.length > limit;
  try {
    if (extend) area.maxLength = value.length;
    return insertPlainText(value) && area.value === value;
  } finally {
    if (extend) area.maxLength = limit;
  }
}
