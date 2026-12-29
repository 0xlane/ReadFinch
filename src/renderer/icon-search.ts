import {
  catalogIcons,
  featuredIcons,
  iconSets,
  setLabels,
  type IconSet,
} from "../shared/icons";

const aliases: Record<string, string> = {
  书: "book",
  笔记: "note",
  语言: "language",
  翻译: "translat",
  写作: "pencil",
  词典: "dictionary",
  代码: "code",
  学习: "school",
  聊天: "message",
  收藏: "bookmark",
  爱心: "heart",
  星: "star",
  灯: "bulb",
  科学: "science",
  音乐: "music",
  动物: "animal",
  植物: "plant",
  花: "flower",
  相机: "camera",
  图片: "photo",
  时间: "clock",
  天气: "cloud",
  箭头: "arrow",
  颜色: "color",
  工具: "tool",
  文件: "file",
};
const keywords = new Map([
  ...featuredIcons.map(
    ({ id, zh }) => [zh, id.slice(id.indexOf(":") + 1)] as const,
  ),
  ...Object.entries(aliases),
]);

const featured = featuredIcons.map(({ id }) => id);

// The first tab opens on Read Frog's curated icons. Typing there searches
// every collection, while selecting a specific family keeps that filter.
export function searchIcons(query: string, family: "featured" | IconSet) {
  const input = query.normalize("NFKC").trim().toLowerCase();
  if (!input)
    return family === "featured"
      ? featured
      : catalogIcons.filter((id) => id.startsWith(family + ":"));
  const words = input.split(/[\s:]+/).filter(Boolean);
  const prefix = iconSets.find(
    (set) => words[0] === set || words[0] === setLabels[set].toLowerCase(),
  );
  if (prefix) words.shift();
  const set = family === "featured" ? prefix : family;
  if (prefix && set !== prefix) return [];
  if (!words.length)
    return set ? catalogIcons.filter((id) => id.startsWith(set + ":")) : [];
  const terms = words.map((word) => keywords.get(word) ?? word);
  const name = terms.join("-");
  const localized = new Set(
    featuredIcons
      .filter((icon) => icon.zh.includes(input))
      .map((icon) => icon.id),
  );
  const exact: string[] = [],
    leading: string[] = [],
    related: string[] = [],
    prefixes: string[] = [],
    partial: string[] = [];
  for (const id of catalogIcons) {
    if (set && !id.startsWith(set + ":")) continue;
    const icon = id.slice(id.indexOf(":") + 1);
    if (icon === name) exact.push(id);
    else if (localized.has(id) || icon.startsWith(name + "-")) leading.push(id);
    else if (terms.every((term) => icon.includes(term))) {
      const parts = icon.split("-");
      if (terms.every((term) => parts.includes(term))) related.push(id);
      else if (icon.startsWith(name)) prefixes.push(id);
      else partial.push(id);
    }
  }
  return [...exact, ...leading, ...related, ...prefixes, ...partial];
}
