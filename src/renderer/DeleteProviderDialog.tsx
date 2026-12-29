import { useState } from "react";
import { getLocale, t } from "../shared/i18n";
import { providerName } from "../shared/provider-labels";
import type { TextProfile } from "../shared/config";
import type { ModelPurpose } from "../shared/models";
import { ActionDialog } from "./ActionFields";
import { ProviderIcon } from "./provider-ui";

export type Replacement = { provider: TextProfile; missingKey: boolean };

function providerLabel(provider: TextProfile) {
  return (
    (providerName(provider) || t("未命名提供商")) +
    " · " +
    (provider.model.trim() || t("未选择文字模型"))
  );
}

export function DeleteProviderDialog({
  provider,
  replacements,
  purposes,
  busy,
  close,
  remove,
}: {
  provider: TextProfile;
  replacements: Replacement[];
  purposes: ModelPurpose[];
  busy: boolean;
  close: () => void;
  remove: (id: string) => void;
}) {
  const [selected, setSelected] = useState(replacements[0].provider.id);
  const { provider: replacement, missingKey } =
    replacements.find((item) => item.provider.id === selected) ??
    replacements[0];
  const changes: [string, string, string][] = [];
  const text: string[] = [];
  const removingDefault = purposes.some(
    (use) => use.id === "default" && use.providerId === provider.id,
  );
  for (const use of purposes) {
    const inherits =
      !use.providerId &&
      (use.id.startsWith("action:") || use.id === "noteSuggestion");
    if (use.providerId !== provider.id && !(removingDefault && inherits))
      continue;
    if (use.id === "ocr") changes.push([use.id, use.name, t("内置离线 OCR")]);
    else if (use.id === "tts")
      changes.push([use.id, use.name, t("不使用在线服务")]);
    else if (use.id === "languageDetection")
      changes.push([use.id, use.name, t("基础检测 · 本机运行")]);
    else text.push(use.name);
  }
  if (text.length)
    changes.unshift([
      "text",
      text.join(getLocale() === "zh-CN" ? "、" : ", "),
      providerLabel(replacement),
    ]);
  return (
    <ActionDialog title={t("删除此提供商？")} close={close}>
      <div className="provider-removal">
        <strong>
          <ProviderIcon preset={provider.preset} />
          <span>
            {providerName(provider) || t("未命名提供商")}
            {provider.model && <small>{provider.model}</small>}
          </span>
        </strong>
        {removingDefault && replacements.length > 1 && (
          <label className="field">
            {t("新的默认提供商")}
            <select
              value={replacement.id}
              onChange={(event) => setSelected(event.target.value)}
            >
              {replacements.map(({ provider }) => (
                <option key={provider.id} value={provider.id}>
                  {providerLabel(provider)}
                </option>
              ))}
            </select>
          </label>
        )}
        {text.length > 0 && missingKey && (
          <p role="status">
            {t("请为「{0}」填写 API Key。", providerName(replacement))}
          </p>
        )}
        {changes.length > 0 && (
          <>
            <h3>{t("删除后的设置")}</h3>
            <dl>
              {changes.map(([id, label, value]) => (
                <div key={id}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
        <p>{t("已保存在本机的 API Key 和请求头会保留。")}</p>
      </div>
      <footer>
        <button className="secondary" onClick={close}>
          {t("取消")}
        </button>
        <button
          className="secondary danger"
          disabled={busy}
          onClick={(event) => {
            if (event.detail <= 1) remove(replacement.id);
          }}
        >
          {t("确认删除")}
        </button>
      </footer>
    </ActionDialog>
  );
}
