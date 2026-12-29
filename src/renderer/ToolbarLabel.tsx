import { useLayoutEffect, useRef } from "react";

const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// The last word often distinguishes otherwise identical custom commands.
// Measure against the rendered font and keep the full name in the DOM.
function suffix(label: Element, width: number) {
  const text = label.firstChild?.firstChild;
  if (!(text instanceof Text) || !width) return "";
  const name = text.data;
  const range = document.createRange();
  range.selectNodeContents(text);
  if (range.getBoundingClientRect().width <= width) return "";
  const segments = characters.segment(name);
  let tail = "";
  for (let end = name.length; end > 0;) {
    const { index } = segments.containing(end - 1)!;
    range.setStart(text, index);
    if (range.getBoundingClientRect().width > width / 2) break;
    tail = name.slice(index);
    if (name[index - 1] === " ") break;
    end = index;
  }
  return tail.trimStart();
}

// Read all the dimensions before changing any row. Interleaving the two
// would force a synchronous layout per command when the menu opens.
function measure(entries: ResizeObserverEntry[]) {
  const tails = entries.map(({ target, contentRect }) =>
    suffix(target, contentRect.width),
  );
  entries.forEach(({ target }, index) =>
    target.setAttribute("data-tail", tails[index]),
  );
}
let labels: ResizeObserver | undefined;

export function ToolbarLabel({ name }: { name: string }) {
  const label = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = label.current!;
    const observer = (labels ??= new ResizeObserver(measure));
    observer.observe(el);
    return () => observer.unobserve(el);
  }, [name]);
  return (
    <span ref={label} className="toolbar-label">
      <span>{name}</span>
    </span>
  );
}
