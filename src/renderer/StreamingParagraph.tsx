import { useLayoutEffect, useRef } from "react";

export function StreamingParagraph({
  text,
  className,
  marker,
}: {
  text: string;
  className?: string;
  marker?: boolean;
}) {
  const paragraph = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const element = paragraph.current!;
    const node = element.firstChild;
    // Replacing a text node's value collapses the reader's selection. Append
    // only new text while streaming, and replace it on a different answer.
    if (node instanceof Text && text.startsWith(node.data)) {
      if (text.length > node.length) node.appendData(text.slice(node.length));
    } else element.textContent = text;
  }, [text]);
  return (
    <p
      className={className}
      ref={paragraph}
      data-streaming={marker || undefined}
    />
  );
}
