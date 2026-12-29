import { getLocale, t } from "../shared/i18n";
import type { TextProfile } from "../shared/config";
import type { ModelPurpose } from "../shared/models";
import { ActionDialog } from "./ActionFields";
import { ProviderIcon } from "./provider-ui";

export function DeleteProviderDialog({
  provider,
  replacement,
  purposes,
  busy,
  close,
  remove,
}: {
  provider: TextProfile;
  replacement: TextProfile;
  purposes: ModelPurpose[];
  busy: boolean;
  close: () => void;
  remove: () => void;
}) {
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
      (replacement.name || t("未命名提供商")) +
        " · " +
        (replacement.model || t("未选择文字模型")),
    ]);
  return (
    <ActionDialog title={t("删除此提供商？")} close={close}>
      <div className="provider-removal">
        <strong>
          <ProviderIcon preset={provider.preset} />
          <span>
            {provider.name || t("未命名提供商")}
            {provider.model && <small>{provider.model}</small>}
          </span>
        </strong>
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
            if (event.detail <= 1) remove();
          }}
        >
          {t("确认删除")}
        </button>
      </footer>
    </ActionDialog>
  );
}
