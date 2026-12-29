// Models often transcribe typeset text as plain text. Match those variants
// without changing case, spelling, punctuation placement or emoji joiners.
const variants =
  /[\s\u00ad\u200b\u2060\ufeff]{2,}|[^\S ]|[\u00ad\u200b\u2060]|[‘’‚‛]|[“”„‟]|[‐‑‒–—―]|[^\p{M}]\p{M}+/gu;

function plain(part: string) {
  if (/^[‘’‚‛]$/u.test(part)) return "'";
  if (/^[“”„‟]$/u.test(part)) return '"';
  if (/^[‐‑‒–—―]$/u.test(part)) return "-";
  if (/^[\s\u00ad\u200b\u2060\ufeff]/u.test(part))
    return /[^\S\ufeff]/u.test(part) ? " " : "";
  return part.normalize("NFC");
}

export function annotationQuote(value: string) {
  return value.replace(variants, plain).trim();
}

export function annotationSource(source: string) {
  // Record only changes in length. A removed break belongs to neither
  // adjacent quote, but stays part of a quote spanning both sides.
  const changes: { start: number; end: number; skipped: number }[] = [];
  let skipped = 0;
  const text = source.replace(variants, (part: string, offset: number) => {
    const replacement = plain(part);
    if (part.length !== replacement.length) {
      const start = offset - skipped;
      skipped += part.length - replacement.length;
      changes.push({ start, end: start + replacement.length, skipped });
    }
    return replacement;
  });
  // A repeated head may require thousands of lookups in a page with a
  // change at every line break. Both edges are sorted in matching order.
  function position(offset: number, edge: "start" | "end") {
    let low = 0,
      high = changes.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      const change = changes[mid];
      if (edge === "start" ? change.end <= offset : change.start < offset)
        low = mid + 1;
      else high = mid;
    }
    return offset + (changes[low - 1]?.skipped ?? 0);
  }
  function original(start: number, end: number) {
    return { start: position(start, "start"), end: position(end, "end") };
  }
  return { text, original };
}
