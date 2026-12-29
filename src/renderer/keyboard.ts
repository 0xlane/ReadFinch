// Chromium can report the candidate-confirmation key after compositionend.
// In that case the IME still owns the key even though isComposing is false.
export function isComposing(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229;
}
