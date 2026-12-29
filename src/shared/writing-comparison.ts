import {
  diffArrays,
  diffLines,
  diffWordsWithSpace,
  type ChangeObject,
} from "diff";

const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const words = new Intl.Segmenter(undefined, { granularity: "word" });
const wordBudget = { timeout: 25, maxEditLength: 1000 };

// Markup between the code points of one character can break its rendering,
// even if joining the plain text reproduces every code point correctly.
function cutsCharacter(
  text: string,
  parts: ChangeObject<string>[],
  skip: "added" | "removed",
) {
  const boundaries = characters.segment(text);
  let offset = 0;
  for (const part of parts) {
    if (part[skip]) continue;
    if (offset && boundaries.containing(offset)?.index !== offset) return true;
    offset += part.value.length;
  }
  return false;
}

function compareWords(source: string, revision: string) {
  const parts = diffWordsWithSpace(source, revision, wordBudget);
  if (
    !parts ||
    (!cutsCharacter(source, parts, "added") &&
      !cutsCharacter(revision, parts, "removed"))
  )
    return parts;
  // Segment only when necessary. Splitting an entire long article into
  // language-aware tokens is much more expensive than checking the edits.
  const tokens = (text: string) =>
    Array.from(words.segment(text), (word) => word.segment);
  return diffArrays(tokens(source), tokens(revision), wordBudget)?.map(
    (part) => ({
      ...part,
      value: part.value.join(""),
    }),
  );
}

export function writingComparison(source: string, revision: string) {
  const parts = compareWords(source, revision);
  if (parts) return { parts, byLine: false };
  // A large rewrite can exceed the word budget. Only show a coarser
  // comparison when the two versions share some meaningful context.
  if (!source.includes("\n") && !revision.includes("\n")) return;
  const lines = diffLines(source, revision, {
    timeout: 10,
    maxEditLength: 500,
  });
  if (lines?.some((part) => !part.added && !part.removed && part.value.trim()))
    return { parts: lines, byLine: true };
}
