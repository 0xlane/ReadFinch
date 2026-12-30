import { t } from "../shared/i18n";
import { useEffect, useRef, useState } from "react";
import type { TextProfile } from "../shared/config";
import { parseHeaders } from "../shared/headers";
import { ProviderJsonField } from "./ProviderAdvancedField";
import type { JsonEdit } from "./useProviderEdits";

export function RequestHeaders({
  provider,
  expanded,
  edit,
  onChange,
}: {
  provider: TextProfile;
  expanded: boolean;
  edit: JsonEdit;
  onChange?: () => void;
}) {
  const [value, setValue] = useState(edit.draft?.value ?? "");
  const [message, setMessage] = useState("");
  const [ready, setReady] = useState(!!edit.draft);
  const [shown, setShown] = useState(false);
  const [reload, setReload] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<string | undefined>(undefined);
  const revision = useRef(0);
  const args = { id: provider.id, endpoint: provider.endpoint };
  function flush() {
    clearTimeout(timer.current);
    const text = pending.current;
    if (text === undefined) return;
    pending.current = undefined;
    const editing = revision.current;
    void window.readfinch
      .call("providerHeaders", { ...args, value: text })
      .catch((e) => {
        if (editing === revision.current)
          edit.change({ value: text, message: e.message });
      });
  }
  useEffect(() => {
    let alive = true;
    const conceal = () => {
      flush();
      setShown(false);
    };
    const off = window.readfinch.on("hidden", conceal);
    window.addEventListener("blur", conceal);
    if (!edit.draft)
      window.readfinch
        .call("providerHeaders", args)
        .then((v) => {
          if (alive) {
            setValue(v);
            setReady(true);
          }
        })
        .catch((e) => {
          if (alive) setMessage(e.message);
        });
    return () => {
      alive = false;
      off();
      window.removeEventListener("blur", conceal);
      flush();
    };
  }, [provider.id, provider.endpoint, reload]);
  useEffect(() => {
    if (!expanded) setShown(false);
  }, [expanded]);
  return (
    <ProviderJsonField
      anchor="provider-headers"
      label={t("自定义请求头")}
      help={t("填写 JSON 对象。请求头以明文保存在本机。")}
      ready={ready}
      visibility={
        value
          ? {
              shown,
              show: t("显示请求头"),
              hide: t("隐藏请求头"),
              toggle: () => {
                if (shown) flush();
                setShown(!shown);
              },
            }
          : undefined
      }
      example={'{\n  "X-Project": "readfinch"\n}'}
      value={value}
      message={t(edit.draft?.message ?? message)}
      onRestore={() => {
        revision.current++;
        setShown(false);
        setValue("");
        setMessage("");
        edit.change();
        setReady(false);
        setReload((version) => version + 1);
      }}
      onBlur={flush}
      onChange={(text) => {
        revision.current++;
        setShown(true);
        onChange?.();
        setValue(text);
        clearTimeout(timer.current);
        pending.current = undefined;
        try {
          parseHeaders(text);
          edit.change();
          pending.current = text;
          timer.current = setTimeout(flush, 450);
        } catch (error) {
          edit.change({ value: text, message: (error as Error).message });
        }
      }}
    />
  );
}
