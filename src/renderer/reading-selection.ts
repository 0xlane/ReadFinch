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

// Capture just before a streaming render. Do not search for similar text in
// different fields or restore a stale selection over a changed answer.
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

  return (next: HTMLElement) => {
    const start = from(next),
      end = to(next);
    if (!start || !end) return;
    range.setStart(start, startOffset);
    range.setEnd(end, endOffset);
    if (range.toString() !== text) return;
    if (backward)
      selection.setBaseAndExtent(end, endOffset, start, startOffset);
    else selection.setBaseAndExtent(start, startOffset, end, endOffset);
  };
}
