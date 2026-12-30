import { useRef } from "react";
import { t } from "../shared/i18n";
import { providerName } from "../shared/provider-labels";
import {
  ChevronRight,
  ExternalLink,
  LoaderCircle,
  RotateCcw,
  ScanLine,
  Square,
} from "lucide-react";
import {
  MAX_OCR_INSTRUCTION_LENGTH,
  OCR_INSTRUCTION,
  ocrProfiles,
  OFFLINE_OCR_ID,
  type Config,
} from "../shared/config";
import { ProviderSelect } from "./ProviderSelect";
import { PanelTextArea } from "./PanelTextArea";
import { Badge } from "./ui";
import { replaceEditorText } from "./replaceEditorText";
import type { useOcrTest } from "./useOcrTest";
export function OcrSettings({
  config,
  onChange,
  ready,
  busy,
  test,
}: {
  config: Config;
  onChange: (c: Config) => void;
  ready: boolean;
  busy: boolean;
  test: ReturnType<typeof useOcrTest>;
}) {
  const { phase, text: result, progress, message } = test.result;
  const running = phase === "running";
  const profiles = ocrProfiles(config);
  const selected =
    profiles.find((p) => p.id === config.defaults.ocrProfileId) ?? profiles[0];
  const editor = useRef<HTMLTextAreaElement>(null);
  const custom = selected.instruction !== OCR_INSTRUCTION;
  const blank = !selected.instruction.trim();
  function updateInstruction(instruction: string) {
    onChange({
      ...config,
      providers: config.providers.map((p) =>
        p.id === selected.id ? { ...p, instruction } : p,
      ),
    });
  }
  function restoreInstruction() {
    const field = editor.current;
    if (!field || !replaceEditorText(field, OCR_INSTRUCTION))
      updateInstruction(OCR_INSTRUCTION);
    field?.setSelectionRange(0, 0);
  }
  const english = /ReadFinch\s*OCR\s*123/i.test(result);
  const chinese = /你好[\p{P}\s]*世界/u.test(result.replace(/\s+/g, ""));
  return (
    <>
      <section className="provider-config-section ocr-providers">
        <h2>{t("识别提供商")}</h2>
        <div className="provider-config-row">
          <div>
            <h3>{t("截图识别（OCR）")}</h3>
            <p>{t("框选无法选择的文字，识别后可校对、翻译或查词。")}</p>
          </div>
          <ProviderSelect
            config={config}
            label={t("OCR 提供商")}
            value={selected.kind === "offline" ? null : selected.id}
            emptyLabel={t("内置离线 OCR")}
            vision
            onChange={(id) =>
              onChange({
                ...config,
                defaults: {
                  ...config.defaults,
                  ocrProfileId: id ?? OFFLINE_OCR_ID,
                },
              })
            }
          />
        </div>
        <div className="ocr-provider-details">
          <div className="detection-status">
            <i />
            {selected.kind === "offline"
              ? t("本机识别 · English + 简体中文")
              : providerName(selected) + " · " + selected.model}
          </div>
          <p>
            {selected.kind === "offline"
              ? t("中英文识别已随应用内置，框选后自动在本机处理。")
              : t("截图先在本机预览，点击识别后发送给所选提供商。")}
          </p>
          {!ready && selected.kind === "offline" && (
            <p role="alert">
              {t("内置 OCR 资源缺失或损坏，请重新安装 ReadFinch。")}
            </p>
          )}
          <button
            className="provider-help-link"
            onClick={() =>
              void window.readfinch.call("settingsOpen", {
                tab: "text",
                provider:
                  selected.kind === "openai" ? { id: selected.id } : undefined,
              })
            }
          >
            {t("管理 API 提供商")} <ExternalLink size={12} />
          </button>
        </div>
        {selected.kind === "openai" && (
          <details className="provider-advanced ocr-instruction">
            <summary>
              <ChevronRight size={15} />
              {t("识别指令")}
              {custom && (
                <Badge tone={blank ? "amber" : "neutral"}>
                  {blank ? t("空白") : t("已自定义")}
                </Badge>
              )}
            </summary>
            <PanelTextArea
              key={selected.id}
              ref={editor}
              maxLength={MAX_OCR_INSTRUCTION_LENGTH}
              rejectOverflow
              aria-label={t("识别指令")}
              aria-describedby="ocr-instruction-help"
              rows={4}
              value={selected.instruction}
              onChange={(event) => updateInstruction(event.target.value)}
            />
            <div className="inline">
              <span className="helper" id="ocr-instruction-help">
                {blank
                  ? t("指令为空，模型可能只返回图片描述。")
                  : t("仅用于当前提供商的图片识别。")}
              </span>
              <button
                className="provider-help-link"
                disabled={!custom}
                onClick={restoreInstruction}
              >
                <RotateCcw size={13} />
                {t("恢复默认")}
              </button>
            </div>
          </details>
        )}
      </section>
      <section className="settings-card" id="ocr-test">
        <div className="section-heading">
          <div>
            <h3>{t("识别测试")}</h3>
            <p>
              {selected.kind === "offline"
                ? t(selected.name)
                : providerName(selected)}
              {selected.kind === "openai"
                ? " · " + selected.model
                : t(" · 无需联网")}
            </p>
          </div>
        </div>
        <div className="inline">
          <button
            className="secondary"
            disabled={
              !running && (busy || (selected.kind === "offline" && !ready))
            }
            onClick={running ? test.stop : () => void test.start()}
          >
            {running ? <Square size={14} /> : <ScanLine size={15} />}
            {t(running ? "停止测试" : "用样例图片测试")}
          </button>
          <span className="inline helper" role="status">
            {running && (
              <>
                <LoaderCircle size={14} className="spin" />
                {t("正在识别文字")}
                {progress !== undefined &&
                  " · " + Math.round(progress * 100) + "%"}
              </>
            )}
            {phase === "cancelled" && t("已停止")}
            {phase === "done" && (
              <Badge tone={english && chinese ? "green" : "amber"}>
                {english && chinese
                  ? t("中英文均已识别")
                  : english
                    ? t("仅识别出英文校验文字")
                    : chinese
                      ? t("仅识别出中文校验文字")
                      : t("未识别校验文字，请检查模型的图片能力")}
              </Badge>
            )}
          </span>
        </div>
        {phase === "error" && (
          <p className="form-error" role="alert">
            {t(message || "图片能力测试失败")}
          </p>
        )}
        <p className="helper">
          {selected.kind === "openai"
            ? t(
                "测试会向「{0}」发送应用生成的中英文图片，不会截取屏幕。请选用支持图片输入的模型。",
                providerName(selected),
              )
            : t("测试使用应用生成的中英文图片，不会截取屏幕或上传图片。")}
        </p>
        {result && (
          <div className="ocr-test-result">
            <h3>{t("识别结果")}</h3>
            <pre className="prompt-preview">{result}</pre>
          </div>
        )}
      </section>
    </>
  );
}
