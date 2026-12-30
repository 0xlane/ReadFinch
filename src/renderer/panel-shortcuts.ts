import { currentShortcutPlatform } from "../shared/shortcuts";
import { panelKeyLabel, panelKeys } from "../shared/panel-shortcuts";
import { isComposing } from "./keyboard";

type Command = keyof typeof panelKeys;
type ButtonCommand = Exclude<Command, "larger" | "smaller" | "reset">;

export function panelButton(command: ButtonCommand, title?: string) {
  const mac = currentShortcutPlatform() === "darwin";
  return {
    "data-panel-command": command,
    "aria-keyshortcuts": (mac ? "Meta+" : "Control+") + panelKeys[command],
    ...(title ? { title: title + " · " + panelKeyLabel(command, mac) } : {}),
  };
}

export function panelCommand(
  event: KeyboardEvent,
  mac: boolean,
): Command | undefined {
  if (
    event.defaultPrevented ||
    event.altKey ||
    isComposing(event) ||
    !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
  )
    return;
  const key = event.key.toUpperCase();
  if (key === "+" || (key === "=" && !event.shiftKey)) return "larger";
  const chord = (event.shiftKey ? "Shift+" : "") + key;
  return (Object.keys(panelKeys) as Command[]).find(
    (name) => panelKeys[name] === chord,
  );
}

// Use the same controls as pointer input. A hidden save button, pending
// model setup or an online OCR preview must never acquire a second path.
export function handlePanelCommand(
  event: KeyboardEvent,
  mac: boolean,
  resize: (step: number) => void,
  dirty: boolean,
  revealSource: () => void,
) {
  const command = panelCommand(event, mac);
  if (!command || document.querySelector("dialog[open], select:open")) return;
  if (command === "larger" || command === "smaller" || command === "reset") {
    event.preventDefault();
    resize(command === "larger" ? 1 : command === "smaller" ? -1 : 0);
    return;
  }
  if (command !== "pin" && command !== "close") {
    if (
      document.activeElement?.closest(
        'input, textarea, [contenteditable], [role="search"], .follow-up',
      )
    )
      return;
    if (dirty && command !== "read") return;
  }
  const selector = `button[data-panel-command="${command}"]`;
  if (command === "read" && !event.repeat && !document.querySelector(selector))
    revealSource();
  const button = document.querySelector<HTMLButtonElement>(selector);
  if (!button || button.disabled || !button.checkVisibility()) return;
  event.preventDefault();
  if (!event.repeat) button.click();
}
