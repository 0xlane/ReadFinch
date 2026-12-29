// Pointer capture keeps the grip under control even outside the popup. Hit
// test the rows again after scrolling, including when the pointer stands still.
export function trackToolbarDrag(
  grip: HTMLButtonElement,
  start: PointerEvent,
  highlight: (key: string) => void,
  finish: (key?: string) => void,
) {
  const list = grip.closest<HTMLElement>(".toolbar-scroll")!;
  const { pointerId } = start;
  const controller = new AbortController();
  const { signal } = controller;
  let frame = 0,
    last = 0,
    moving = false;
  let x = start.clientX,
    y = start.clientY;

  function target() {
    const row = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>("[data-toolbar-key]");
    return row && list.contains(row) ? row.dataset.toolbarKey : undefined;
  }
  function update(now: number) {
    frame = 0;
    const bounds = list.getBoundingClientRect();
    const max = list.scrollHeight - list.clientHeight;
    if (
      x >= bounds.left &&
      x < bounds.right &&
      y >= bounds.top &&
      y < bounds.bottom &&
      max > 0
    ) {
      const edge = Math.min(24, bounds.height / 2);
      // Ease in at the edge, reaching about twelve 32px rows per second.
      const up = Math.max(0, edge - (y - bounds.top));
      const down = Math.max(0, edge - (bounds.bottom - y));
      if (up || down) {
        const before = list.scrollTop;
        const elapsed = Math.min(40, Math.max(1, now - last));
        const distance = Math.max(1, (elapsed * (up + down)) / 64);
        list.scrollTop += up ? -distance : distance;
        last = now;
        if (list.scrollTop !== before) frame = requestAnimationFrame(update);
      }
    }
    highlight(target() ?? "");
  }
  function move(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    x = event.clientX;
    y = event.clientY;
    if (!moving && Math.hypot(x - start.clientX, y - start.clientY) < 4) return;
    moving = true;
    if (!frame) {
      last = performance.now();
      frame = requestAnimationFrame(update);
    }
  }
  function end(event?: PointerEvent) {
    if (signal.aborted || (event && event.pointerId !== pointerId)) return;
    controller.abort();
    cancelAnimationFrame(frame);
    if (grip.hasPointerCapture(pointerId))
      grip.releasePointerCapture(pointerId);
    if (event?.type === "pointerup" && moving) {
      x = event.clientX;
      y = event.clientY;
      finish(target());
    } else finish();
  }
  const cancel = () => end();
  grip.setPointerCapture(pointerId);
  window.addEventListener("pointermove", move, { signal });
  window.addEventListener("pointerup", end, { signal });
  window.addEventListener("pointercancel", end, { signal });
  window.addEventListener("lostpointercapture", end, { signal });
  window.addEventListener("blur", cancel, { signal });
  return cancel;
}
