import { t } from "../shared/i18n";
import { isComposing } from "./keyboard";
import {
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  Fragment,
} from "react";
import { Check, ChevronDown, RefreshCw } from "lucide-react";
import type { Config, TextProfile } from "../shared/config";
import { canDiscoverModels } from "../shared/provider-presets";
import {
  catalogKey,
  lostModelAssignments,
  modelOptions,
} from "../shared/models";
import {
  chooseProviderModel,
  modelFields,
  toggleCustomModel,
} from "../shared/provider-model";
import { ModelBadge, ModelSummary, modelKindLabel } from "./ModelCapability";
import { ProviderErrorNotice } from "./ProviderNotifications";
import {
  bundledDirectory,
  modelKind,
  withCatalogMatch,
} from "../shared/model-capabilities";
import type { ModelDirectory } from "../shared/model-directory";

export type ModelCatalogAccess = {
  directory?: ModelDirectory;
  catalogs: Partial<Record<string, string[] | null>>;
  restoreModels: (scope: string) => Promise<void>;
  fetchModels?: (
    providerId: string,
    expectedScope: string,
  ) => Promise<string[]>;
};
export function ModelPicker({
  config,
  provider,
  onChange,
  onDraft,
  label,
  placeholder,
  catalogs,
  restoreModels,
  fetchModels,
  directory = bundledDirectory,
}: ModelCatalogAccess & {
  config: Config;
  provider: TextProfile;
  onChange: (provider: TextProfile) => void;
  onDraft: (pending: boolean) => void;
  label: string;
  placeholder: string;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const fetchButton = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [empty, setEmpty] = useState(false);
  const key = catalogKey(provider);
  const currentKey = useRef(key);
  currentKey.current = key;
  const custom = provider.customModel;
  const editStart = useRef<ReturnType<typeof modelFields>>(undefined);
  const [draft, setDraft] = useState<string>();
  const preview =
    draft !== undefined && custom
      ? chooseProviderModel(provider, draft, true, directory)
      : undefined;
  const lost = preview ? lostModelAssignments(config, preview) : [];
  const refreshed = withCatalogMatch(provider, directory);
  const directoryConflict =
    refreshed !== provider &&
    lostModelAssignments(config, refreshed).length > 0;
  const pending = !!preview;
  useLayoutEffect(() => {
    if (!pending) return;
    onDraft(true);
    return () => onDraft(false);
  }, [pending, onDraft]);
  useEffect(() => {
    if (!pending || open) return;
    const timer = setTimeout(() => {
      const field = root.current;
      if (field?.contains(document.activeElement))
        field.scrollIntoView({ block: "nearest" });
    }, 160);
    return () => clearTimeout(timer);
  }, [pending, open, draft, lost.length]);
  const ids = catalogs[key];
  const ready = ids !== undefined;
  const emptyMessage = t("接口未返回模型，可直接输入自定义 ID。");
  const options = ready
    ? modelOptions(config, provider.id, ids ?? undefined, directory)
    : [];
  const ordered = [
    ...options.filter((m) => m.kind === "vision"),
    ...options.filter((m) => m.kind === "text"),
    ...options.filter((m) => m.kind === "speech"),
    ...options.filter((m) => !m.kind),
  ];
  const choices = ordered.filter((m) =>
    m.id.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const manual = query.trim();
  const canAdd =
    ready &&
    !custom &&
    !!manual &&
    !/\s/.test(manual) &&
    !choices.some((m) => m.id === manual);
  const count = choices.length + Number(canAdd);
  // Catalogs can list a variant before its base model (for example, "-pro").
  const preferred = manual || provider.model;
  const preferredIndex = choices.findIndex((m) => m.id === preferred);
  // A network response can insert or reorder options under the keyboard cursor.
  const selectedIndex =
    highlighted === null
      ? -1
      : canAdd && highlighted === manual
        ? choices.length
        : choices.findIndex((m) => m.id === highlighted);
  const active =
    selectedIndex >= 0
      ? selectedIndex
      : Math.min(Math.max(0, preferredIndex), count - 1);
  function highlight(index: number) {
    setHighlighted(choices[index]?.id ?? (canAdd ? manual : null));
  }
  function place() {
    const rect = input.current!.getBoundingClientRect();
    const top =
      input.current!.closest("main")?.getBoundingClientRect().top ?? 0;
    setAbove(
      innerHeight - rect.bottom < 220 &&
        rect.top - top > innerHeight - rect.bottom,
    );
  }
  function close() {
    setOpen(false);
    setEditing(false);
    setQuery("");
  }
  function show() {
    if (open) return;
    if (!ready) void restoreModels(key);
    place();
    setOpen(true);
    setQuery("");
    setEditing(false);
    setHighlighted(null);
  }
  function focusAndShow() {
    const field = input.current;
    if (!field) return;
    // Fresh focus on a non-custom field already opens the list via onFocus.
    if (document.activeElement === field || custom) show();
    field.focus({ preventScroll: true });
  }
  function choose(model: string, manualChoice = false) {
    setDraft(undefined);
    editStart.current = undefined;
    onChange(chooseProviderModel(provider, model, manualChoice, directory));
    close();
    setError("");
    setEmpty(false);
    input.current?.focus({ preventScroll: true });
  }
  function editCustom(value: string) {
    // A prefix can be a real model of another kind (e.g. tts-1-private).
    // Keep the account's bindings and pre-edit ID while it is unconfirmed.
    const original = {
      ...provider,
      ...(editStart.current ??= modelFields(provider)),
    };
    const next = chooseProviderModel(original, value, true, directory);
    if (lostModelAssignments(config, next).length) {
      setDraft(value);
      if (provider.model !== original.model) onChange(original);
    } else {
      setDraft(undefined);
      onChange(next);
    }
  }
  function cancelDraft() {
    setDraft(undefined);
    editStart.current = undefined;
    close();
    input.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    currentKey.current = key;
    setDraft(undefined);
    editStart.current = undefined;
    close();
    setError("");
    setEmpty(false);
    setBusy(false);
    return () => {
      currentKey.current = "";
    };
  }, [key]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);
  useEffect(() => {
    if (!open || active < 0) return;
    const frame = requestAnimationFrame(() => {
      const row = document.getElementById(id + "-" + active);
      const list = row?.parentElement?.closest(
        '[role="listbox"]',
      ) as HTMLElement | null;
      if (!row || !list) return;
      if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
      else if (
        row.offsetTop + row.offsetHeight >
        list.scrollTop + list.clientHeight
      )
        list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [open, active, id, query, ids]);
  async function refresh() {
    if (!fetchModels || busy) return;
    const scope = key;
    // Open in response to the click. Completion must never steal focus,
    // erase a newer search or undo Escape.
    focusAndShow();
    setBusy(true);
    setError("");
    setEmpty(false);
    try {
      const models = await fetchModels(provider.id, scope);
      if (currentKey.current !== scope) return;
      setEmpty(models.length === 0);
    } catch (e) {
      if (currentKey.current === scope) setError((e as Error).message);
    } finally {
      if (currentKey.current === scope) setBusy(false);
    }
  }
  return (
    <div
      className="model-input-field"
      ref={root}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close();
      }}
    >
      <div className="provider-field-heading">
        <span>{label}</span>
        <div className="provider-model-tools">
          {fetchModels && canDiscoverModels(provider) && (
            <button
              type="button"
              className="model-fetch-button"
              ref={fetchButton}
              disabled={busy}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void refresh()}
            >
              <RefreshCw size={13} className={busy ? "spin" : ""} />
              {t(busy ? "获取中…" : "获取模型列表")}
            </button>
          )}
        </div>
      </div>
      <div className="model-anchor">
        <input
          ref={input}
          role="combobox"
          aria-label={custom ? t("自定义模型 ID") : label}
          maxLength={200}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={id}
          aria-activedescendant={
            open && active >= 0 ? id + "-" + active : undefined
          }
          placeholder={
            custom ? t("输入自定义模型 ID") : open ? t("搜索模型") : placeholder
          }
          value={
            custom
              ? (draft ?? provider.model)
              : open && editing
                ? query
                : provider.model
          }
          onFocus={(e) => {
            if (!custom) {
              show();
              e.currentTarget.select();
            }
          }}
          onClick={() => {
            if (!custom) show();
          }}
          onChange={(e) => {
            if (custom) editCustom(e.target.value);
            else show();
            setQuery(e.target.value);
            setEditing(true);
            setHighlighted(null);
          }}
          onBlur={(e) => {
            if (custom && e.target.value !== e.target.value.trim())
              editCustom(e.target.value.trim());
            editStart.current = undefined;
          }}
          onKeyDown={(e) => {
            if (isComposing(e.nativeEvent)) return;
            if (e.key === "Escape") {
              e.preventDefault();
              if (!open && preview) cancelDraft();
              else close();
              return;
            }
            if (e.key === "Enter" && !open && preview) {
              e.preventDefault();
              if (!e.repeat) choose(preview.model.trim(), true);
              return;
            }
            if (e.key === "Enter" && open && active >= 0) {
              e.preventDefault();
              const option = choices[active];
              choose(option?.id ?? manual, !option);
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (!open) show();
              else
                highlight(
                  Math.max(
                    0,
                    Math.min(
                      count - 1,
                      active + (e.key === "ArrowDown" ? 1 : -1),
                    ),
                  ),
                );
            }
            if (open && (e.key === "Home" || e.key === "End")) {
              e.preventDefault();
              highlight(e.key === "Home" ? 0 : Math.max(0, count - 1));
            }
          }}
        />
        <button
          type="button"
          className="model-chevron"
          aria-label={t(open ? "收起模型列表" : "展开模型列表")}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (open) close();
            else focusAndShow();
          }}
        >
          <ChevronDown size={15} />
        </button>
        {open && (
          <div className="model-dropdown" data-above={above}>
            <div role="listbox" id={id} aria-label={t("模型候选")}>
              {choices.map((m, i) => (
                <Fragment key={m.id}>
                  {(i === 0 || choices[i - 1]?.kind !== m.kind) && (
                    <div className="model-group-label">
                      {m.kind ? modelKindLabel(m.kind) : t("其他模型")}
                    </div>
                  )}
                  <button
                    type="button"
                    role="option"
                    id={id + "-" + i}
                    tabIndex={-1}
                    aria-selected={m.id === provider.model}
                    data-active={i === active}
                    onMouseDown={(e) => e.preventDefault()}
                    onPointerMove={() => setHighlighted(m.id)}
                    onClick={() => choose(m.id)}
                  >
                    <span>{m.id}</span>
                    <ModelBadge kind={m.kind} compact />
                    {m.id === provider.model && <Check size={14} />}
                  </button>
                </Fragment>
              ))}
              {canAdd && (
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  tabIndex={-1}
                  id={id + "-" + choices.length}
                  data-active={active === choices.length}
                  onMouseDown={(e) => e.preventDefault()}
                  onPointerMove={() => setHighlighted(manual)}
                  onClick={() => choose(manual, true)}
                >
                  <span>{t("使用自定义 ID「{0}」", manual)}</span>
                </button>
              )}
              {!count && (
                <p role="status">
                  {!ready || busy
                    ? t("获取中…")
                    : ids?.length === 0
                      ? emptyMessage
                      : t("没有匹配的模型，可直接输入自定义 ID。")}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
      <div className="model-input-meta">
        <label className="custom-model-check">
          <input
            type="checkbox"
            checked={custom}
            onChange={(e) => {
              close();
              setDraft(undefined);
              editStart.current = undefined;
              setError("");
              setEmpty(false);
              onChange(
                toggleCustomModel(provider, e.target.checked, directory),
              );
            }}
          />
          {t("输入自定义模型 ID")}
        </label>
        <ModelSummary provider={preview ?? provider} directory={directory} />
      </div>
      {preview && (
        <div className="model-draft-note" data-pending="">
          <span role="status">
            {lost.length === 1
              ? t("新模型无法用于「{0}」。确认前仍使用原模型。", lost[0].name)
              : lost.length
                ? t("新模型不支持部分已分配的功能。确认前仍使用原模型。")
                : t("模型更改尚未应用。")}
          </span>
          <button
            type="button"
            className="provider-help-link"
            onClick={cancelDraft}
          >
            {t("保留原模型")}
          </button>
          <button
            type="button"
            className="provider-small-button"
            aria-haspopup={lost.length ? "dialog" : undefined}
            onClick={() => choose(preview.model.trim(), true)}
          >
            {t(lost.length ? "查看更改" : "应用更改")}
          </button>
        </div>
      )}
      {!preview && directoryConflict && (
        <div className="model-draft-note">
          <span role="status">
            {t(
              "目录将此模型标为「{0}」。为保留已分配的功能，仍按「{1}」使用。",
              modelKindLabel(modelKind(refreshed)),
              modelKindLabel(modelKind(provider)),
            )}
          </span>
          <button
            type="button"
            className="provider-small-button"
            aria-haspopup="dialog"
            onClick={() => onChange(refreshed)}
          >
            {t("查看更改")}
          </button>
        </div>
      )}
      {empty && !open && (
        <p className="model-fetch-note" role="status">
          {emptyMessage}
        </p>
      )}
      {error && (
        <ProviderErrorNotice
          title={t("获取模型列表失败")}
          message={error}
          onClose={() => setError("")}
          trigger={fetchButton}
        />
      )}
    </div>
  );
}
