// OCR cannot reliably distinguish wrapped prose from separate entries. Leave
// the whole block alone when a line looks like a list, code or a reference.
const codeOrPath = /^(?: {2}| ?\t)|[{};]|[A-Za-z]:\\|\/\w+\//m;
const bullet = /^ *[-*#>•‣◦▪▫●○■□①-⑳]/m;
const numbered =
  /^ *(?:\p{Nd}+[.)）．、]|[一二三四五六七八九十百]+、|[(（](?:[\p{Nd}一二三四五六七八九十百]+|[a-zA-Z])[)）])/mu;
const linkOrTime = /^ *(?:https?:\/\/|www\.|\[?\d{1,2}:\d{2}(?=[:\]\s]|$))/im;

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
      return block
        .replace(/([\u3400-\u9fff])\r?\n(?=[\u3400-\u9fff])/g, "$1")
        .replace(/([^\r\n])\r?\n(?=\S)/g, "$1 ");
    })
    .join("");
}
