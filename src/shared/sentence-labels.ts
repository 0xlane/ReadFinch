import type { Annotation } from "./annotations";
import { t } from "./i18n";

type Mark = Partial<Annotation>;

// Older saved analyses used localized role names instead of type codes.
const roles: [string, string, string?][] = [
  ["subject", "主语", "主语从句"],
  ["predicate", "谓语"],
  ["object", "宾语", "宾语从句"],
  ["complement", "补语", "表语从句"],
  ["attributive", "定语", "定语从句"],
  ["adverbial", "状语", "状语从句"],
  ["appositive", "同位语", "同位语从句"],
  ["connector", "连接词"],
];

const adverbialClauses: Record<string, string> = {
  time: "时间状语从句",
  place: "地点状语从句",
  cause: "原因状语从句",
  condition: "条件状语从句",
  concession: "让步状语从句",
  purpose: "目的状语从句",
  result: "结果状语从句",
  manner: "方式状语从句",
  comparison: "比较状语从句",
};

function roleEntry({ role, type }: Mark) {
  const key = role || type;
  return (
    key &&
    roles.find(
      ([code, label, clause]) =>
        key === code || key === label || key === clause,
    )
  );
}

export function isSentenceClause(mark: Mark) {
  const key = mark.role || mark.type;
  return (
    mark.form === "clause" ||
    key === "从句" ||
    (!!key && roles.some(([, , clause]) => clause === key))
  );
}

export function isSentenceModifier(mark: Mark) {
  return (
    isSentenceClause(mark) ||
    ["attributive", "adverbial", "appositive"].includes(
      roleEntry(mark)?.[0] ?? "",
    )
  );
}

export function sentenceRole(mark: Mark) {
  const entry = roleEntry(mark);
  const { role, sense } = mark;
  const isClause = isSentenceClause(mark);
  if (!entry)
    return isClause && (!role || role === "从句")
      ? t("从句")
      : role || t("句子成分");
  const [code, label, clause] = entry;
  if (!isClause) return t(label);
  if (code === "adverbial" && sense && Object.hasOwn(adverbialClauses, sense))
    return t(adverbialClauses[sense]);
  return t(clause ?? "从句");
}
