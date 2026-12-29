import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { CircleHelp, ExternalLink, Eye, EyeOff } from "lucide-react";
import { t } from "../shared/i18n";
import {
  parseProviderOptions,
  type ProviderOptions,
} from "../shared/provider-options";

const JsonEditor = lazy(() => import("./ProviderJsonEditor"));

export function AdvancedFieldHeading({
  id,
  label,
  help,
  docs,
  action,
}: {
  id: string;
  label: string;
  help: string;
  docs?: boolean;
  action?: React.ReactNode;
}) {
  return (
    <div className="advanced-field-heading">
      <label id={id + "-label"} htmlFor={id}>
        {label}
      </label>
      <span className="advanced-field-help">
        <button
          type="button"
          aria-label={label + " · " + t("帮助")}
          aria-describedby={id + "-help"}
        >
          <CircleHelp size={14} />
        </button>
        <span id={id + "-help"} role="tooltip">
          {help}
        </span>
      </span>
      {action}
      {docs && (
        <button
          type="button"
          className="provider-help-link"
          onClick={() =>
            void window.readfinch.call("openProjectLink", {
              link: "providerDocs",
            })
          }
        >
          {t("文档")} <ExternalLink size={12} />
        </button>
      )}
    </div>
  );
}

export function ProviderJsonField({
  label,
  help,
  example,
  value,
  message,
  onChange,
  onInvalidChange,
  onRestore,
  onBlur,
  ready = true,
  docs,
  visibility,
}: {
  label: string;
  help: string;
  example: string;
  value: string;
  message: string;
  onChange: (value: string) => void;
  onInvalidChange: (invalid: boolean) => void;
  onRestore: () => void;
  onBlur?: () => void;
  ready?: boolean;
  docs?: boolean;
  visibility?: {
    shown: boolean;
    show: string;
    hide: string;
    toggle: () => void;
  };
}) {
  const id = useId();
  const focusReveal = useRef(false);
  const invalid = ready && !!message;
  useEffect(() => {
    if (!invalid) return;
    onInvalidChange(true);
    return () => onInvalidChange(false);
  }, [invalid, onInvalidChange]);
  const loading = (
    <div className="provider-json-loading" aria-busy="true">
      {t("加载中…")}
    </div>
  );
  return (
    <div className="provider-json-field" data-invalid={!!message}>
      <AdvancedFieldHeading
        id={id}
        label={label}
        help={help}
        docs={docs}
        action={
          visibility?.shown && (
            <button
              type="button"
              className="provider-help-link"
              onClick={() => {
                focusReveal.current = true;
                visibility.toggle();
              }}
            >
              <EyeOff size={14} />
              {visibility.hide}
            </button>
          )
        }
      />
      {!ready ? (
        loading
      ) : visibility && !visibility.shown ? (
        <button
          type="button"
          className="provider-json-reveal"
          aria-label={visibility.show}
          aria-describedby={id + "-help"}
          ref={(button) => {
            if (button && focusReveal.current) {
              focusReveal.current = false;
              button.focus({ preventScroll: true });
            }
          }}
          onClick={visibility.toggle}
        >
          <Eye size={15} />
          {visibility.show}
        </button>
      ) : (
        <Suspense fallback={loading}>
          <JsonEditor
            {...{ id, value, example, onChange, onBlur }}
            focusOnMount={visibility?.shown}
          />
        </Suspense>
      )}
      {message && (
        <div className="provider-json-error">
          <small role="alert">{message}</small>
          {ready && (
            <button
              type="button"
              className="provider-help-link"
              aria-label={t("恢复上次有效值") + " · " + label}
              onClick={onRestore}
            >
              {t("恢复上次有效值")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function ProviderOptionsField({
  options,
  preset,
  onChange,
  onInvalidChange,
}: {
  options?: ProviderOptions;
  preset: string;
  onChange: (options?: ProviderOptions) => void;
  onInvalidChange: (invalid: boolean) => void;
}) {
  const stored = JSON.stringify(options, null, 2) ?? "";
  const committed = useRef(stored);
  const [draft, setDraft] = useState(stored);
  const [message, setMessage] = useState("");
  const example =
    preset === "gemini"
      ? { thinkingConfig: { includeThoughts: true } }
      : ["openai", "open-responses", "azure"].includes(preset)
        ? { reasoningEffort: "low" }
        : { field: "value" };
  useEffect(() => {
    if (stored !== committed.current) {
      committed.current = stored;
      setDraft(stored);
      setMessage("");
    }
  }, [stored]);
  return (
    <ProviderJsonField
      label={t("提供商选项")}
      help={t("填写此提供商支持的额外模型参数。留空使用默认选项。")}
      docs
      example={JSON.stringify(example, null, 2)}
      value={draft}
      message={message}
      onInvalidChange={onInvalidChange}
      onRestore={() => {
        setDraft(stored);
        setMessage("");
      }}
      onChange={(value) => {
        setDraft(value);
        try {
          const parsed = parseProviderOptions(value);
          const next = JSON.stringify(parsed, null, 2) ?? "";
          setMessage("");
          if (next !== committed.current) {
            committed.current = next;
            onChange(parsed);
          }
        } catch (error) {
          setMessage((error as Error).message);
        }
      }}
    />
  );
}
