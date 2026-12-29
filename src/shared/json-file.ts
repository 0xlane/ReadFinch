// Some desktop editors prepend a UTF-8 byte order mark. Remove it only
// at the start of the file, leaving the data inside strings untouched.
export function parseJsonFile(text: string) {
  return JSON.parse(text.replace(/^\uFEFF/, ""));
}
