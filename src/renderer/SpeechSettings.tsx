import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  ChevronDown,
  Play,
  Square,
  RotateCcw,
  Plus,
  X,
} from "lucide-react";
import type { Config } from "../shared/config";
import { t } from "../shared/i18n";
import { guardToggleKey, isComposing } from "./keyboard";
import {
  OnlineVoiceIdSchema,
  onlineVoices,
  speechLanguageKeys,
  speechTag,
  voiceForLanguage,
  type SpeechConfig,
  type VoiceChoice,
} from "../shared/tts";
import { ProviderSelect } from "./ProviderSelect";
import { speakText, stopSpeaking, useSpeechStatus, useVoices } from "./speech";

const examples: Record<string, string> = {
  en: "Hello from ReadFinch. This is my reading voice.",
  zh: "你好，欢迎使用伴读雀。这是我的朗读声音。",
  "zh-Hant": "你好，歡迎使用伴讀雀。這是我的朗讀聲音。",
  ja: "こんにちは。これが私の読み上げ音声です。",
  ko: "안녕하세요. 이것이 저의 읽기 목소리입니다.",
  fr: "Bonjour. Voici ma voix de lecture.",
  de: "Hallo. So klingt meine Vorlesestimme.",
  es: "Hola. Esta es mi voz de lectura.",
  it: "Ciao. Questa è la mia voce.",
  pt: "Olá. Esta é a minha voz.",
  ru: "Здравствуйте. Это мой голос.",
  ar: "مرحباً. هذا هو صوتي عند القراءة.",
  hi: "नमस्ते। यह मेरी आवाज़ है।",
};
const english = new Intl.DisplayNames(["en"], { type: "language" });
const normalize = (text: string) => text.normalize("NFKC").toLowerCase();

function voiceOption(voice: VoiceChoice, names: Intl.DisplayNames) {
  const tag = speechTag(voice.lang);
  const language = tag !== "und" && tag !== "mul" ? names.of(tag) : "";
  const source = voice.local ? t("本机") : t("在线");
  const description = language ? source + " · " + language : source;
  const keywords = normalize(
    [
      voice.name,
      voice.id,
      voice.lang,
      tag,
      description,
      language && english.of(tag),
    ].join(" "),
  );
  return { ...voice, description, keywords };
}

function VoicePicker({
  label,
  value,
  voices,
  empty,
  change,
}: {
  label: string;
  value: string;
  voices: ReturnType<typeof voiceOption>[];
  empty: string;
  change: (s: string) => void;
}) {
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(""),
    [highlighted, setHighlighted] = useState<string | null>(null);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const selected = voices.find((v) => v.id === value);
  const terms = normalize(query).trim().split(/\s+/);
  const items = [
    {
      id: "",
      name: empty,
      lang: "",
      description: "",
      keywords: normalize(empty),
    },
    ...voices,
  ].filter((v) => terms.every((term) => v.keywords.includes(term)));
  // System voices can arrive after the menu has opened. Follow the voice ID,
  // not its old position or the reset option at the top of the list.
  const activeId = highlighted ?? (query.trim() ? items[0]?.id : value);
  const index = items.findIndex((item) => item.id === activeId);
  const active = items[index];
  useLayoutEffect(() => {
    // Enter and Escape leave focus here. The next keystroke or IME commit
    // starts a fresh search, replacing the displayed voice name.
    if (!open && input.current === document.activeElement)
      input.current?.select();
  }, [open]);
  useLayoutEffect(() => {
    if (open && index >= 0)
      document
        .getElementById(id + "-" + index)
        ?.scrollIntoView({ block: "nearest" });
  }, [open, index, id, query]);
  function choose(id: string) {
    if (id !== value) change(id);
    setOpen(false);
  }
  function show() {
    if (!open) {
      setOpen(true);
      setQuery("");
      setHighlighted(null);
    }
  }
  return (
    <div
      className="tts-picker"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <div>
        <input
          ref={input}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-autocomplete="list"
          aria-controls={open ? id : undefined}
          aria-activedescendant={open && active ? id + "-" + index : undefined}
          placeholder={t("搜索音色或语言")}
          value={
            open
              ? query
              : (selected?.name ??
                (value
                  ? t("不可用 · {0}", value.split(":").slice(1).join(":"))
                  : empty))
          }
          onFocus={show}
          onClick={show}
          onChange={(e) => {
            show();
            setQuery(e.target.value);
            setHighlighted(null);
          }}
          onKeyDown={(e) => {
            if (isComposing(e.nativeEvent)) return;
            if (e.key === "Escape") {
              e.preventDefault();
              setOpen(false);
            }
            if (e.key === "Enter") {
              e.preventDefault();
              if (open && active) choose(active.id);
              else show();
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (!open) return show();
              if (!items.length) return;
              const next = Math.max(
                0,
                Math.min(
                  items.length - 1,
                  index + (e.key === "ArrowDown" ? 1 : -1),
                ),
              );
              setHighlighted(items[next].id);
            }
          }}
        />
        <ChevronDown size={14} aria-hidden="true" />
      </div>
      {open && (
        <div role="listbox" id={id} aria-label={label} className="tts-options">
          {items.map((v, i) => (
            <button
              key={v.id}
              type="button"
              role="option"
              id={id + "-" + i}
              title={
                v.lang && v.lang !== "mul" ? v.name + " · " + v.lang : v.name
              }
              tabIndex={-1}
              aria-selected={v.id === value}
              data-active={active?.id === v.id}
              onMouseDown={(e) => e.preventDefault()}
              onPointerMove={() => setHighlighted(v.id)}
              onClick={() => choose(v.id)}
            >
              <span>{v.name}</span>
              {v.description && <small>{v.description}</small>}
              {v.id === value && <Check size={14} aria-hidden />}
            </button>
          ))}
          {!items.length && <span className="hint">{t("没有匹配的音色")}</span>}
        </div>
      )}
    </div>
  );
}
function Dial({
  id,
  label,
  hint,
  value,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: number;
  onChange: (n: number) => void;
}) {
  const [number, setNumber] = useState(String(value));
  useEffect(() => setNumber(String(value)), [value]);
  function commit() {
    const n = Number(number);
    if (number.trim() && Number.isFinite(n)) {
      const valid = Math.min(100, Math.max(-100, Math.round(n)));
      onChange(valid);
      setNumber(String(valid));
    } else setNumber(String(value));
  }
  return (
    <div className="tts-row" id={id}>
      <div>
        <h3>{label}</h3>
        <p>{hint}</p>
      </div>
      <div className="tts-dial">
        <input
          type="range"
          min={-100}
          max={100}
          step={1}
          value={value}
          aria-label={label}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <input
          type="number"
          min={-100}
          max={100}
          value={number}
          aria-label={t("{0}数值", label)}
          onChange={(e) => setNumber(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !isComposing(e.nativeEvent))
              e.currentTarget.blur();
          }}
        />
      </div>
    </div>
  );
}

// An in-flight sample belongs to the voice and settings the listener
// picked. Editing an unrelated rule should leave that sample alone.
function usePreviewLifetime(
  key: string,
  language: string,
  voice: string,
  { rate, pitch, volume, onlineProviderId }: SpeechConfig,
) {
  const provider = voice.startsWith("api:") ? onlineProviderId : null;
  useLayoutEffect(
    () => () => stopSpeaking(key),
    [key, language, voice, rate, pitch, volume, provider],
  );
}

export function SpeechSettings({
  config,
  target,
  value,
  onChange,
  flush,
}: {
  config: Config;
  target?: { speechLanguage: string };
  value: SpeechConfig;
  onChange: (v: SpeechConfig) => void;
  flush: () => Promise<unknown>;
}) {
  const installed = useVoices(),
    speech = useSpeechStatus(),
    [language, setLanguage] = useState("en"),
    [custom, setCustom] = useState(""),
    [error, setError] = useState("");
  const languageField = useRef<HTMLSelectElement>(null);
  useLayoutEffect(() => {
    if (!target || target.speechLanguage === "und") return;
    setLanguage(target.speechLanguage);
    languageField.current?.focus({ preventScroll: true });
    languageField.current?.scrollIntoView({ block: "center" });
  }, [target]);
  const provider = config.providers.find(
    (p) => p.id === value.onlineProviderId,
  );
  const locale = document.documentElement.lang || "zh-CN";
  const names = useMemo(
    () => new Intl.DisplayNames([locale], { type: "language" }),
    [locale],
  );
  const voices = useMemo(
    () =>
      [...installed, ...onlineVoices(value, provider)].map((voice) =>
        voiceOption(voice, names),
      ),
    [installed, value, provider, names],
  );
  const tags = [
    ...new Set([
      ...Object.keys(examples),
      ...Object.keys(value.languageVoices),
      ...installed.flatMap((v) => [
        speechTag(v.lang),
        speechTag(v.lang).split("-")[0],
      ]),
      ..."af am az be bg bn bs ca cs cy da el et eu fa fi fil ga gl gu he hr hu hy id is jv ka kk km kn ku ky la lo lt lv mk ml mn mr ms mt my ne nl no pa pl ps ro si sk sl so sq sr sv sw ta te th tr uk ur uz vi yue zu".split(
        " ",
      ),
      language,
    ]),
  ];
  const update = (p: Partial<SpeechConfig>) => onChange({ ...value, ...p });
  function bind(id: string) {
    const languageVoices = { ...value.languageVoices };
    if (id) languageVoices[language] = id;
    else delete languageVoices[language];
    update({ languageVoices });
  }
  function removeVoice(name: string) {
    const id = "api:" + name;
    update({
      customVoices: value.customVoices.filter((v) => v !== name),
      defaultVoice: value.defaultVoice === id ? "" : value.defaultVoice,
      languageVoices: Object.fromEntries(
        Object.entries(value.languageVoices).filter(
          ([, voice]) => voice !== id,
        ),
      ),
    });
  }
  const fallbackTag = voices.find((v) => v.id === value.defaultVoice)?.lang;
  const fallbackLanguage =
    fallbackTag && fallbackTag !== "mul" ? fallbackTag : language;
  const languageVoice = value.languageVoices[language];
  // The first option removes the exact rule. Show the broader assignment
  // it will reveal, even while a regional override is still selected.
  const broader = { ...value.languageVoices };
  delete broader[language];
  const parent = voiceForLanguage(
    voices,
    { ...value, languageVoices: broader },
    language,
  );
  const inherited = parent?.assignedLanguage ? parent : undefined;
  usePreviewLifetime(
    "preview-default",
    fallbackLanguage,
    value.defaultVoice,
    value,
  );
  usePreviewLifetime(
    "preview-language",
    language,
    languageVoice || inherited?.id || value.defaultVoice,
    value,
  );
  async function preview(fallback: boolean) {
    const key = fallback ? "preview-default" : "preview-language";
    if (speech.key === key && ["loading", "playing"].includes(speech.status)) {
      stopSpeaking();
      return;
    }
    setError("");
    try {
      const forced = fallback ? value.defaultVoice : languageVoice;
      const sampleLanguage = speechTag(fallback ? fallbackLanguage : language);
      const sample =
        speechLanguageKeys(new Intl.Locale(sampleLanguage))
          .map((tag) => examples[tag])
          .find(Boolean) ??
        new Intl.DisplayNames([sampleLanguage], { type: "language" }).of(
          sampleLanguage,
        ) ??
        examples.en;
      await speakText(sample, sampleLanguage, {
        key,
        prepare: flush,
        voice: forced,
        config: fallback ? { ...value, languageVoices: {} } : value,
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function playButton(fallback: boolean) {
    const playing =
      speech.key === (fallback ? "preview-default" : "preview-language") &&
      ["playing", "loading"].includes(speech.status);
    const label = playing
      ? t("停止朗读")
      : t(fallback ? "试听兜底语音" : "试听语言语音");
    return (
      <button
        type="button"
        className="secondary tts-preview"
        aria-label={label}
        aria-pressed={playing}
        aria-busy={playing && speech.status === "loading"}
        title={label}
        disabled={!playing && !voices.length}
        onKeyDown={guardToggleKey}
        onClick={() => void preview(fallback)}
      >
        {playing ? <Square size={14} /> : <Play size={14} />}
      </button>
    );
  }
  return (
    <div className="tts-settings">
      <section>
        <h2>{t("语音")}</h2>
        <div className="tts-row stacked">
          <div>
            <h3>{t("语言音色")}</h3>
            <p>{t("先选语言，再选择朗读它时使用的音色。")}</p>
          </div>
          <div className="tts-voice-line">
            <select
              ref={languageField}
              aria-label={t("朗读语言")}
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              {tags.map((tag) => (
                <option key={tag} value={tag}>
                  {names.of(tag) ?? tag}
                </option>
              ))}
            </select>
            <VoicePicker
              label={t("语言音色")}
              voices={voices}
              value={value.languageVoices[language] ?? ""}
              empty={
                inherited?.assignedLanguage
                  ? t(
                      "沿用{0}音色 · {1}",
                      names.of(inherited.assignedLanguage),
                      inherited.name,
                    )
                  : t("使用兜底语音")
              }
              change={bind}
            />
            {playButton(false)}
            <button
              className="secondary compact"
              disabled={!value.languageVoices[language]}
              onClick={() => bind("")}
            >
              {t("重置")}
            </button>
          </div>
        </div>
        <div className="tts-row">
          <div>
            <h3>{t("兜底语音")}</h3>
            <p>{t("没有单独指定音色时使用。自动模式会匹配本机语言。")}</p>
          </div>
          <div className="tts-fallback">
            <VoicePicker
              label={t("兜底音色")}
              voices={voices}
              value={value.defaultVoice}
              empty={t("自动匹配系统语音")}
              change={(defaultVoice) => update({ defaultVoice })}
            />
            {playButton(true)}
          </div>
        </div>
        {!installed.some((v) => v.local) && (
          <p className="hint">
            {t("尚未发现本机语音，可以在系统中添加语音或配置在线朗读。")}
          </p>
        )}
        {(error || speech.error) && (
          <p role="alert" className="alert error">
            {error || speech.error}
          </p>
        )}
      </section>
      <section>
        <header>
          <h2>{t("朗读")}</h2>
          <button
            className="text-button"
            disabled={!value.rate && !value.pitch && !value.volume}
            onClick={() => update({ rate: 0, pitch: 0, volume: 0 })}
          >
            <RotateCcw size={13} />
            {t("恢复默认")}
          </button>
        </header>
        <Dial
          id="tts-rate"
          label={t("语速")}
          hint={t("调慢或加快朗读，0 为正常语速。")}
          value={value.rate}
          onChange={(rate) => update({ rate })}
        />
        <Dial
          id="tts-pitch"
          label={t("音高")}
          hint={t("调低或调高声音，0 为原始音高。")}
          value={value.pitch}
          onChange={(pitch) => update({ pitch })}
        />
        <Dial
          id="tts-volume"
          label={t("音量")}
          hint={t("从静音到最大音量，0 为基准音量。")}
          value={value.volume}
          onChange={(volume) => update({ volume })}
        />
      </section>
      <section id="online-voices">
        <h2>{t("在线语音")}</h2>
        <div className="tts-row">
          <div>
            <h3>{t("在线朗读提供商")}</h3>
            <p>
              {t(
                "选择语音合成提供商，音色列表会随之更新。使用在线音色时，朗读文字会发送给该提供商。",
              )}
            </p>
          </div>
          <ProviderSelect
            config={config}
            value={value.onlineProviderId}
            label={t("在线朗读提供商")}
            purpose="tts"
            emptyLabel={t("不使用在线服务")}
            onChange={(onlineProviderId) => update({ onlineProviderId })}
          />
        </div>
        <div className="tts-provider-help">
          <button
            className="text-button"
            onClick={() =>
              void window.readfinch.call("settingsOpen", { tab: "text" })
            }
          >
            {t("配置 API 提供商")}
          </button>
        </div>
        {value.onlineProviderId && (
          <div className="tts-row">
            <div>
              <h3>{t("自定义在线音色")}</h3>
              <p>{t("填写提供商支持的音色 ID，即可在音色列表中选择。")}</p>
            </div>
            <div className="tts-custom">
              <input
                maxLength={200}
                aria-label={t("在线音色 ID")}
                value={custom}
                placeholder="voice-id"
                onChange={(e) => setCustom(e.target.value)}
              />
              <button
                className="secondary compact"
                disabled={
                  !OnlineVoiceIdSchema.safeParse(custom).success ||
                  value.customVoices.length >= 48 ||
                  voices.some((v) => v.id === "api:" + custom.trim())
                }
                onClick={() => {
                  update({
                    customVoices: [...value.customVoices, custom.trim()],
                  });
                  setCustom("");
                }}
              >
                <Plus size={14} />
                {t("添加")}
              </button>
            </div>
          </div>
        )}
        {value.onlineProviderId && value.customVoices.length > 0 && (
          <div className="tts-custom-list">
            {value.customVoices.map((name) => (
              <span key={name}>
                {name}
                <button
                  className="icon-button"
                  type="button"
                  aria-label={t("移除音色 {0}", name)}
                  title={t("移除音色 {0}", name)}
                  onClick={() => removeVoice(name)}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
