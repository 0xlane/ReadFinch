import { createElement, type FocusEvent, type KeyboardEvent } from "react";
import { isComposing } from "./keyboard";
import "./panel-select.css";

// The inert button lets long labels ellipsize independently of the menu.
// Chromium clones selectedcontent when the selection changes. For mutable
// names, render the same label as the option even when its ID stays put.
export function SelectCaption({ children }: { children?: string }) {
  return (
    <button type="button" aria-hidden="true">
      {children ?? createElement("selectedcontent")}
    </button>
  );
}

function panelSelectKey(event: KeyboardEvent) {
  const target = event.target;
  if (target instanceof HTMLOptionElement) {
    if (event.key === "Escape") event.stopPropagation();
    if (
      (event.key === "Enter" || event.key === " ") &&
      (event.repeat || isComposing(event.nativeEvent))
    )
      event.preventDefault();
    return;
  }
  if (
    !(target instanceof HTMLSelectElement) ||
    target.disabled ||
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    isComposing(event.nativeEvent)
  )
    return;

  // base-select already opens on arrows. Let native typeahead run on the
  // open list too, so typing a letter cannot submit a new destination.
  const type = event.key.length === 1 && event.key !== " ";
  const edge = event.key === "Home" || event.key === "End";
  if (!type && !edge && event.key !== "PageUp" && event.key !== "PageDown")
    return;
  if (!event.nativeEvent.isTrusted || !navigator.userActivation.isActive) {
    event.preventDefault();
    return;
  }
  target.showPicker();
  if (edge) {
    event.preventDefault();
    const choices =
      target.querySelectorAll<HTMLOptionElement>("option:enabled");
    choices[event.key === "Home" ? 0 : choices.length - 1]?.focus();
  }
}

export function dismissPanelSelect() {
  const select = document.querySelector<HTMLSelectElement>(
    ":is(.rf-popover, .settings-shell) select:open",
  );
  if (!select) return;
  // A base-select picker survives window blur, and has no hidePicker API.
  // Leaving base-select dismisses it without committing the focused option.
  select.style.appearance = "none";
  void getComputedStyle(select).appearance;
  select.style.removeProperty("appearance");
}

export const panelSelectEvents = {
  onKeyDownCapture: panelSelectKey,
  onBlurCapture(event: FocusEvent) {
    // Shortcuts and programmatic navigation move focus without a click.
    // Moving between options in the same picker must keep it open.
    const select = event.target.closest("select:open");
    if (select && event.relatedTarget && !select.contains(event.relatedTarget))
      dismissPanelSelect();
  },
};
