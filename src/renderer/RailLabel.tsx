import { useLayoutEffect, useRef } from "react";

// A suffix often distinguishes accounts and copies of the same command.
// Only replace line two when the full name really needs a third line.
function measure(entries: ResizeObserverEntry[]) {
  const tails = entries.map(({ target }) => {
    const full = target.firstElementChild!;
    if (full.scrollHeight <= target.clientHeight + 1) return;
    // The CSS build lowers :dir() to a language check. The name may be in
    // a different script from the settings page, so read dir=auto here.
    return {
      name: full.textContent,
      rtl: getComputedStyle(target).direction === "rtl",
    };
  });
  entries.forEach(({ target }, i) => {
    const tail = tails[i];
    target.toggleAttribute("data-rtl", !!tail?.rtl);
    if (tail) target.setAttribute("data-tail", tail.name);
    else target.removeAttribute("data-tail");
  });
}
let labels: ResizeObserver | undefined;

export function RailLabel({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const observer = (labels ??= new ResizeObserver(measure));
    observer.observe(el);
    return () => observer.unobserve(el);
  }, [name]);
  return (
    <span className="rail-label" ref={ref} dir="auto">
      <span>{name}</span>
    </span>
  );
}
