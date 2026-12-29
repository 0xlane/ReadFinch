import { t } from "../shared/i18n";
import { spaceLabel } from "../shared/writing-format";
import type { writingComparison } from "../shared/writing-comparison";

type Comparison = NonNullable<ReturnType<typeof writingComparison>>;

function renderChange(part: Comparison["parts"][number], index: number) {
  if (part.formatting)
    return part.removed ? null : (
      <span key={index} title={t("仅调整了字符格式")}>
        {part.value}
      </span>
    );
  if (!part.added && !part.removed)
    return <span key={index}>{part.value}</span>;
  const Tag = part.added ? "ins" : "del";
  // Label invisible edits without adding the labels to the actual text.
  const label = spaceLabel(part.value);
  if (!label) return <Tag key={index}>{part.value}</Tag>;
  return (
    <Tag
      key={index}
      aria-label={t(part.added ? "插入{0}" : "删除{0}", label)}
      data-space={(part.added ? "+ " : "− ") + label}
    >
      <span>{part.value}</span>
    </Tag>
  );
}

export function WritingDiff({
  comparison,
  open,
  onOpen,
}: {
  comparison: Comparison;
  open: boolean;
  onOpen: (value: boolean) => void;
}) {
  const { byLine, parts } = comparison;
  const spacing = parts.every(
    (part) =>
      part.formatting || (!part.added && !part.removed) || !part.value.trim(),
  );
  return (
    <details open={open} onToggle={(e) => onOpen(e.currentTarget.open)}>
      <summary>
        {t(
          spacing
            ? "查看间距和换行调整"
            : byLine
              ? "按段落查看修改对比"
              : "查看修改对比",
        )}
      </summary>
      <div className="diff" data-lines={byLine}>
        {open && parts.map(renderChange)}
      </div>
    </details>
  );
}
