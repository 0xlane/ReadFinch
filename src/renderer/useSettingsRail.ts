import { useLayoutEffect, useRef } from "react";

// Resizing the list while reading a section below it must not scroll the page.
const withinList = { block: "nearest", container: "nearest" } as const;

// A sticky list starts below the settings heading. Its full height only
// becomes available once the heading has scrolled out of the way.
export function useSettingsRail(
  selected: string | undefined,
  request?: number,
) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const list = ref.current;
    const page = list?.closest(".settings-content");
    if (!list || !page) return;
    const current = list.querySelector('[data-selected="true"]');
    // A deep link can leave keyboard focus on a now hidden reorder handle.
    if (list.querySelector('[data-selected="false"]:focus-within'))
      current?.querySelector("button")?.focus({ preventScroll: true });

    const fit = (reveal: boolean) => {
      if (getComputedStyle(list).position !== "sticky") return;
      const bounds = list.getBoundingClientRect();
      const room = Math.max(
        160,
        Math.floor(page.getBoundingClientRect().bottom - bounds.top - 12),
      );
      const item = list.querySelector(":scope > :focus-within") ?? current;
      // When the heading returns, keep an already visible row in view but
      // don't jump back if the user has scrolled away to browse other rows.
      const bottom = item?.getBoundingClientRect().bottom;
      list.style.setProperty("--rail-height", room + "px");
      if (
        reveal ||
        (bottom && bottom <= bounds.bottom + 1 && bottom > bounds.top + room)
      )
        item?.scrollIntoView(withinList);
    };
    // Settings resets its scroll position on navigation.
    const reveal = () => fit(true);
    const resize = () => fit(false);
    const frame = requestAnimationFrame(reveal);
    page.addEventListener("scroll", resize);
    window.addEventListener("resize", reveal);
    return () => {
      cancelAnimationFrame(frame);
      page.removeEventListener("scroll", resize);
      window.removeEventListener("resize", reveal);
    };
  }, [selected, request]);
  return ref;
}
