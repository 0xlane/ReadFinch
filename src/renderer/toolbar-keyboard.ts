// The popup is a separate native window. Do not focus a row when it opens
// on hover. A deliberate key press enters the command column, never the grip.
export function navigateToolbarMenu(event: KeyboardEvent) {
  const { key } = event;
  if (
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    ![
      "Tab",
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "Home",
      "End",
    ].includes(key)
  )
    return;
  const active = document.activeElement;
  if (key === "Tab" && active !== document.body) return;
  const row = active?.closest<HTMLElement>(".toolbar-row");
  let target: HTMLElement | null | undefined;
  if (key === "ArrowLeft" || key === "ArrowRight") {
    if (!row) return;
    const adjacent =
      key === "ArrowLeft"
        ? active?.previousElementSibling
        : active?.nextElementSibling;
    if (adjacent instanceof HTMLButtonElement) target = adjacent;
  } else {
    const column = active?.matches(".toolbar-pin")
      ? ".toolbar-pin"
      : ".toolbar-command";
    const buttons = Array.from(
      document.querySelectorAll<HTMLButtonElement>(column),
    );
    const current = buttons.findIndex((button) => button === active);
    if (key === "ArrowUp") target = buttons[current - 1] ?? buttons.at(-1);
    else if (key === "ArrowDown") target = buttons[current + 1] ?? buttons[0];
    else target = key === "End" ? buttons.at(-1) : buttons[0];
  }
  if (!target) return;
  event.preventDefault();
  target.focus({ preventScroll: true });
  target.closest(".toolbar-row")?.scrollIntoView({ block: "nearest" });
}
