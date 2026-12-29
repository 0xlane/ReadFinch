import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { guardToggleKey, isComposing } from "./keyboard";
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

const columns = 6;
const pageSize = columns * 8;
const iconId = (value: string) =>
  defaultIconId[value as (typeof legacyIcons)[number]] ?? value;
const normalizedId = (value: string) =>
  value.normalize("NFKC").trim().toLowerCase();

export function CommandIconPicker({
  value,
  onChange,
  onDraftChange,
}: {
  value: string;
  onChange: (id: string) => void;
  onDraftChange: (invalid: boolean) => void;
}) {
  const current = iconId(value);
  const editing = useRef<{ original: string; applied: string } | null>(null);
  const [draft, setDraft] = useState(current),
    [open, setOpen] = useState(false),
    [query, setQuery] = useState("");
  const [family, setFamily] = useState<"featured" | IconSet>("featured"),
    [page, setPage] = useState(0);
  const [focusedIcon, setFocusedIcon] = useState("");
  const pendingFocus = useRef<number | null>(null);
  const [placement, setPlacement] = useState({ above: false, height: 340 });
  const id = useId(),
    root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    grid = useRef<HTMLDivElement>(null),
    search = useRef<HTMLInputElement>(null);
  const valid = !!iconPosition(normalizedId(draft));
  useLayoutEffect(() => {
    if (valid) return;
    onDraftChange(true);
    return () => onDraftChange(false);
  }, [valid, onDraftChange]);
  useEffect(() => {
    if (editing.current?.applied === value) return;
    editing.current = null;
    setDraft(current);
  }, [value, current]);
  function editIcon(raw: string) {
    setDraft(raw);
    // A prefix can be an icon of its own (e.g. tabler:book vs tabler:book-2).
    // Keep the pre-edit icon when a longer ID is invalid or cancelled.
    const session = (editing.current ??= { original: value, applied: value });
    const id = normalizedId(raw);
    const next =
      iconPosition(id) && id !== iconId(session.original)
        ? id
        : session.original;
    if (session.applied === next) return;
    session.applied = next;
    onChange(next);
  }
  useLayoutEffect(() => {
    if (grid.current) grid.current.scrollTop = 0;
    if (pendingFocus.current !== null) {
      focusIcon(pendingFocus.current);
      pendingFocus.current = null;
    }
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
  const pages = Math.ceil(matches.length / pageSize);
  const start = page * pageSize;
  const visible = matches.slice(start, start + pageSize);
  const tabStop = visible.includes(focusedIcon)
    ? focusedIcon
    : !searching && visible.includes(current)
      ? current
      : visible[0];
  function focusIcon(index: number) {
    const button = grid.current?.querySelectorAll("button")[index];
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest" });
  }
  function navigate(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    guardToggleKey(e);
    if (
      isComposing(e.nativeEvent) ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey
    )
      return;
    const position = start + index;
    let next: number;
    switch (e.key) {
      case "ArrowRight":
        next = position + 1;
        break;
      case "ArrowLeft":
        next = position - 1;
        break;
      case "ArrowDown":
        next =
          position - (position % columns) + columns < matches.length
            ? position + columns
            : position;
        break;
      case "ArrowUp":
        if (position < columns) {
          e.preventDefault();
          search.current?.focus({ preventScroll: true });
          return;
        }
        next = position - columns;
        break;
      case "Home":
        next = start;
        break;
      case "End":
        next = start + visible.length - 1;
        break;
      case "PageDown":
        next = position + pageSize;
        break;
      case "PageUp":
        next = position - pageSize;
        break;
      default:
        return;
    }
    e.preventDefault();
    next = Math.max(0, Math.min(next, matches.length - 1));
    const nextPage = Math.floor(next / pageSize);
    if (nextPage === page) focusIcon(next - start);
    else {
      pendingFocus.current = next % pageSize;
      setPage(nextPage);
    }
  }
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
          const original = editing.current?.original ?? value;
          editing.current = null;
          if (original !== value) onChange(original);
          setDraft(iconId(original));
          trigger.current?.focus();
        }
      }}
      onBlur={(e) => {
        if (
          pendingFocus.current === null &&
          !e.currentTarget.contains(e.relatedTarget)
        )
          setOpen(false);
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
          aria-haspopup="dialog"
          title={t("选择指令图标")}
          onKeyDown={guardToggleKey}
          onClick={() => {
            if (!open) {
              setQuery("");
              setPage(0);
              setFamily("featured");
              setFocusedIcon("");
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
          aria-invalid={!valid}
          aria-describedby={!valid ? id + "-error" : undefined}
          onFocus={() => setOpen(false)}
          onBlur={() => {
            if (editing.current && valid) setDraft(normalizedId(draft));
            editing.current = null;
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || isComposing(e.nativeEvent)) return;
            e.preventDefault();
            if (valid) trigger.current?.focus();
          }}
          onCompositionEnd={(e) => editIcon(e.currentTarget.value)}
          onChange={(e) => {
            if ((e.nativeEvent as InputEvent).isComposing)
              setDraft(e.target.value);
            else editIcon(e.target.value);
          }}
        />
      </div>
      {!valid && (
        <small id={id + "-error"} role="status">
          {t(
            "图标 ID 无效，已保留原图标。请输入完整的本地 ID，例如 tabler:book-2。",
          )}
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
              aria-controls={id + "-icons"}
              aria-keyshortcuts="ArrowDown Enter"
              placeholder={t("搜索名称或 Iconify ID")}
              value={query}
              onKeyDown={(e) => {
                if (
                  isComposing(e.nativeEvent) ||
                  e.altKey ||
                  e.ctrlKey ||
                  e.metaKey ||
                  e.shiftKey ||
                  !visible.length
                )
                  return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  focusIcon(searching ? 0 : visible.indexOf(tabStop));
                }
                if (e.key === "Enter" && searching) {
                  e.preventDefault();
                  if (!e.repeat) choose(visible[0]);
                }
              }}
              onChange={(e) => {
                setFocusedIcon("");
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
            id={id + "-icons"}
            ref={grid}
            data-searching={searching}
            role="group"
            aria-label={t("图标候选")}
          >
            {visible.map((icon, index) => (
              <button
                key={icon}
                aria-label={icon}
                title={icon}
                aria-pressed={icon === current}
                tabIndex={icon === tabStop ? 0 : -1}
                onFocus={() => setFocusedIcon(icon)}
                onKeyDown={(e) => navigate(e, index)}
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
