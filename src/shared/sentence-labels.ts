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

const forms: Record<string, string> = {
  infinitive: "不定式",
  gerund: "动名词",
  "present-participle": "现在分词",
  "past-participle": "过去分词",
};

const senses: Record<string, string> = {
  time: "表示时间",
  place: "表示地点",
  cause: "表示原因",
  condition: "表示条件",
  concession: "表示让步",
  purpose: "表示目的",
  result: "表示结果",
  manner: "表示方式",
  comparison: "表示比较",
};

const obstacles: Record<string, string> = {
  inversion: "倒装",
  fronting: "成分前置",
  ellipsis: "省略",
  passive: "被动语态",
  subjunctive: "虚拟语气",
  parenthesis: "插入语",
  "dummy-it": "形式主语 it",
  "postponed-subject": "后置主语",
  cleft: "强调句",
  comparison: "比较结构",
  negation: "否定结构",
  split: "分离结构",
  idiom: "习语",
};

export function sentenceDetails({
  form,
  sense,
  head,
  obstacle,
  restore,
}: Mark) {
  const phrase = form && Object.hasOwn(forms, form) ? t(forms[form]) : "";
  const meaning =
    phrase && sense && Object.hasOwn(senses, sense) ? t(senses[sense]) : "";
  // Some profiles supply a full explanation instead of a difficulty code.
  const difficulty =
    obstacle && Object.hasOwn(obstacles, obstacle)
      ? t(obstacles[obstacle])
      : obstacle;
  return {
    form: [phrase, meaning].filter(Boolean).join(" · "),
    head: head && t("关联词") + " · " + head,
    obstacle: difficulty && t("难点") + " · " + difficulty,
    restore: restore && t("还原") + " · " + restore,
  };
}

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

export function sentenceRoleCode(mark: Mark) {
  return roleEntry(mark)?.[0];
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
      sentenceRoleCode(mark) ?? "",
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
