import { Columns2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Comparison } from "../shared/api";
import type { Config } from "../shared/config";
import { providerCanServe } from "../shared/models";
import { isTranslationOnly } from "../shared/provider-presets";
import { t } from "../shared/i18n";
import { ProviderSelect } from "./ProviderSelect";

export function CompareAction({
  config,
  original,
  sessionId,
  onPin,
}: {
  config: Config;
  original: Comparison;
  sessionId: string;
  onPin: () => void;
}) {
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(
    () => window.readfinch.on("hidden", () => dialog.current?.close()),
    [],
  );
  const purpose = "action:" + original.actionId;
  const providers = config.providers.filter(
    (p) =>
      p.id !== original.providerId &&
      p.enabled &&
      (p.model.trim() || isTranslationOnly(p)) &&
      providerCanServe(p, purpose),
  );
  if (!providers.length) return null;
  const providerId =
    providers.find((p) => p.id === selected)?.id ?? providers[0].id;

  async function compare() {
    if (busy) return;
    setBusy(true);
    try {
      await window.readfinch.call("compareAction", {
        ...original,
        providerId,
        sessionId,
      });
      onPin();
      dialog.current?.close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        className="icon-button"
        aria-label={t("对比模型")}
        title={t("对比模型")}
        onClick={() => {
          setError("");
          dialog.current?.showModal();
        }}
      >
        <Columns2 size={16} />
      </button>
      <dialog
        className="panel-dialog"
        ref={dialog}
        aria-label={t("对比模型")}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.stopPropagation();
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void compare();
          }}
        >
          <strong>{t("对比模型")}</strong>
          <p>
            {t(
              "将原文和补充说明发送给所选提供商。两个结果将分别保留在置顶浮窗中。",
            )}
          </p>
          <ProviderSelect
            config={{ ...config, providers }}
            purpose={purpose}
            label={t("对比提供商")}
            value={providerId}
            onChange={(id) => {
              if (id) setSelected(id);
            }}
          />
          {error && <span role="alert">{error}</span>}
          <footer>
            <button
              className="secondary compact"
              type="button"
              onClick={() => dialog.current?.close()}
            >
              {t("取消")}
            </button>
            <button disabled={busy} className="primary compact">
              {t("并排对比")}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  );
}
