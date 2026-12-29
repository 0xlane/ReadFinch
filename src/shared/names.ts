const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// Limits are measured in UTF-16 units, but a displayed label must end at a
// whole character, including its accents, modifiers and any joined emoji.
export function graphemePrefix(value: string, limit: number) {
  if (limit <= 0) return "";
  if (value.length <= limit) return value;
  const boundary = characters.segment(value).containing(limit)!;
  return value.slice(0, boundary.index);
}

export function graphemeSuffix(value: string, limit: number) {
  if (limit <= 0) return "";
  if (value.length <= limit) return value;
  const before = characters
    .segment(value)
    .containing(value.length - limit - 1)!;
  return value.slice(before.index + before.segment.length);
}

// The settings schema counts UTF-16 units. Reserve room for the entire
// localized suffix, then cut only between visible characters.
function fitName(base: string, suffix: string) {
  const room = 80 - suffix.length;
  if (base.length <= room) return base + suffix;
  return (graphemePrefix(base, room).trimEnd() + suffix).trimStart();
}

export function uniqueName(
  base: string,
  taken: (name: string) => boolean,
  suffix = "",
) {
  let name = fitName(base, suffix);
  for (let n = 2; taken(name); n++) name = fitName(base, suffix + " " + n);
  return name;
}
