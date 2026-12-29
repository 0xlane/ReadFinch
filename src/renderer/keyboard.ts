import type { KeyboardEvent as ReactKeyboardEvent } from "react";

// Chromium can report the candidate-confirmation key after compositionend.
// In that case the IME still owns the key even though isComposing is false.
export function isComposing(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229;
}

export function reorderWithArrows(
  event: ReactKeyboardEvent<HTMLElement>,
  move: (step: -1 | 1) => void,
) {
  if (
    (event.key !== "ArrowUp" && event.key !== "ArrowDown") ||
    isComposing(event.nativeEvent) ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  event.preventDefault();
  const handle = event.currentTarget;
  move(event.key === "ArrowUp" ? -1 : 1);
  // React retains focus on a keyed handle even after moving it off screen.
  requestAnimationFrame(() => {
    if (document.activeElement === handle)
      handle.parentElement?.scrollIntoView({ block: "nearest" });
  });
}

// Native buttons turn held Enter into repeated clicks. A toggle that
// starts a request should react once until the key is released.
export function guardToggleKey(event: ReactKeyboardEvent<HTMLButtonElement>) {
  if (
    (event.key === "Enter" || event.key === " ") &&
    (event.repeat || isComposing(event.nativeEvent))
  )
    event.preventDefault();
}

export function selectedReadingRange(selection = document.getSelection()) {
  if (!selection?.rangeCount) return null;
  // A real mouse selection in a card looks collapsed at the host boundary.
  // Conversely a removed card can leave a non-collapsed document selection.
  const shadowRoots = [...document.querySelectorAll(".schema-result")].flatMap(
    (host) => (host.shadowRoot ? [host.shadowRoot] : []),
  );
  const [range] = selection.getComposedRanges({ shadowRoots });
  if (!range || range.collapsed) return null;
  const { startContainer: start, endContainer: end } = range;
  if (!start.isConnected || !end.isConnected) return null;
  // Chromium retains the range when the reader folds selected reasoning.
  const hidden = (
    start instanceof Element ? start : start.parentElement
  )?.closest("[hidden], [inert]");
  return hidden?.contains(end) ? null : range;
}

function focusedControl() {
  let focused = document.activeElement;
  while (focused?.shadowRoot?.activeElement)
    focused = focused.shadowRoot.activeElement;
  return focused;
}

export function readingShortcut(event: KeyboardEvent, mac: boolean) {
  const key = event.key.toLowerCase();
  if (
    (key !== "a" && key !== "c") ||
    event.defaultPrevented ||
    event.shiftKey ||
    event.altKey ||
    !(mac
      ? event.metaKey && !event.ctrlKey
      : event.ctrlKey && !event.metaKey) ||
    isComposing(event)
  )
    return;
  const focused = focusedControl();
  if (
    document.querySelector("dialog[open]") ||
    focused?.closest("input, textarea, select, [role=textbox]") ||
    (focused instanceof HTMLElement && focused.isContentEditable)
  )
    return;
  if (key === "a") return "select";
  if (!event.repeat && !selectedReadingRange()) return "copy";
}

const answers =
  ".rf-translation, .schema-result, .markdown, .dictionary, .writing";

export function readingBlock(target: EventTarget | null) {
  if (!(target instanceof Node)) return null;
  const element = target instanceof Element ? target : target.parentElement;
  const passage = element?.closest(
    ".rf-writing :is(.revision, .writing-marked, .annotation-tip, .writing-context, .writing-analysis ol, .diff)",
  );
  if (passage) return passage;
  const root = target.getRootNode();
  const host = root instanceof ShadowRoot ? root.host : element;
  return (
    host?.closest(
      `.rf-source-text, .note-source, .thinking-content, ${answers}`,
    ) ?? null
  );
}

export function selectReadingBlock(
  clicked: Element | null,
  result: Element | null,
  source: Element | null,
) {
  const selection = document.getSelection();
  if (!selection) return false;
  const range = selectedReadingRange(selection);
  const anchor =
    selection.direction === "backward"
      ? range?.endContainer
      : range?.startContainer;
  // Enter can leave a collapsed caret in the original even after the
  // editor disappears. Only an actual selection overrides a deliberate click.
  const block =
    readingBlock(anchor ?? null) ??
    // A reader can Tab into a correction without ever clicking the original.
    focusedControl()?.closest(
      ".rf-writing :is(.writing-marked, .annotation-tip)",
    ) ??
    (clicked?.isConnected && !clicked.closest("[hidden], [inert]")
      ? clicked
      : null) ??
    result?.querySelector(`:scope > :is(${answers})`) ??
    source;
  if (!block) return false;
  // Selecting the host skips the rendered definition inside its shadow tree.
  const card = block.shadowRoot?.querySelector(".action-card") ?? block;
  // Keep study controls out of the selection on writing cards.
  selection.selectAllChildren(
    card.querySelector(".rf-writing .revision") ??
      card.querySelector(".rf-writing .writing-marked") ??
      card,
  );
  return true;
}
