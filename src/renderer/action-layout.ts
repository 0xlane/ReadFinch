import { Liquid } from "liquidjs";
import DOMPurify from "dompurify";
import {
  defaultLayout,
  displayFields,
  MAX_LAYOUT_LENGTH,
  type OutputView,
  type FieldValues,
} from "../shared/action-output";
import { t } from "../shared/i18n";

const purifier = DOMPurify(window);
// These attributes carry plain text for React components and speech, never URLs
// or executable markup. Tokenize them while sanitizing the surrounding layout.
const textAttributes = new Set([
  "data-original",
  "data-setting",
  "data-revision",
  "data-summary",
  "data-marks",
  "data-speak",
  "data-speak-lang",
]);
const engine = new Liquid({
  templates: {},
  ownPropertyOnly: true,
  strictFilters: true,
  outputEscape: "escape",
  parseLimit: MAX_LAYOUT_LENGTH,
  renderLimit: 65,
  memoryLimit: 1_000_000,
});
const tags = new Set([
  "for",
  "if",
  "elsif",
  "else",
  "unless",
  "case",
  "assign",
  "break",
  "continue",
  "comment",
]);
for (const key of Object.keys(engine.tags))
  if (!tags.has(key)) delete engine.tags[key];
const filters = new Set([
  "default",
  "strip",
  "size",
  "upcase",
  "downcase",
  "capitalize",
  "truncate",
  "split",
  "join",
  "first",
  "last",
  "round",
  "plus",
  "minus",
  "times",
  "divided_by",
  "replace",
  "escape",
]);
for (const key of Object.keys(engine.filters))
  if (!filters.has(key)) delete engine.filters[key];
engine.registerFilter("lines", (v: unknown) => String(v ?? "").split(/\r?\n/));
engine.registerFilter("newline_to_br", {
  raw: true,
  handler: (v: unknown) =>
    String(v ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;")
      .replace(/\r?\n/g, "<br>"),
});

const allowedTags =
  "article section header footer main aside div span p small strong b i em u s mark sub sup h1 h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote pre code hr br table thead tbody tr th td details summary button ruby rt rp".split(
    " ",
  );
export function unusedFields(
  source: string,
  fields: OutputView["outputSchema"],
) {
  try {
    const paths = engine.globalVariableSegmentsSync(source || defaultLayout);
    if (paths.some((p) => p[0] === "ctx" && p[1] === "fields")) return [];
    return fields.filter((f) => !paths.some((p) => p[0] === f.name));
  } catch {
    return [];
  }
}
const allowedAttributes =
  "class title aria-label open style data-speak data-speak-lang data-speak-autoplay data-marks data-writing data-sentence data-original data-setting data-revision data-summary".split(
    " ",
  );
const properties =
  /^(?:color|background-color|border(?:-(?:top|left|bottom|right|block|inline))?(?:-(?:color|style|width|radius))?|border-radius|padding(?:-[\w-]+)?|margin(?:-[\w-]+)?|font(?:-(?:size|weight|style|family))?|line-height|letter-spacing|text-(?:align|decoration|transform)|white-space|overflow-wrap|display|flex(?:-[\w-]+)?|align-items|justify-content|gap|grid-template-columns|max-width|width|opacity|list-style-type)$/;
function safeDeclarations(declaration: CSSStyleDeclaration) {
  const allowed = document.createElement("span").style;
  for (const name of declaration) {
    const value = declaration.getPropertyValue(name);
    if (
      properties.test(name) &&
      !/[\\@]|url\s*\(|image(?:-set)?\s*\(|attr\s*\(|(?:element|paint|cross-fade)\s*\(/i.test(
        value,
      )
    )
      allowed.setProperty(name, value);
  }
  return allowed.cssText;
}
function cleanStyles(raw: string) {
  if (/[\\@]/.test(raw)) return "";
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(raw);
  return [...sheet.cssRules]
    .flatMap((rule) => {
      if (
        !(rule instanceof CSSStyleRule) ||
        /::|:host-context|:has\(/i.test(rule.selectorText)
      )
        return [];
      const selector = rule.selectorText.replace(
        /:host(?:\(([^)]+)\))?/g,
        (_, s) => ".action-card" + (s ?? ""),
      );
      return selector + "{" + safeDeclarations(rule.style) + "}";
    })
    .join("\n");
}
// A valid conditional may hide every field, for example after deleting
// the field it tests. Reveal the model output only on request. The source
// is already visible above the result in both the panel and saved notes.
function emptyLayout(fields: ReturnType<typeof displayFields>) {
  const values = fields.filter(
    ({ source, value }) =>
      source === "model" && value != null && String(value).trim(),
  );
  if (!values.length) {
    const notice = document.createElement("small");
    notice.textContent = t("没有可显示的输出字段。");
    return notice;
  }
  const list = document.createElement("details");
  list.className = "layout-fields";
  const summary = document.createElement("summary");
  summary.textContent = t("查看版式中未显示的结果");
  list.append(summary);
  for (const field of values) {
    const section = document.createElement("section");
    const label = document.createElement("small");
    label.textContent = field.name;
    const text = document.createElement("p");
    text.textContent = String(field.value);
    section.append(label, text);
    list.append(section);
  }
  return list;
}
export function renderCard(
  view: OutputView,
  values: FieldValues,
  selection: string,
  targetLanguage: string,
  status: string,
) {
  const fields = displayFields(view.outputSchema, values, selection);
  const context = {
    ...Object.fromEntries(fields.map((f) => [f.name, f.value])),
    ctx: { fields, selection, targetLanguage, status },
  };
  let css = "",
    warning = "";
  const source = (view.layout?.trim() || defaultLayout).replace(
    /<style\b[^>]*>([\s\S]*?)<\/style>/gi,
    (_, s) => {
      css += cleanStyles(s);
      return "";
    },
  );
  let html: string;
  try {
    html = engine.parseAndRenderSync(source, context);
    if (html.length > 1_000_000) throw Error(t("版式输出过长"));
  } catch (e) {
    warning =
      t("版式无法显示，已使用字段列表。") +
      " " +
      String((e as Error).message)
        .split("\n")[0]
        .slice(0, 160);
    html = engine.parseAndRenderSync(defaultLayout, context);
    css = "";
  }
  const attributeValues = new Map<string, string>();
  purifier.addHook("uponSanitizeAttribute", (node, data) => {
    if (!textAttributes.has(data.attrName)) return;
    const token = "readfinch-text-" + attributeValues.size;
    attributeValues.set(
      token,
      node.getAttribute(data.attrName) ?? data.attrValue,
    );
    data.attrValue = token;
  });
  let body: DocumentFragment;
  try {
    body = purifier.sanitize(html, {
      ALLOWED_TAGS: allowedTags,
      ALLOWED_ATTR: allowedAttributes,
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
      RETURN_DOM_FRAGMENT: true,
    });
  } finally {
    purifier.removeHook("uponSanitizeAttribute");
  }
  const removed = purifier.removed.some(
    (x) => !("element" in x) || x.element.nodeName !== "BODY",
  );
  for (const element of body.querySelectorAll("*")) {
    for (const name of textAttributes) {
      const token = element.getAttribute(name);
      if (token !== null && attributeValues.has(token))
        element.setAttribute(name, attributeValues.get(token)!);
    }
  }
  for (const element of body.querySelectorAll<HTMLElement>("[style]"))
    element.style.cssText = safeDeclarations(element.style);
  // A speech-only card or an annotation slot can be useful without text.
  // Wait for completion so conditional sections can fill in as usual.
  if (
    status === "done" &&
    !body.textContent?.trim() &&
    !body.querySelector(
      "button, details, [data-speak], [data-speak-autoplay], [data-writing], [data-sentence]",
    )
  ) {
    css = "";
    body.replaceChildren(emptyLayout(fields));
  }
  return {
    body,
    css,
    warning: warning || (removed ? t("已移除版式中不支持的标签或属性。") : ""),
  };
}
