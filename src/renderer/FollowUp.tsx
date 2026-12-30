import {
  Check,
  Copy,
  ImagePlus,
  MessageCircle,
  Send,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { memo, useEffect, useId, useRef, useState } from "react";
import type { Config } from "../shared/config";
import type { ThinkingSnapshot } from "../shared/completion";
import {
  FOLLOW_UP_FILE_BYTES,
  FOLLOW_UP_IMAGE_MAX,
  FOLLOW_UP_QUESTION_MAX,
  followUpContext,
  type FollowUpContext,
} from "../shared/follow-up";
import { t } from "../shared/i18n";
import { providerCanServe, supportsImages } from "../shared/models";
import { requiresApiKey } from "../shared/provider-presets";
import { ProviderSelect } from "./ProviderSelect";
import { Result, Speak } from "./Result";
import { Thinking } from "./Thinking";
import "./follow-up.css";

const ChatAnswer = memo(Result);

type Turn = {
  id: string;
  question: string;
  answer: string;
  provider: string;
  imageCount: number;
  status: "running" | "done" | "error" | "cancelled";
  thinking?: ThinkingSnapshot;
  error?: string;
};

async function thumbnail(source: Blob) {
  if (
    !/^image\/(?:png|jpeg|webp)$/.test(source.type) ||
    source.size > FOLLOW_UP_FILE_BYTES
  )
    throw Error(t("图片格式不支持或超过 24 MB"));
  const image = await createImageBitmap(source);
  try {
    const { width, height } = image;
    if (!width || !height || width * height > 60_000_000)
      throw Error(t("图片为空或尺寸过大"));
    const ratio = Math.min(1, 1568 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    canvas
      .getContext("2d")!
      .drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/webp", 0.86);
    if (data.length > 5_000_000) throw Error(t("图片过大，请缩小选区"));
    return data;
  } finally {
    image.close();
  }
}

export function FollowUp({
  config,
  credentialIds,
  card,
  sessionId,
  initialProvider,
}: {
  config: Config;
  credentialIds: string[];
  card: FollowUpContext;
  sessionId: string;
  initialProvider: string;
}) {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [providerId, setProviderId] = useState(() => {
    const original = config.providers.find((p) => p.id === initialProvider);
    return original && providerCanServe(original, "default")
      ? initialProvider
      : config.defaults.textProfileId;
  });
  const provider = config.providers.find(
    (p) =>
      p.id === providerId &&
      p.enabled &&
      p.model.trim() &&
      providerCanServe(p, "default"),
  );
  const needsKey =
    provider &&
    requiresApiKey(provider) &&
    !credentialIds.includes("text:" + provider.id) &&
    !credentialIds.includes("headers:" + provider.id);
  const ready = !!provider && !needsKey && !preparing;
  const vision = provider && supportsImages(provider);
  const area = useRef<HTMLTextAreaElement>(null);
  const current = useRef("");
  const lastImages = useRef<string[]>([]);
  const attachmentRun = useRef(0);
  const follow = useRef(true);
  const region = useId();
  const last = turns.at(-1);
  const running = last?.status === "running";

  function finish(
    id: string,
    status: "error" | "cancelled" | "done",
    error?: string,
  ) {
    if (current.current !== id) return;
    current.current = "";
    if (status === "done") lastImages.current = [];
    setTurns((previous) =>
      previous.map((turn) =>
        turn.id !== id
          ? turn
          : {
              ...turn,
              status,
              error,
              thinking: turn.thinking?.text
                ? { ...turn.thinking, status: "complete" }
                : undefined,
            },
      ),
    );
  }
  function stop() {
    const id = current.current;
    if (!id) return;
    finish(id, "cancelled");
    void window.readfinch.call("cancel", { id }).catch(() => {});
  }
  function clear() {
    stop();
    attachmentRun.current++;
    setPreparing(false);
    lastImages.current = [];
    setDraft("");
    setImages([]);
    setTurns([]);
    setError("");
    setCopied("");
  }
  useEffect(() => {
    const off = window.readfinch.on("job", (event) => {
      if (event.id !== current.current) return;
      if (event.text !== undefined || event.thinking)
        setTurns((previous) =>
          previous.map((turn) =>
            turn.id !== event.id
              ? turn
              : {
                  ...turn,
                  answer: event.text ?? turn.answer,
                  thinking: event.thinking ?? turn.thinking,
                },
          ),
        );
      if (
        event.status === "done" ||
        event.status === "error" ||
        event.status === "cancelled"
      )
        finish(event.id, event.status, event.message);
    });
    const hide = window.readfinch.on("hidden", () => {
      clear();
      setOpen(false);
    });
    return () => {
      off();
      hide();
      attachmentRun.current++;
      if (current.current)
        void window.readfinch
          .call("cancel", { id: current.current })
          .catch(() => {});
      current.current = "";
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    follow.current = true;
    const input = area.current!;
    input.focus({ preventScroll: true });
    const scroll = input.closest(".panel-scroll");
    const onWheel = (e: Event) => {
      if (e instanceof WheelEvent) follow.current = e.deltaY > 0;
    };
    scroll?.addEventListener("wheel", onWheel);
    return () => scroll?.removeEventListener("wheel", onWheel);
  }, [open]);
  useEffect(() => {
    if (!open || !follow.current) return;
    const frame = requestAnimationFrame(() =>
      area.current
        ?.closest(".follow-up-compose")
        ?.scrollIntoView({ block: "nearest" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [open, last, images, error]);

  async function attach(files?: File[]) {
    if (running || preparing) return;
    setError("");
    if (!vision) return setError(t("当前模型不支持图片，请切换到视觉模型。"));
    if (images.length + (files?.length ?? 1) > FOLLOW_UP_IMAGE_MAX)
      return setError(t("每次最多添加 {0} 张图片。", FOLLOW_UP_IMAGE_MAX));
    const run = ++attachmentRun.current;
    setPreparing(true);
    try {
      const added: string[] = [];
      if (files) {
        for (const file of files) added.push(await thumbnail(file));
      } else {
        const picked = await window.readfinch.call("pickFollowUpImage");
        if (picked)
          added.push(
            await thumbnail(new Blob([picked.bytes], { type: picked.type })),
          );
      }
      if (run === attachmentRun.current)
        setImages((previous) => [...previous, ...added]);
    } catch (e) {
      if (run === attachmentRun.current)
        setError(
          e instanceof DOMException
            ? t("图片格式或大小无效")
            : (e as Error).message,
        );
    } finally {
      if (run === attachmentRun.current) setPreparing(false);
    }
  }

  async function send(
    question = draft.trim(),
    attachments = images,
    retry = false,
  ) {
    if (!ready || !provider || !question || current.current) return;
    if (attachments.length && !vision)
      return setError(t("当前模型不支持图片，请切换到视觉模型。"));
    const id = crypto.randomUUID();
    current.current = id;
    lastImages.current = attachments;
    follow.current = true;
    setError("");
    if (!retry) {
      setDraft("");
      setImages([]);
    }
    const previous = retry ? turns.slice(0, -1) : turns;
    setTurns([
      ...previous,
      {
        id,
        question,
        provider: provider.name + " · " + provider.model,
        imageCount: attachments.length,
        answer: "",
        status: "running",
        thinking: { status: "thinking", text: "" },
      },
    ]);
    try {
      await window.readfinch.call("followUp", {
        id,
        sessionId,
        providerId: provider.id,
        question,
        images: attachments,
        ...followUpContext(
          card,
          previous.filter((turn) => turn.status === "done"),
        ),
      });
    } catch (e) {
      finish(id, "error", (e as Error).message);
    }
  }

  return (
    <>
      <button
        className="text-button follow-up-toggle"
        aria-label={t("追问")}
        aria-expanded={open}
        aria-controls={region}
        onClick={() => setOpen(!open)}
      >
        <MessageCircle size={15} />
        {t("追问")}
        {turns.length > 0 && <small>{turns.length}</small>}
      </button>
      <section
        className="follow-up"
        id={region}
        hidden={!open}
        aria-label={t("追问对话")}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            if (e.nativeEvent.isComposing) return;
            if (running) stop();
            else setOpen(false);
          }
        }}
      >
        {turns.map((turn, i) => (
          <article className="follow-up-turn" key={turn.id}>
            <div className="follow-up-question">
              {turn.question}
              {turn.imageCount > 0 && (
                <small>{t("附 {0} 张图片", turn.imageCount)}</small>
              )}
            </div>
            <span className="follow-up-provider">{turn.provider}</span>
            {turn.thinking && <Thinking value={turn.thinking} />}
            {turn.answer && (
              <ChatAnswer
                text={turn.answer}
                source={turn.question}
                format="markdown"
                finished={turn.status !== "running"}
              />
            )}
            {turn.status === "error" && (
              <p role="alert">{turn.error || t("请求失败")}</p>
            )}
            {turn.status === "cancelled" && <small>{t("已停止")}</small>}
            {turn.status !== "running" && (
              <div className="follow-up-tools">
                {turn.answer && (
                  <>
                    <button
                      className="icon-button"
                      aria-label={t("复制回答")}
                      title={t("复制回答")}
                      onClick={() =>
                        void window.readfinch
                          .call("clipboardWrite", { text: turn.answer })
                          .then(() => setCopied(turn.id))
                          .catch((e) => setError(e.message))
                      }
                    >
                      {copied === turn.id ? (
                        <Check size={15} />
                      ) : (
                        <Copy size={15} />
                      )}
                    </button>
                    <Speak text={turn.answer} settings={config.tts} />
                  </>
                )}
                {i === turns.length - 1 && turn.status !== "done" && (
                  <>
                    <button
                      className="text-button"
                      disabled={!ready || (turn.imageCount > 0 && !vision)}
                      onClick={() =>
                        void send(turn.question, lastImages.current, true)
                      }
                    >
                      {t("重试")}
                    </button>
                    {turn.imageCount > 0 && (
                      <button
                        className="text-button"
                        disabled={!ready}
                        onClick={() => void send(turn.question, [], true)}
                      >
                        {t("不带图片重试")}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </article>
        ))}
        <div
          className="follow-up-compose"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (e.dataTransfer.files.length)
              void attach(Array.from(e.dataTransfer.files));
          }}
        >
          {images.length > 0 && (
            <div className="follow-up-images">
              {images.map((url, index) => (
                <button
                  key={index}
                  disabled={preparing}
                  aria-label={t("移除图片 {0}", index + 1)}
                  onClick={() => {
                    setError("");
                    setImages(images.filter((_, i) => index !== i));
                  }}
                >
                  <img src={url} alt="" />
                  <X size={12} />
                </button>
              ))}
            </div>
          )}
          <textarea
            ref={area}
            rows={2}
            maxLength={FOLLOW_UP_QUESTION_MAX}
            value={draft}
            aria-label={t("输入追问")}
            placeholder={t("针对原文和结果提问…")}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={(e) => {
              if (e.clipboardData.files.length) {
                e.preventDefault();
                void attach(Array.from(e.clipboardData.files));
              }
            }}
            onKeyDown={(e) => {
              if (
                e.key !== "Enter" ||
                e.shiftKey ||
                e.ctrlKey ||
                e.altKey ||
                e.metaKey ||
                e.nativeEvent.isComposing ||
                e.keyCode === 229
              )
                return;
              e.preventDefault();
              if (!e.repeat) void send();
            }}
          />
          <div className="follow-up-tools">
            <ProviderSelect
              config={config}
              label={t("追问提供商")}
              value={provider?.id ?? null}
              onChange={(id) => {
                if (id) {
                  setProviderId(id);
                  setError("");
                }
              }}
            />
            <span className="grow" />
            {!!turns.length && (
              <button
                className="icon-button"
                onClick={clear}
                disabled={preparing}
                aria-label={t("清空追问")}
                title={t("清空追问")}
              >
                <Trash2 size={15} />
              </button>
            )}
            <button
              className="icon-button"
              disabled={!vision || running || preparing}
              aria-label={t("添加图片")}
              title={
                vision
                  ? t("添加图片")
                  : t("当前模型不支持图片，请切换到视觉模型。")
              }
              onClick={() => void attach()}
            >
              <ImagePlus size={16} />
            </button>
            {running ? (
              <button
                className="icon-button"
                aria-label={t("停止追问")}
                onClick={stop}
              >
                <Square size={15} />
              </button>
            ) : (
              <button
                className="icon-button send-question"
                aria-label={t("发送追问")}
                title={t("发送追问")}
                disabled={
                  !ready || !draft.trim() || (!!images.length && !vision)
                }
                onClick={() => void send()}
              >
                <Send size={15} />
              </button>
            )}
          </div>
          {(!provider ||
            needsKey ||
            error ||
            (images.length > 0 && !vision)) && (
            <p role="alert">
              {error ||
                (!provider
                  ? t("请选择可用于追问的 AI 提供商。")
                  : needsKey
                    ? t("此服务尚未配置 API Key，请在设置中添加")
                    : t("当前模型不支持图片，请切换到视觉模型。"))}
              {(!provider || needsKey) && (
                <button
                  className="text-button"
                  onClick={() =>
                    void window.readfinch.call("settingsOpen", { tab: "text" })
                  }
                >
                  {t("配置文字模型")}
                </button>
              )}
            </p>
          )}
          {!turns.length && (
            <p className="microcopy">
              {t("发送时附上原文和结果。追问仅保留在本次浮窗中。")}
            </p>
          )}
          {turns.length > 0 && (
            <p className="microcopy">
              {t("发送时会附上原文、结果和最近 6 轮问答。")}
            </p>
          )}
        </div>
      </section>
    </>
  );
}
