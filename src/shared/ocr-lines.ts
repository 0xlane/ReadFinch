// OCR cannot reliably distinguish wrapped prose from separate entries. Leave
// the whole block alone when a line looks like a list, code or a reference.
const codeOrPath = /^(?: {2}| ?\t)|[{};]|[A-Za-z]:\\|\/\w+\//m;
const bullet = /^ *[-*#>•‣◦▪▫●○■□①-⑳]/m;
const numbered =
  /^ *(?:\p{Nd}+[.)）．、]|[一二三四五六七八九十百]+、|[(（](?:[\p{Nd}一二三四五六七八九十百]+|[a-zA-Z])[)）])/mu;
const linkOrTime = /^ *(?:https?:\/\/|www\.|\[?\d{1,2}:\d{2}(?=[:\]\s]|$))/im;
const unspaced =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}，！？：；（）…—“”‘’]/u;

function joinBoundary(_: string, left: string, right: string) {
  if (
    /[\s\p{Ps}“‘]/u.test(left) ||
    /[\p{Pe}.,!?%:，。！？：；、…％”’]/u.test(right) ||
    (unspaced.test(left) && unspaced.test(right))
  )
    return left;
  return left + " ";
}

export function cleanupLines(text: string) {
  // Retain the separators themselves, including any whitespace or extra blank lines.
  return text
    .split(/(\r?\n\s*\n)/)
    .map((block, index) => {
      if (
        index % 2 ||
        !block.includes("\n") ||
        codeOrPath.test(block) ||
        bullet.test(block) ||
        numbered.test(block) ||
        linkOrTime.test(block)
      )
        return block;
      // Keep the original hyphen. It may belong to a compound word.
      return block
        .replace(/(?<=\p{L}[-‐‑\u00ad])\r?\n(?=\p{L})/gu, "")
        .replace(/([^\r\n])\r?\n(?=(\S))/gu, joinBoundary);
    })
    .join("");
}
