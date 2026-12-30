import { getLocale, t } from "../shared/i18n";
import { providerDescription, providerName } from "../shared/provider-labels";
import { modelFields } from "../shared/provider-model";
import { missingProviderKey } from "../shared/headers";
import type { SettingsLocation } from "../shared/api";
import type { SettingMatch } from "../shared/settings-search";
import { RequestHeaders } from "./RequestHeaders";
import { ProviderProxySettings } from "./ProviderProxySettings";
import {
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Plus, ChevronRight } from "lucide-react";
import {
  createProvider,
  OFFLINE_OCR_ID,
  type Config,
  type TextProfile,
} from "../shared/config";
import {
  lostModelAssignments,
  modelPurposes,
  providerCanServe,
  updateProviderModel,
  type ModelPurpose,
} from "../shared/models";
import {
  providerPreset,
  isCustomProvider,
  isTranslationOnly,
  requiresApiKey,
} from "../shared/provider-presets";
import { modelKind } from "../shared/model-capabilities";
import { ModelOverride } from "./ModelCapability";
import { ProviderSpecificSettings } from "./ProviderSpecificSettings";
import { ConnectionTestButton } from "./ConnectionTestButton";
import { ProviderNotifications } from "./ProviderNotifications";
import { Field } from "./ui";
import {
  AdvancedFieldHeading,
  ProviderOptionsField,
} from "./ProviderAdvancedField";
import { ProviderIcon, ProviderSwitch } from "./provider-ui";
import { ProviderModels } from "./ProviderModels";
import { ProviderCatalog } from "./ProviderCatalog";
import { useSettingsRail } from "./useSettingsRail";
import { RailLabel } from "./RailLabel";
import { FeatureProviders } from "./FeatureProviders";
import { CredentialRecoveryLink } from "./CredentialRecoveryNotice";
import { ProviderChangeDialog, type Replacement } from "./ProviderChangeDialog";
import type { ModelCatalogAccess } from "./ModelPicker";
import type { useProviderEdits } from "./useProviderEdits";

type ProviderProps = ModelCatalogAccess & {
  editsFor: ReturnType<typeof useProviderEdits>;
  onDraftChange: (pending: boolean) => void;
  providerTarget?: SettingsLocation["provider"];
  providerRequest?: number;
  searchTarget?: SettingMatch;
  config: Config;
  onChange: (config: Config) => void;
  savedEndpoints: Record<string, string>;
  duplicate: (id: string) => Promise<string | undefined>;
  credential: (id: string, action: ReactNode) => ReactNode;
  test: (id: string) => Promise<{ durationMs: number }>;
  credentialVersions: Record<string, number>;
  credentialIds: readonly string[];
  credentialsUnavailable: boolean;
  busy: boolean;
};

const lastProviderKey = "readfinch.settings.lastProvider";
type EditorField = "name" | "key" | "endpoint" | "model";

function editorInput(root: HTMLElement, field: EditorField) {
  return root.querySelector<HTMLInputElement>(
    field === "model"
      ? ".provider-model-control .model-anchor input"
      : "#provider-" + field,
  );
}

export function Providers(props: ProviderProps) {
  const { config, onChange } = props;
  const [selected, setSelected] = useState(() => {
    if (props.providerTarget) return props.providerTarget.id;
    try {
      return (
        localStorage.getItem(lastProviderKey) ?? config.defaults.textProfileId
      );
    } catch {
      return config.defaults.textProfileId;
    }
  });
  const [adding, setAdding] = useState(false);
  useLayoutEffect(() => {
    if (props.searchTarget?.providerId) select(props.searchTarget.providerId);
  }, [props.searchTarget]);
  const [notice, setNotice] = useState("");
  const addButton = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLDivElement>(null);
  const focusedTarget = useRef<SettingsLocation["provider"]>(undefined);
  useLayoutEffect(() => {
    const target = props.providerTarget;
    if (
      !target ||
      focusedTarget.current === target ||
      !config.providers.some((item) => item.id === target.id)
    )
      return;
    if (selected !== target.id || adding) {
      select(target.id);
      setAdding(false);
      return;
    }
    const element = form.current;
    if (!element || element.dataset.providerId !== target.id) return;
    focusedTarget.current = target;
    const input = target.field ? editorInput(element, target.field) : null;
    // Focus before paint. A delayed focus can redirect typing from another field.
    input?.focus({ preventScroll: true });
    const frame = requestAnimationFrame(() => {
      if (input && document.activeElement !== input) return;
      (input ?? element).scrollIntoView({ block: input ? "center" : "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [props.providerTarget, selected, adding]);
  const provider =
    config.providers.find((p) => p.id === selected) ??
    config.providers.find((p) => p.id === config.defaults.textProfileId) ??
    config.providers[0];
  const list = useSettingsRail(provider.id, props.providerRequest);
  const newField = useRef<EditorField | null>(null);
  function focusField(field: EditorField) {
    if (!form.current) return;
    const input = editorInput(form.current, field);
    input?.focus({ preventScroll: true });
    const setup = field === "key" || field === "model";
    if (!setup) input?.select();
    input?.scrollIntoView({ block: setup ? "center" : "nearest" });
  }
  useLayoutEffect(() => {
    const field = newField.current;
    if (!field) return;
    newField.current = null;
    focusField(field);
  }, [provider.id]);
  useEffect(() => {
    try {
      localStorage.setItem(lastProviderKey, provider.id);
    } catch {
      /* Navigation still works when local storage is unavailable. */
    }
  }, [provider.id]);
  const purposes = modelPurposes(config);
  function select(id: string) {
    setSelected(id);
    setNotice("");
  }
  function edit(id: string) {
    const editor = form.current;
    const page = editor?.closest(".settings-content");
    if (
      editor &&
      page &&
      editor.getBoundingClientRect().top < page.getBoundingClientRect().top
    )
      editor.scrollIntoView({ block: "start" });
    select(id);
  }
  function closeCatalog() {
    setAdding(false);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        addButton.current?.focus({ preventScroll: true });
    });
  }
  function add(preset: string) {
    const next = createProvider(preset, crypto.randomUUID());
    const names = new Set(
      config.providers.flatMap((p) => [p.name, providerName(p, "en")]),
    );
    for (
      let n = 2;
      names.has(next.name) || names.has(providerName(next, "en"));
      n++
    )
      next.name = providerPreset(preset).name + " " + n;
    onChange({ ...config, providers: [...config.providers, next] });
    newField.current = isCustomProvider(next.preset)
      ? "endpoint"
      : requiresApiKey(next)
        ? "key"
        : "name";
    setAdding(false);
    edit(next.id);
  }
  async function copy() {
    const id = await props.duplicate(provider.id);
    if (!id || form.current?.dataset.providerId !== provider.id) return;
    newField.current = "name";
    edit(id);
  }
  const remaining = config.providers.filter((p) => p.id !== provider.id);
  const alternatives = remaining.filter(
    (p) => p.enabled && providerCanServe(p, "default"),
  );
  const configured = alternatives.filter((p) => p.model.trim());
  const currentDefault = remaining.find(
    (p) => p.id === config.defaults.textProfileId,
  );
  const candidates =
    currentDefault && alternatives.length
      ? [currentDefault]
      : configured.length
        ? configured
        : alternatives;
  function missingKey(item: TextProfile) {
    return missingProviderKey(
      item,
      props.savedEndpoints[item.id]?.replace(/\/+$/, "") ===
        item.endpoint.replace(/\/+$/, "")
        ? props.credentialIds
        : [],
    );
  }
  const replacements = candidates
    .map((provider) => ({ provider, missingKey: missingKey(provider) }))
    .sort((a, b) => Number(a.missingKey) - Number(b.missingKey));
  function remove(replacementId: string) {
    const fallback = candidates.find((p) => p.id === replacementId);
    if (!fallback) return;
    const id = provider.id;
    onChange({
      ...config,
      providers: remaining,
      tts:
        config.tts.onlineProviderId === id
          ? { ...config.tts, onlineProviderId: null }
          : config.tts,
      noteSuggestion:
        config.noteSuggestion.providerId === id
          ? { ...config.noteSuggestion, providerId: null }
          : config.noteSuggestion,
      defaults: {
        ...config.defaults,
        textProfileId:
          config.defaults.textProfileId === id
            ? fallback.id
            : config.defaults.textProfileId,
        ocrProfileId:
          config.defaults.ocrProfileId === id
            ? OFFLINE_OCR_ID
            : config.defaults.ocrProfileId,
      },
      languageDetection:
        config.languageDetection.mode === "llm" &&
        config.languageDetection.providerId === id
          ? { mode: "basic" }
          : config.languageDetection,
      actions: config.actions.map((a) =>
        a.providerId === id ? { ...a, providerId: null } : a,
      ),
    });
    select(fallback.id);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        document
          .querySelector<HTMLButtonElement>(
            '.provider-select[aria-current="true"]',
          )
          ?.focus();
    });
  }
  return (
    <ProviderNotifications>
      <section aria-labelledby="provider-config-title" id="provider-config">
        <div className="provider-section-intro">
          <h2 id="provider-config-title">{t("提供商配置")}</h2>
          <p>
            {t(
              "接入常用 AI 与翻译服务，也可添加兼容 Chat Completions 或 Responses 的自定义 API。",
            )}
          </p>
        </div>
        <div className="provider-layout">
          <nav
            className="provider-list"
            ref={list}
            aria-label={t("已添加的提供商")}
          >
            <button
              className="provider-add"
              ref={addButton}
              onClick={() => setAdding(true)}
            >
              <Plus size={16} />
              {t("添加提供商")}
            </button>
            {config.providers.map((item) => {
              const name = providerName(item);
              const separator = getLocale() === "en" ? ", " : "、";
              const bindings = purposes.filter(
                (use) => use.providerId === item.id,
              );
              const assigned =
                item.model || isTranslationOnly(item)
                  ? bindings.filter((use) => providerCanServe(item, use.id))
                  : [];
              return (
                <div
                  className="provider-list-item"
                  data-selected={item.id === provider.id}
                  data-enabled={item.enabled}
                  key={item.id}
                >
                  <button
                    className="provider-select"
                    title={name}
                    aria-label={name}
                    aria-current={item.id === provider.id ? "true" : undefined}
                    onClick={() => edit(item.id)}
                  >
                    <ProviderIcon preset={item.preset} />
                    <RailLabel name={name || t("未命名提供商")} />
                  </button>
                  {assigned.length > 0 && (
                    <span
                      className="provider-count"
                      tabIndex={0}
                      title={assigned.map((use) => use.name).join(separator)}
                    >
                      {assigned.length === 1
                        ? t("1 个功能")
                        : t("{0} 个功能", assigned.length)}
                    </span>
                  )}
                  <ProviderSwitch
                    label={t("启用 ") + name}
                    title={
                      item.enabled && bindings.length
                        ? t("请先将已绑定的功能分配给其他提供商")
                        : undefined
                    }
                    checked={item.enabled}
                    onChange={(enabled) => {
                      if (!enabled && bindings.length) {
                        setNotice(
                          t(
                            "「{0}」正在用于{1}。更换这些功能的提供商后即可停用。",
                            name,
                            bindings.map((use) => use.name).join(separator),
                          ),
                        );
                        return;
                      }
                      setNotice("");
                      onChange({
                        ...config,
                        providers: config.providers.map((p) =>
                          p.id === item.id ? { ...p, enabled } : p,
                        ),
                      });
                    }}
                  />
                </div>
              );
            })}
          </nav>
          <div
            className="provider-form-column"
            ref={form}
            data-provider-id={provider.id}
          >
            {notice && (
              <p className="provider-notice" role="status">
                {notice}
              </p>
            )}
            <ProviderEditor
              key={provider.id}
              {...props}
              provider={provider}
              purposes={purposes}
              copy={copy}
              remove={remove}
              replacements={replacements}
            />
          </div>
        </div>
      </section>
      <FeatureProviders
        config={config}
        credentialsUnavailable={props.credentialsUnavailable}
        purposes={purposes}
        onChange={onChange}
        missingKey={missingKey}
        onSetup={(id, field) => {
          if (provider.id === id) focusField(field);
          else {
            newField.current = field;
            select(id);
          }
        }}
      />
      {adding && <ProviderCatalog onSelect={add} onClose={closeCatalog} />}
    </ProviderNotifications>
  );
}

function ProviderEditor({
  config,
  credentialsUnavailable,
  onChange,
  onDraftChange,
  editsFor,
  provider,
  credential,
  test,
  busy,
  purposes,
  copy,
  remove,
  replacements,
  savedEndpoints,
  credentialVersions,
  ...catalog
}: ProviderProps & {
  provider: TextProfile;
  purposes: ModelPurpose[];
  copy: () => void;
  remove: (id: string) => void;
  replacements: Replacement[];
}) {
  const [advanced, setAdvanced] = useState(false);
  const edits = editsFor(provider);
  const invalidOptions =
    !!edits.options.draft &&
    !isTranslationOnly(provider) &&
    modelKind(provider) !== "speech";
  const invalidHeaders = !!edits.headers.draft;
  const hasDraft = invalidOptions || invalidHeaders;
  const advancedDetails = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    if (catalog.searchTarget?.advanced && advancedDetails.current) {
      advancedDetails.current.open = true;
      setAdvanced(true);
    }
  }, [catalog.searchTarget]);
  const [showHelp, setShowHelp] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [proposed, setProposed] = useState<TextProfile>();
  const modelDraft = edits.model.draft !== undefined;
  useLayoutEffect(() => {
    if (!modelDraft && !hasDraft) return;
    onDraftChange(true);
    return () => onDraftChange(false);
  }, [hasDraft, modelDraft, onDraftChange]);
  const affected = proposed ? lostModelAssignments(config, proposed) : [];
  const [headerVersion, setHeaderVersion] = useState(0);
  const temperatureId = useId();
  const model = provider.model;
  const preset = providerPreset(provider.preset);
  const translationOnly = isTranslationOnly(provider);
  function change(patch: Partial<TextProfile>) {
    onChange({
      ...config,
      providers: config.providers.map((p) =>
        p.id === provider.id ? { ...p, ...patch } : p,
      ),
    });
  }
  function changeModel(updated: TextProfile) {
    if (lostModelAssignments(config, updated).length) setProposed(updated);
    else onChange(updateProviderModel(config, updated));
  }
  const testButton = (
    <ConnectionTestButton
      identity={JSON.stringify([
        provider,
        credentialVersions["text:" + provider.id] ?? 0,
        headerVersion,
        invalidOptions,
        invalidHeaders,
        modelDraft,
      ])}
      hasDraft={hasDraft}
      modelDraft={modelDraft}
      disabled={
        busy || modelDraft || (!model && !translationOnly) || !provider.enabled
      }
      run={() => test(provider.id)}
    />
  );
  return (
    <section className="provider-editor" aria-label={t("提供商设置")}>
      <header>
        <h3>
          <ProviderIcon preset={provider.preset} />
          {t(preset.name)}
        </h3>
        <button
          className="provider-help-link"
          aria-expanded={showHelp}
          onClick={() => setShowHelp(!showHelp)}
        >
          {t("如何配置？")}
        </button>
      </header>
      {showHelp && (
        <p className="provider-guide">
          {t(preset.hint)} {t("选好模型后，在「功能提供商」中开启用途。")}
        </p>
      )}
      <Field label={t("名称")}>
        <input
          id="provider-name"
          value={providerName(provider)}
          maxLength={80}
          onChange={(e) => change({ name: e.target.value })}
        />
      </Field>
      <Field label={t("描述")}>
        <input
          value={providerDescription(provider)}
          placeholder={t("填写账户或模型用途")}
          maxLength={500}
          onChange={(e) => change({ description: e.target.value })}
        />
      </Field>
      {credentialsUnavailable ? (
        <div className="provider-key-field">
          <div className="provider-field-heading">API Key</div>
          <CredentialRecoveryLink id="provider-key" />
        </div>
      ) : (
        credential("text:" + provider.id, testButton)
      )}
      {!credentialsUnavailable && !requiresApiKey(provider) && (
        <p className="provider-optional-key">
          {t("不需要身份验证时，可将 API Key 留空。")}
        </p>
      )}
      <ProviderSpecificSettings provider={provider} change={change} />
      <Field
        id="provider-url"
        label={
          provider.preset === "open-responses" || provider.preset === "deeplx"
            ? t("接口 URL")
            : "Base URL"
        }
      >
        <input
          id="provider-endpoint"
          type="url"
          aria-label={t("API 基础地址")}
          value={provider.endpoint}
          onChange={(e) => change({ endpoint: e.target.value })}
        />
      </Field>
      <ProviderModels
        onModelChange={changeModel}
        modelEdit={edits.model}
        config={config}
        provider={provider}
        purposes={purposes}
        onChange={onChange}
        {...catalog}
      />
      <details
        ref={advancedDetails}
        className="provider-advanced"
        onToggle={(e) => setAdvanced(e.currentTarget.open)}
      >
        <summary>
          <ChevronRight size={15} />
          {t("高级选项")}
          {hasDraft && (
            <small className="provider-draft">{t("草稿未保存")}</small>
          )}
        </summary>
        {(advanced || hasDraft) && (
          <div className="provider-advanced-fields">
            {!translationOnly && modelKind(provider) !== "speech" && (
              <>
                <div className="provider-temperature">
                  <AdvancedFieldHeading
                    id={temperatureId}
                    label={t("温度")}
                    help={t(
                      "较低的温度使回答更稳定，较高的温度使回答更多样。留空使用提供商默认值。",
                    )}
                  />
                  <input
                    id={temperatureId}
                    aria-describedby={temperatureId + "-help"}
                    type="number"
                    step="0.01"
                    min={0}
                    max={2}
                    placeholder={t("默认")}
                    value={provider.temperature ?? ""}
                    onChange={(e) =>
                      change({
                        temperature:
                          e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                  />
                </div>
                <ProviderOptionsField
                  edit={edits.options}
                  options={provider.providerOptions}
                  preset={provider.preset}
                  onChange={(providerOptions) => change({ providerOptions })}
                />
              </>
            )}
            {credentialsUnavailable ? (
              <Field label={t("自定义请求头")}>
                <CredentialRecoveryLink />
              </Field>
            ) : (
              savedEndpoints[provider.id] === provider.endpoint && (
                <RequestHeaders
                  expanded={advanced}
                  edit={edits.headers}
                  onChange={() => setHeaderVersion((v) => v + 1)}
                  key={provider.id + "|" + provider.endpoint}
                  provider={provider}
                />
              )
            )}
            {!translationOnly && provider.model && (
              <ModelOverride
                provider={provider}
                directory={catalog.directory}
                onChange={changeModel}
              />
            )}
            <ProviderProxySettings
              value={provider.proxy}
              onChange={(proxy) => change({ proxy })}
            />
            <Field id="provider-timeout" label={t("请求超时（秒）")}>
              <input
                type="number"
                min={1}
                max={600}
                value={provider.timeoutMs / 1000}
                onChange={(e) =>
                  change({ timeoutMs: Number(e.target.value) * 1000 })
                }
              />
            </Field>
          </div>
        )}
      </details>
      <footer>
        <button
          className="provider-small-button"
          disabled={busy || modelDraft || credentialsUnavailable}
          onClick={copy}
          title={t("复制连接和模型设置")}
        >
          {t("复制")}
        </button>
        <button
          className="provider-delete"
          disabled={!replacements.length || busy}
          aria-haspopup="dialog"
          title={
            !replacements.length
              ? t("至少保留一个启用的文字模型提供商")
              : undefined
          }
          onClick={() => setConfirmDelete(true)}
        >
          {t("删除")}
        </button>
      </footer>
      {confirmDelete && replacements.length > 0 && (
        <ProviderChangeDialog
          provider={provider}
          replacements={replacements}
          purposes={purposes}
          busy={busy}
          close={() => setConfirmDelete(false)}
          confirm={(id) => {
            if (id) remove(id);
          }}
        />
      )}
      {proposed && (
        <ProviderChangeDialog
          provider={provider}
          updated={proposed}
          replacements={replacements}
          purposes={[
            ...affected,
            ...purposes.filter((purpose) => !purpose.providerId),
          ]}
          busy={busy}
          close={() => setProposed(undefined)}
          confirm={(id) => {
            onChange(
              updateProviderModel(
                config,
                { ...provider, ...modelFields(proposed) },
                id,
              ),
            );
            setProposed(undefined);
          }}
        />
      )}
    </section>
  );
}
