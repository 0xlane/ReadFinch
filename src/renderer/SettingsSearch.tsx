import { Search, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Config } from "../shared/config";
import { t } from "../shared/i18n";
import {
  pageNames,
  searchSettings,
  type SettingMatch,
} from "../shared/settings-search";
import "./settings-search.css";

export function SettingsSearch({
  config,
  mac,
  navigate,
}: {
  config: Config;
  mac: boolean;
  navigate: (item: SettingMatch) => void;
}) {
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const results = useMemo(() => searchSettings(config, query), [config, query]);
  const open = focused && !!query.trim();
  const active = Math.min(index, results.length - 1);
  const shortcut = mac ? "⌘ K" : "Ctrl K";

  useEffect(() => {
    function focus(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(mac ? event.metaKey : event.ctrlKey) ||
        event.key.toLowerCase() !== "k" ||
        document.querySelector("dialog[open]")
      )
        return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    }
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, [mac]);
  useEffect(() => {
    if (open && active >= 0)
      document
        .getElementById(listId + "-" + active)
        ?.scrollIntoView({ block: "nearest" });
  }, [active, listId, open, query]);

  function update(value: string) {
    setQuery(value);
    setIndex(0);
  }
  function choose(item: SettingMatch) {
    input.current?.blur();
    update("");
    navigate(item);
  }

  return (
    <div className="settings-search" role="search">
      <Search size={15} aria-hidden />
      <input
        ref={input}
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={
          open && active >= 0 ? listId + "-" + active : undefined
        }
        aria-label={t("搜索设置")}
        placeholder={t("搜索设置")}
        maxLength={120}
        value={query}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => update(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape") {
            e.preventDefault();
            update("");
            input.current?.blur();
          } else if (open && results.length) {
            if (e.key === "Enter") {
              e.preventDefault();
              choose(results[active]);
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setIndex(
                (active + (e.key === "ArrowDown" ? 1 : -1) + results.length) %
                  results.length,
              );
            }
          }
        }}
      />
      {query ? (
        <button
          className="icon-button"
          aria-label={t("清空")}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            update("");
            input.current?.focus();
          }}
        >
          <X size={14} />
        </button>
      ) : (
        <kbd>{shortcut}</kbd>
      )}
      {open && (
        <div
          className="settings-search-results"
          role="listbox"
          id={listId}
          aria-label={t("搜索设置")}
        >
          {results.length ? (
            results.map((item, i) => {
              const page = t(pageNames[item.tab]);
              const section = item.section && t(item.section);
              const name = item.providerId ? item.name : t(item.name);
              return (
                <div
                  id={listId + "-" + i}
                  key={i}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(item)}
                >
                  <span>{name}</span>
                  {item.chord && <kbd>{item.chord}</kbd>}
                  {section && (
                    <small>
                      {page}
                      {section !== page && section !== name
                        ? " › " + section
                        : ""}
                    </small>
                  )}
                </div>
              );
            })
          ) : (
            <p role="status">{t("未找到匹配的设置")}</p>
          )}
        </div>
      )}
    </div>
  );
}
