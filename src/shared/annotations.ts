import { t } from "./i18n";

export interface Annotation {
  text: string;
  role?: string;
  note?: string;
  tier?: string;
  type?: string;
  replacement?: string;
  tag?: string;
  form?: string;
  sense?: string;
  head?: string;
  obstacle?: string;
  restore?: string;
}

const writingTypes = [
  ["spelling", "拼写", "error"],
  ["grammar", "语法错误", "error"],
  ["punctuation", "标点", "error"],
  ["wordchoice", "用词", "error"],
  ["logic", "逻辑", "error"],
  ["unnatural", "不地道", "awkward"],
  ["register", "得体", "awkward"],
  ["clarity", "清晰", "awkward"],
  ["good", "亮点", "good"],
] as const;

function writingType(type: string) {
  // The desktop prompt uses "word choice", older layouts "word-choice".
  const code = type.trim().toLowerCase().replace(/[-_ ]/g, "");
  const key = code === "语法" ? "grammar" : code;
  return writingTypes.find(([name, label]) => key === name || key === label);
}

export function writingLabel({ tag, type }: Annotation) {
  if (tag?.trim()) return tag;
  if (!type?.trim()) return "";
  const entry = writingType(type);
  return entry ? t(entry[1]) : type;
}

function readItems(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string" || !value.trimStart().startsWith("["))
    return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    // Model output is streamed. Consume complete flat annotation objects and
    // leave a partially received string or escape for the next chunk.
    const completed: unknown[] = [];
    const item = /\s*(?:\[|,)\s*(\{(?:[^{}"\\]|"(?:[^"\\]|\\.)*")*\})/gy;
    let match: RegExpExecArray | null;
    while (completed.length < 100 && (match = item.exec(value))) {
      try {
        completed.push(JSON.parse(match[1]));
      } catch {
        break;
      }
    }
    return completed;
  }
}

// "he" in "The" should not count as the first pronoun. Keep offsets in
// UTF-16, and leave scripts that routinely omit spaces free to match inside
// a run of characters.
function wordInteriors(source: string) {
  const wordRun =
    /(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}])[\p{L}\p{M}\p{N}]){2,}/gu;
  const inside = new Uint8Array(source.length);
  for (const match of source.matchAll(wordRun))
    inside.fill(1, match.index + 1, match.index + match[0].length);
  return inside;
}

function quoteFinder(source: string) {
  let inside: Uint8Array | undefined;
  const matches = new Map<string, number[]>();
  return (quote: string) => {
    const known = matches.get(quote);
    if (known) return known;
    const whole: number[] = [],
      fragments: number[] = [];
    for (
      let at = source.indexOf(quote);
      at >= 0;
      at = source.indexOf(quote, at + quote.length)
    ) {
      inside ??= wordInteriors(source);
      if (inside[at] || inside[at + quote.length]) fragments.push(at);
      else whole.push(at);
    }
    // Writing feedback can deliberately target a suffix or part of a word.
    const positions = whole.length ? whole : fragments;
    matches.set(quote, positions);
    return positions;
  };
}

export function locateAnnotations(source: string, value: unknown) {
  const ranges: (Annotation & { start: number; end: number })[] = [];
  const nextOccurrence = new Map<string, number>();
  const find = quoteFinder(source);
  for (const entry of readItems(value).slice(0, 100)) {
    if (!entry || typeof entry !== "object" || !("text" in entry)) continue;
    const quote = entry.text;
    if (typeof quote !== "string" || !quote.trim()) continue;
    const occurrence = "occurrence" in entry ? entry.occurrence : undefined;
    const positions = find(quote);
    if (!positions.length) continue;
    // Several roles can describe a single literal span. Only cycle through
    // matches for implicit repeats, never for an explicit out-of-range index.
    const index =
      typeof occurrence === "number" &&
      Number.isInteger(occurrence) &&
      occurrence > 0
        ? occurrence - 1
        : (nextOccurrence.get(quote) ?? 0) % positions.length;
    const start = positions[index];
    if (start === undefined) continue;
    const end = start + quote.length;
    const item: Annotation = { text: quote };
    for (const key of [
      "role",
      "note",
      "type",
      "tier",
      "replacement",
      "tag",
      "form",
      "sense",
      "head",
      "obstacle",
      "restore",
    ] as const) {
      const field = (entry as Record<string, unknown>)[key];
      if (typeof field === "string") item[key] = field;
    }
    if ("fix" in entry && typeof entry.fix === "string")
      item.replacement = entry.fix;
    if (!item.tier && item.type) {
      const category = writingType(item.type);
      if (category) item.tier = category[2];
    }
    ranges.push({ ...item, start, end });
    nextOccurrence.set(quote, index + 1);
  }
  return ranges;
}

const words = new Intl.Segmenter(undefined, { granularity: "word" });

// Heads have no occurrence field. Prefer the nearest complete word or
// phrase outside the modifier, keeping the preceding one in a tie.
export function locateHead(
  source: string,
  mark: { start: number; end: number; head?: string },
) {
  const head = mark.head?.trim();
  if (!head) return;
  const segments = words.segment(source);
  let nearest: { start: number; end: number } | undefined;
  for (let from = 0; from < source.length;) {
    const start = source.indexOf(head, from);
    if (start < 0) break;
    const end = start + head.length;
    const word = segments.containing(start)!;
    from = word.index + word.segment.length;
    if (
      word.index !== start ||
      (end < source.length && segments.containing(end)?.index !== end)
    )
      continue;
    if (end <= mark.start) nearest = { start, end };
    else if (start >= mark.end) {
      if (!nearest || start - mark.end < mark.start - nearest.end)
        nearest = { start, end };
      break;
    }
  }
  return nearest;
}

export function annotationSegments(
  source: string,
  ranges: ReturnType<typeof locateAnnotations>,
) {
  const boundaries = [
    ...new Set([0, source.length, ...ranges.flatMap((r) => [r.start, r.end])]),
  ].sort((a, b) => a - b);
  return boundaries.slice(1).map((end, i) => {
    const start = boundaries[i];
    let index = -1;
    for (const [j, r] of ranges.entries()) {
      if (
        r.start <= start &&
        end <= r.end &&
        (index < 0 || r.text.length < ranges[index].text.length)
      )
        index = j;
    }
    return { start, end, index, text: source.slice(start, end) };
  });
}
