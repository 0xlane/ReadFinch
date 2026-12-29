// Chromium can report the candidate-confirmation key after compositionend.
// In that case the IME still owns the key even though isComposing is false.
export function isComposing(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229;
}

function selectedNode() {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed) return null;
  const node = selection.anchorNode;
  // A removed shadow card can still own a non-collapsed document selection.
  // Its range has no visible text and must not claim Select All or Copy.
  if (!node?.isConnected || !selection.focusNode?.isConnected) return null;
  // Chromium retains the range when the reader folds selected reasoning.
  const hidden = (node instanceof Element ? node : node.parentElement)?.closest(
    "[hidden], [inert]",
  );
  return hidden?.contains(selection.focusNode) ? null : node;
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
  let focused = document.activeElement;
  while (focused?.shadowRoot?.activeElement)
    focused = focused.shadowRoot.activeElement;
  if (
    document.querySelector("dialog[open]") ||
    focused?.closest("input, textarea, select, [role=textbox]") ||
    (focused instanceof HTMLElement && focused.isContentEditable)
  )
    return;
  if (key === "a") return "select";
  if (!event.repeat && !selectedNode()) return "copy";
}

const answers =
  ".rf-translation, .schema-result, .markdown, .dictionary, .writing";

export function readingBlock(target: EventTarget | null) {
  if (!(target instanceof Node)) return null;
  const element = target instanceof Element ? target : target.parentElement;
  const passage = element?.closest(
    ".rf-writing :is(.revision, .writing-marked, .writing-context, .writing-analysis ol, .diff)",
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
  // Enter can leave a collapsed caret in the original even after the
  // editor disappears. Only an actual selection overrides a deliberate click.
  const block =
    readingBlock(selectedNode()) ??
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
