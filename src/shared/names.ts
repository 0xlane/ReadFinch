const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// The settings schema counts UTF-16 units. Reserve room for the entire
// localized suffix, then cut only between visible characters.
function fitName(base: string, suffix: string) {
  const room = 80 - suffix.length;
  if (base.length <= room) return base + suffix;
  for (const { index, segment } of characters.segment(base)) {
    if (index + segment.length > room)
      return (base.slice(0, index).trimEnd() + suffix).trimStart();
  }
  return base + suffix;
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
