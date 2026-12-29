import { selectedReadingRange } from "./keyboard";

const kind = (node: Node) =>
  node instanceof Element ? node.tagName + "." + node.className : node.nodeName;

// Resolve each end by the paragraph and its peers. Earlier fields (such as
// a heading or difficulty badge) may arrive out of order.
function endpoint(root: HTMLElement, node: Node, offset: number) {
  const path: { key: string; index: number }[] = [];
  for (let child = node; child !== root; child = child.parentNode!) {
    const key = kind(child);
    let index = 0;
    for (let prev = child.previousSibling; prev; prev = prev.previousSibling)
      if (kind(prev) === key) index++;
    path.unshift({ key, index });
  }
  return (next: HTMLElement) => {
    // Portals can move to the new card without replacing their text nodes.
    let target: Node = node;
    if (!next.contains(node)) {
      target = next;
      for (const { key, index } of path) {
        let n = 0;
        const found = [...target.childNodes].find(
          (child) => kind(child) === key && n++ === index,
        );
        if (!found) return;
        target = found;
      }
    }
    if (
      offset >
      (target instanceof Text ? target.length : target.childNodes.length)
    )
      return;
    return target;
  };
}

// A closing delimiter may move the selected text into a link, code span or
// emphasis. Only match at the same place in the same paragraph, allowing
// Markdown delimiters to disappear from the preceding text.
function inlineSelection(node: Text, offset: number, text: string) {
  const paragraph = node.parentElement?.closest(
    ".markdown :is(p, li, td, th, pre, h1, h2, h3, h4, h5, h6)",
  );
  if (!paragraph) return;
  const prefix = new Range();
  prefix.setStart(paragraph, 0);
  prefix.setEnd(node, offset);
  const plain = (s: string) => s.replace(/[*_`~\[\]]/g, "");
  const original = prefix.toString();
  const expected = plain(original);
  return () => {
    if (!paragraph.isConnected) return;
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    let before = "";
    for (let part = walker.nextNode(); part; part = walker.nextNode()) {
      const value = (part as Text).data;
      const index = value.indexOf(text);
      if (index >= 0 && plain(before + value.slice(0, index)) === expected) {
        const match = new Range();
        match.setStart(part, index);
        match.setEnd(part, index + text.length);
        return match;
      }
      before += value;
      if (before.length > original.length) return;
    }
  };
}

// Capture just before a streaming render. Never search other paragraphs
// or restore a stale selection over a changed answer.
export function rememberReadingSelection(root: HTMLElement) {
  const selection = document.getSelection();
  const saved = selectedReadingRange(selection);
  if (
    !selection ||
    !saved ||
    !root.contains(saved.startContainer) ||
    !root.contains(saved.endContainer)
  )
    return;

  const { startContainer, startOffset, endContainer, endOffset } = saved;
  const from = endpoint(root, startContainer, startOffset);
  const to = endpoint(root, endContainer, endOffset);
  const backward = selection.direction === "backward";
  const range = new Range();
  range.setStart(startContainer, startOffset);
  range.setEnd(endContainer, endOffset);
  const text = range.toString();
  if (!text) return;
  const inline =
    startContainer === endContainer && startContainer instanceof Text
      ? inlineSelection(startContainer, startOffset, text)
      : undefined;

  return (next: HTMLElement) => {
    const start = from(next),
      end = to(next);
    if (start && end) {
      range.setStart(start, startOffset);
      range.setEnd(end, endOffset);
    }
    const match =
      start && end && range.toString() === text ? range : inline?.();
    if (!match) return;
    if (backward)
      selection.setBaseAndExtent(
        match.endContainer,
        match.endOffset,
        match.startContainer,
        match.startOffset,
      );
    else
      selection.setBaseAndExtent(
        match.startContainer,
        match.startOffset,
        match.endContainer,
        match.endOffset,
      );
  };
}
