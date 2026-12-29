// Find across inline formatting without rewriting text or disturbing selections.
export function findMatches(root: HTMLElement, query: string) {
  const nodes: { node: Text; start: number }[] = [];
  const shadows: ShadowRoot[] = [];
  let text = "";
  function visit(node: Node) {
    if (node instanceof Text && node.length) {
      nodes.push({ node, start: text.length });
      text += node.data;
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (
      node.matches(
        'button, input, textarea, select, style, script, dialog, [hidden], [inert], [aria-hidden="true"], [role="tooltip"], .rf-inline-tools, .thinking-card, .layout-warning',
      )
    )
      return;
    const style = getComputedStyle(node);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.opacity === "0"
    )
      return;
    const block =
      node.tagName === "BR" || !["inline", "contents"].includes(style.display);
    if (block) text += "\n";
    if (node.shadowRoot) shadows.push(node.shadowRoot);
    if (node instanceof HTMLDetailsElement && !node.open) {
      const summary = node.querySelector("summary");
      if (summary) visit(summary);
    } else {
      for (const child of (node.shadowRoot ?? node).childNodes) visit(child);
    }
    if (block) text += "\n";
  }
  visit(root);

  const offsets: number[] = [];
  const pattern = new RegExp(
    query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    "giu",
  );
  if (query)
    for (const match of text.matchAll(pattern)) offsets.push(match.index);

  // Keep offsets, not a live DOM Range for every occurrence in a long document.
  function position(offset: number) {
    let low = 0,
      high = nodes.length;
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      if (nodes[mid].start <= offset) low = mid;
      else high = mid;
    }
    return nodes[low];
  }
  function range(index: number) {
    const start = offsets[index],
      end = start + query.length;
    const first = position(start),
      last = position(end - 1);
    const match = new Range();
    match.setStart(first.node, start - first.start);
    match.setEnd(last.node, end - last.start);
    return match;
  }
  // The selection can run backwards or span inline elements. Its endpoints
  // identify the occurrence even when the same word appears on every line.
  function selectedIndex(selection?: StaticRange | null) {
    if (!selection) return 0;
    const first = nodes.find(({ node }) => node === selection.startContainer);
    const last = nodes.find(({ node }) => node === selection.endContainer);
    if (!first || !last) return 0;
    const from = first.start + selection.startOffset;
    const to = last.start + selection.endOffset;
    const index = offsets.findIndex(
      (offset) => offset >= from && offset + query.length <= to,
    );
    return Math.max(0, index);
  }
  return { count: offsets.length, range, shadows, selectedIndex };
}

export function revealMatch(match: Range, area: HTMLElement) {
  const scroller = area.closest(".panel-scroll");
  if (!scroller) return;
  const rect = match.getBoundingClientRect();
  const table = match.startContainer.parentElement?.closest(".markdown-table");
  if (table && table.scrollWidth > table.clientWidth) {
    const box = table.getBoundingClientRect();
    if (rect.left < box.left || rect.right > box.right)
      table.scrollLeft +=
        rect.width > box.width
          ? rect.left - box.left
          : (rect.left + rect.right - box.left - box.right) / 2;
  }
  const view = scroller.getBoundingClientRect();
  if (rect.top < view.top || rect.bottom > view.bottom)
    scroller.scrollTop += (rect.top + rect.bottom - view.top - view.bottom) / 2;
}
