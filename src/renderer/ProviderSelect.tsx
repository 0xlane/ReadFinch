import { t } from "../shared/i18n";
import { providerName } from "../shared/provider-labels";
import { ChevronDown, Layers2 } from "lucide-react";
import type { Config } from "../shared/config";
import { providerCanServe } from "../shared/models";
import { isTranslationOnly } from "../shared/provider-presets";
import { ProviderIcon } from "./provider-ui";
import { SelectCaption } from "./panel-select";

export function ProviderSelect({
  config,
  value,
  label,
  disabled,
  emptyLabel,
  onChange,
  vision = false,
  purpose = "default",
  showModel = true,
}: {
  config: Config;
  value: string | null;
  label: string;
  disabled?: boolean;
  emptyLabel?: string;
  vision?: boolean;
  purpose?: string;
  showModel?: boolean;
  onChange: (id: string | null) => void;
}) {
  const choices = config.providers.filter(
    (p) =>
      p.enabled &&
      providerCanServe(p, vision ? "ocr" : purpose) &&
      (p.model.trim() || isTranslationOnly(p) || p.id === value),
  );
  const selected = choices.find((p) => p.id === value);
  const optionLabel = (p: (typeof choices)[number]) =>
    showModel && p.model ? providerName(p) + " · " + p.model : providerName(p);
  const placeholder = emptyLabel ?? t("选择提供商");
  const caption = selected ? optionLabel(selected) : placeholder;
  return (
    <div className="assignment-select">
      {selected ? (
        <ProviderIcon preset={selected.preset} />
      ) : (
        <Layers2 size={15} aria-hidden="true" />
      )}
      <select
        aria-label={label}
        disabled={disabled}
        value={selected?.id ?? ""}
        title={caption}
        onChange={(e) => onChange(e.target.value || null)}
      >
        <SelectCaption>{caption}</SelectCaption>
        {(emptyLabel || !selected) && (
          <option value="" disabled={!emptyLabel}>
            {placeholder}
          </option>
        )}
        {choices.map((p) => (
          <option key={p.id} value={p.id}>
            {optionLabel(p)}
          </option>
        ))}
      </select>
      <ChevronDown size={14} aria-hidden="true" />
    </div>
  );
}
