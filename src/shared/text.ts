// Truncate at a UTF-16 boundary accepted by providers with strict JSON decoders.
export function textPrefix(text: string, limit: number) {
  return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");
}
