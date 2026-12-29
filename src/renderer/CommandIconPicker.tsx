import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { isComposing } from "./keyboard";
import { searchIcons } from "./icon-search";
import {
  catalogIcons,
  defaultIconId,
  iconPosition,
  iconSets,
  legacyIcons,
  setLabels,
  type IconSet,
} from "../shared/icons";
import { t } from "../shared/i18n";
import { ActionIcon } from "./ui";

export function CommandIconPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (id: string) => void;
}) {
  const current = defaultIconId[value as (typeof legacyIcons)[number]] ?? value;
  const [draft, setDraft] = useState(current),
    [open, setOpen] = useState(false),
    [query, setQuery] = useState("");
  const [family, setFamily] = useState<"featured" | IconSet>("featured"),
    [page, setPage] = useState(0);
  const [placement, setPlacement] = useState({ above: false, height: 340 });
  const id = useId(),
    root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    grid = useRef<HTMLDivElement>(null),
    search = useRef<HTMLInputElement>(null);
  useEffect(() => setDraft(current), [current]);
  useLayoutEffect(() => {
    if (grid.current) grid.current.scrollTop = 0;
  }, [family, query, page]);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const field = root.current!,
        rect = field.getBoundingClientRect();
      const container = field.closest("main")!.getBoundingClientRect();
      const anchor = trigger.current!.getBoundingClientRect();
      if (anchor.bottom <= container.top || anchor.top >= container.bottom) {
        setOpen(false);
        return;
      }
      const top = rect.top - container.top - 8,
        bottom = container.bottom - rect.bottom - 8;
      const above = bottom < 332 && top > bottom;
      const height = Math.max(90, Math.floor(above ? top : bottom));
      setPlacement((old) =>
        old.above === above && old.height === height ? old : { above, height },
      );
    };
    place();
    document.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    search.current?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const searching = !!query.trim();
  const matches = useMemo(
    () => (open ? searchIcons(query, family) : []),
    [open, query, family],
  );
  const count = (
    !searching && family === "featured" ? catalogIcons : matches
  ).length.toLocaleString(document.documentElement.lang);
  const size = 48,
    pages = Math.ceil(matches.length / size);
  function choose(icon: string) {
    onChange(icon);
    setDraft(icon);
    setOpen(false);
    trigger.current?.focus();
  }
  return (
    <div
      className="field command-icon-field"
      ref={root}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !isComposing(e.nativeEvent)) {
          e.preventDefault();
          setOpen(false);
          setDraft(current);
          trigger.current?.focus();
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <label className="field-label" htmlFor={id}>
        {t("图标")}
      </label>
      <div className="command-icon-input">
        <button
          type="button"
          className="glyph-trigger"
          ref={trigger}
          aria-label={t("选择指令图标")}
          aria-expanded={open}
          title={t("选择指令图标")}
          onClick={() => {
            if (!open) {
              setQuery("");
              setPage(0);
              setFamily("featured");
            }
            setOpen(!open);
          }}
        >
          <ActionIcon icon={value} size={22} />
        </button>
        <input
          id={id}
          aria-label={t("图标 ID")}
          value={draft}
          spellCheck={false}
          maxLength={140}
          aria-invalid={!iconPosition(draft.trim())}
          onChange={(e) => {
            const v = e.target.value.trim();
            setDraft(e.target.value);
            if (iconPosition(v)) onChange(v);
          }}
        />
      </div>
      {draft !== current && !iconPosition(draft.trim()) && (
        <small role="status">
          {t("请输入本地图标库中的完整 ID，例如 tabler:book-2。")}
        </small>
      )}
      {open && (
        <div
          className="glyph-popover"
          data-above={placement.above}
          style={{ maxHeight: placement.height }}
          role="dialog"
          aria-label={t("选择指令图标")}
        >
          <header>
            <strong>{t("选择图标")}</strong>
            <button
              className="icon-button"
              aria-label={t("关闭图标选择器")}
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <X size={15} />
            </button>
          </header>
          <label className="glyph-search">
            <Search size={15} />
            <input
              ref={search}
              aria-label={t("搜索图标")}
              placeholder={t("搜索名称或 Iconify ID")}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
            />
          </label>
          <div className="glyph-families">
            {(["featured", ...iconSets] as const).map((set) => (
              <button
                key={set}
                aria-pressed={family === set}
                onClick={() => {
                  setFamily(set);
                  setPage(0);
                }}
              >
                {set === "featured"
                  ? searching
                    ? t("全部")
                    : t("常用")
                  : setLabels[set]}
              </button>
            ))}
          </div>
          <div
            className="glyph-grid"
            ref={grid}
            role="group"
            aria-label={t("图标候选")}
          >
            {matches.slice(page * size, (page + 1) * size).map((icon) => (
              <button
                key={icon}
                aria-label={icon}
                title={icon}
                aria-pressed={icon === current}
                onClick={() => choose(icon)}
              >
                <ActionIcon icon={icon} size={20} />
              </button>
            ))}
            {!matches.length && (
              <div role="status" className="glyph-empty">
                {t("没有匹配的图标")}
              </div>
            )}
          </div>
          <footer>
            <span role="status">
              {!searching
                ? t("本地图标 {0} 个", count)
                : matches.length === 1
                  ? t("找到 1 个图标")
                  : t("找到 {0} 个图标", count)}
            </span>
            {pages > 1 && (
              <>
                <span className="grow" />
                {/* A native disabled button blurs on the last step, dismissing the popover. */}
                <button
                  className="icon-button"
                  aria-label={t("上一页")}
                  aria-disabled={!page}
                  tabIndex={page ? 0 : -1}
                  onClick={() => {
                    if (page > 0) setPage(page - 1);
                  }}
                >
                  <ChevronLeft size={14} />
                </button>
                <small>
                  {page + 1}/{pages}
                </small>
                <button
                  className="icon-button"
                  aria-label={t("下一页")}
                  aria-disabled={page >= pages - 1}
                  tabIndex={page < pages - 1 ? 0 : -1}
                  onClick={() => {
                    if (page < pages - 1) setPage(page + 1);
                  }}
                >
                  <ChevronRight size={14} />
                </button>
              </>
            )}
          </footer>
        </div>
      )}
    </div>
  );
}
