import { resultLanguageName } from "../shared/languages";

// Prefer the language actually displayed after automatic target switching.
// Missing detection is not evidence that the source was English.
export function reverseLanguages(
  source: string,
  detected: string | undefined,
  target: string,
) {
  const known = source === "auto" ? detected : source;
  if (!known || ["und", "auto", "system"].includes(known)) return;
  const next = resultLanguageName(known === "zh" ? "zh-CN" : known);
  const current = resultLanguageName(target);
  if (next.toLowerCase() === current.toLowerCase()) return;
  return { source: current, target: next };
}
