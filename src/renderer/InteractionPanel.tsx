import { isTranslationOnly } from "../shared/provider-presets";
import { withProviderNames } from "../shared/provider-labels";
import { missingProviderKey } from "../shared/headers";
import { resultLanguageName } from "../shared/languages";
import { languageCaption } from "./language-picker";
import { t, actionLabel } from "../shared/i18n";
import { stopSpeaking } from "./speech";
import { CaptureNotice, ReadingNotice, SpeechNotice } from "./ReadingNotice";
import {
  isComposing,
  readingBlock,
  readingShortcut,
  selectReadingBlock,
} from "./keyboard";
import { handlePanelCommand, panelButton } from "./panel-shortcuts";
import { reverseLanguages } from "./reverse-languages";
import { useCopyFeedback } from "./useCopyFeedback";
import { useOcrImageInput } from "./useOcrImageInput";
import { PanelTextArea } from "./PanelTextArea";
import { MAX_INPUT_LENGTH } from "../shared/api";
import { OcrLineJoin } from "./OcrLineJoin";
import { replaceEditorText } from "./replaceEditorText";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import {
  Pin,
  PinOff,
  X,
  Settings2,
  Copy,
  Check,
  RotateCcw,
  Square,
  ChevronDown,
  Clipboard,
  ScanLine,
  ImagePlus,
  LoaderCircle,
  ArrowUpRight,
  Pencil,
  ChevronUp,
  PanelTop,
  GripHorizontal,
  ArrowLeftRight,
} from "lucide-react";
import type {
  EventMap,
  Interaction,
  Snapshot,
  Capture,
  Comparison,
  TranslationDirection,
} from "../shared/api";
import type { Action } from "../shared/config";
import { ProviderSelect } from "./ProviderSelect";
import {
  dismissPanelSelect,
  panelSelectEvents,
  SelectCaption,
} from "./panel-select";
import { CommandChooser, CommandSwitch } from "./CommandChooser";
import { actionModel, providerCanServe, type ModelRef } from "../shared/models";
import { ocrProfiles } from "../shared/config";
import { ActionIcon, BrandMark, LanguageSelect, ReferenceIcon } from "./ui";
import {
  notebookKey,
  noteSourceApp,
  type NoteInput,
  type SuggestionCardData,
} from "../shared/notes";
import { NoteSuggestionCard } from "./NoteSuggestionCard";
import { Result, Speak, copyableResult } from "./Result";
import { StreamingParagraph } from "./StreamingParagraph";
import { replacementText } from "../shared/result-text";
import { ResultFind } from "./ResultFind";
import { snapshotOutput, streamingValues } from "../shared/action-output";
import { SaveNote } from "./SaveNote";
import { CompareAction } from "./CompareAction";
import { Thinking, finishThinking, type ThinkingState } from "./Thinking";
import { FollowUp } from "./FollowUp";

function noteForResult(
  action: Action,
  source: string,
  session: Interaction | null,
  model: string,
  targetLanguage: string,
): Omit<NoteInput, "result"> {
  return {
    notebook: notebookKey(action),
    actionId: action.id,
    actionName: actionLabel(action),
    format: action.format,
    outputView: snapshotOutput(action),
    source,
    sourceApp: noteSourceApp(session),
    model,
    targetLanguage,
  };
}

function selectionHint(javaBridgeUnavailable?: boolean) {
  return t(
    javaBridgeUnavailable
      ? "当前 Java 应用尚未连接 Java Access Bridge。在 IntelliJ IDEA 中，请到「设置 → 外观与行为 → 外观」启用「支持屏幕阅读器」，然后重启 IDE。"
      : "可以先选择文字。图片、扫描 PDF、视频或无法选择的界面，用框选取词。",
  );
}

export function InteractionPanel({ snapshot }: { snapshot: Snapshot }) {
  const [session, setSession] = useState<Interaction | null>(null);
  const [text, setText] = useState("");
  const [context, setContext] = useState("");
  const overLimit =
    text.length > MAX_INPUT_LENGTH || context.length > MAX_INPUT_LENGTH;
  const [image, setImage] = useState<Capture | null>(null);
  const [target, setTarget] = useState(snapshot.config.defaults.targetLanguage);
  const [direction, setDirection] = useState<TranslationDirection>();
  const fixedTargetFor = useRef<string | null>(null);
  const [sourceLanguage, setSourceLanguage] = useState(
    snapshot.config.defaults.sourceLanguage,
  );
  const [ocrProfile, setOcrProfile] = useState(
    snapshot.config.defaults.ocrProfileId,
  );
  const [startedOcrProfile, setStartedOcrProfile] = useState("");
  const [activeAction, setActiveAction] = useState<Action | null>(null);
  const [result, setResult] = useState("");
  const [thinking, setThinking] = useState<ThinkingState | null>(null);
  const [thinkingRun, setThinkingRun] = useState("");
  const [readError, setReadError] = useState<EventMap["inputReadError"]>();
  const [submitted, setSubmitted] = useState<{
    text: string;
    context: string;
    sourceLanguage: string;
    detectedLanguage?: string;
    languageDetection?: EventMap["job"]["languageDetection"];
    targetLanguage: string;
    providerId: string;
  } | null>(null);
  const resultSource = submitted?.text ?? "";
  const draftChanged =
    !!submitted && (submitted.text !== text || submitted.context !== context);
  const [phase, setPhase] = useState<
    "idle" | "setup" | "running" | "done" | "cancelled" | "error"
  >("idle");
  const [kind, setKind] = useState<"text" | "ocr">("text");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState(0);
  const [confidence, setConfidence] = useState<number>();
  const replacementOcr = useRef<{ text: string; confidence?: number } | null>(
    null,
  );
  const [keptOcrText, setKeptOcrText] = useState(false);
  const [ocrEditorVersion, setOcrEditorVersion] = useState(0);
  const [pinned, setPinned] = useState(false);
  const [readingSize, setReadingSize] = useState<number>();
  const [editor, setEditor] = useState<{ original?: string } | null>(null);
  const editing = editor !== null;
  const editButton = useRef<HTMLButtonElement>(null);
  const {
    copied: confirmation,
    copyError,
    copy,
    resetCopy,
  } = useCopyFeedback();
  const [expanded, setExpanded] = useState(false);
  const [sourceOverflows, setSourceOverflows] = useState(false);
  const sourceText = useRef<HTMLParagraphElement>(null);
  const clickedText = useRef<Element | null>(null);
  const sourceEditor = useRef<HTMLTextAreaElement>(null);
  const [suggestions, setSuggestions] = useState<SuggestionCardData | null>(
    null,
  );
  const resultRun = useRef("");
  const [noteError, setNoteError] = useState("");
  const noteDraft = useRef<Omit<NoteInput, "result"> | null>(null);
  const [previous, setPrevious] = useState<{
    action: Action;
    submitted: NonNullable<typeof submitted>;
    result: string;
    thinking: ThinkingState | null;
    note: Omit<NoteInput, "result">;
    suggestionId?: string;
    reverse?: { image: Capture | null; fixedTarget: string | null };
    direction?: TranslationDirection;
    request: Comparison | null;
  } | null>(null);
  const request = useRef<Comparison | null>(null);
  const [showImage, setShowImage] = useState(true);
  const [providerId, setProviderId] = useState(
    snapshot.config.defaults.textProfileId,
  );
  const hasEdits =
    draftChanged ||
    (!!submitted &&
      (sourceLanguage !== submitted.sourceLanguage ||
        providerId !== submitted.providerId ||
        (activeAction?.id === "translate" &&
          target !== submitted.targetLanguage)));
  const [inputProvider, setInputProvider] = useState<string | null>(null);
  const modelChoice = useRef<{ actionId: string; ref: ModelRef } | undefined>(
    undefined,
  );
  const autoRan = useRef("");
  const autoRecognized = useRef("");
  const translateAfterOcr = useRef("");
  const translateImage = !!image && session?.actionId === "translate";
  const firstTranslationScan =
    translateImage && !startedOcrProfile && !text.trim();
  const currentJob = useRef("");
  const translationIntent = useRef(0);
  const latestRun = useRef(run);
  latestRun.current = run;
  const shortcutAction = useRef<(id: string) => void>(() => {});
  const sessionId = useRef("");
  const content = useRef<HTMLDivElement>(null);
  const resultArea = useRef<HTMLElement>(null);
  const findBar = useRef<HTMLDivElement>(null);
  const notices = useRef<HTMLDivElement>(null);
  const defaults = useRef(snapshot.config.defaults);
  defaults.current = snapshot.config.defaults;
  const running = phase === "running";
  const cfg = useMemo(
    () => withProviderNames(snapshot.config, snapshot.interfaceLocale),
    [snapshot.config, snapshot.interfaceLocale],
  );
  // Other panels write shared defaults. A retry must use this card's controls.
  const keepChoices = pinned || activeAction?.id === "translate";
  useEffect(() => {
    if (keepChoices) return;
    setTarget(cfg.defaults.targetLanguage);
    setSourceLanguage(cfg.defaults.sourceLanguage);
  }, [keepChoices, cfg.defaults.targetLanguage, cfg.defaults.sourceLanguage]);
  const enabled = cfg.actions.filter((action) => action.enabled);
  const providerPurpose =
    "action:" +
    (activeAction?.id ?? (enabled.length === 1 ? enabled[0].id : ""));
  const selectedProviderId = activeAction ? providerId : inputProvider;
  const provider = cfg.providers.find(
    (item) =>
      item.enabled &&
      item.id === selectedProviderId &&
      providerCanServe(item, providerPurpose),
  );
  const availableOcr = ocrProfiles(cfg).map((item) =>
    item.kind === "offline" ? { ...item, name: t(item.name) } : item,
  );
  const selectedOcr = availableOcr.find((item) => item.id === ocrProfile);
  const missingKey = missingProviderKey(provider, snapshot.credentialIds);
  const configured =
    !!provider &&
    (!!provider.model.trim() || isTranslationOnly(provider)) &&
    !missingKey;

  // A retry must not replace a reviewed draft with a partial or empty answer.
  function finishOcr(completed: boolean) {
    const replacement = replacementOcr.current;
    if (!replacement) return;
    if (completed && replacement.text.trim()) {
      const area = sourceEditor.current;
      if (area?.value !== replacement.text) {
        const focused = document.activeElement;
        if (!area || !replaceEditorText(area, replacement.text)) {
          setOcrEditorVersion((version) => version + 1);
          setText(replacement.text);
        }
        if (area) area.scrollTop = 0;
        if (focused instanceof HTMLElement && focused !== document.body)
          focused.focus({ preventScroll: true });
      }
      setConfidence(replacement.confidence);
    } else setKeptOcrText(true);
    replacementOcr.current = null;
  }
  const pendingInputRead = useRef(0);
  const composing = useRef(false);
  function cancelInputRead() {
    if (!pendingInputRead.current) return;
    void window.readfinch.call("cancelInputRead", {
      generation: pendingInputRead.current,
    });
    pendingInputRead.current = 0;
  }
  function stop() {
    translateAfterOcr.current = "";
    // Running or retrying the current text or image is a new decision even
    // when pressing Enter or clicking a command produces no input event.
    cancelInputRead();
    setReadError(undefined);
    finishOcr(false);
    resetCopy();
    translationIntent.current++;
    const id = currentJob.current || resultRun.current;
    if (id) void window.readfinch.call("cancel", { id });
    currentJob.current = "";
    resultRun.current = "";
    setSuggestions(null);
    setThinking((value) => finishThinking(value, "cancelled"));
    setPhase((value) => (value === "running" ? "cancelled" : value));
  }
  // Report only input state transitions. Keep the text and caret here.
  const inputDraft = !image && (submitted ? draftChanged : !!(text || context));
  const inputState = inputDraft ? "draft" : submitted ? "submitted" : "blank";
  useEffect(() => {
    if (
      session?.source !== "empty" &&
      session?.source !== "selection-unavailable"
    )
      return;
    void window.readfinch.call("panelInputState", {
      sessionId: session.id,
      state: inputState,
    });
  }, [session?.id, session?.source, inputState]);
  const focusInputDraft = useEffectEvent((id: string) => {
    if (sessionId.current !== id) return;
    if (
      document.activeElement?.matches(
        ".source-editor, .source-supplement textarea",
      )
    )
      return;
    dismissPanelSelect();
    if (sourceEditor.current) sourceEditor.current.focus();
    else editSource(text);
  });
  useEffect(() => {
    function receive(value: Interaction | null) {
      if (!value || sessionId.current === value.id) return;
      dismissPanelSelect();
      pendingInputRead.current = 0;
      composing.current = false;
      stop();
      if (value.source === "empty" && value.clipboardNotice)
        setReadError({ source: "clipboard", message: value.clipboardNotice });
      sessionId.current = value.id;
      setReadingSize(undefined);
      clickedText.current = null;
      setInputProvider(null);
      setPrevious(null);
      const saved = value.restored?.card;
      const restoredOcr = !!value.restored && !saved;
      fixedTargetFor.current =
        value.comparison || saved?.fixedTarget ? value.text : null;
      setSession(value);
      setText(value.text);
      setImage(value.capture ?? null);
      setContext(saved?.context ?? value.comparison?.context ?? "");
      setResult(saved?.result ?? "");
      setThinking(null);
      setThinkingRun(value.id);
      const primaryTarget = saved?.fixedTarget
        ? saved.targetLanguage
        : (value.comparison?.targetLanguage ?? defaults.current.targetLanguage);
      setSubmitted(
        saved
          ? {
              text: value.text,
              context: saved.context,
              sourceLanguage: saved.sourceLanguage,
              detectedLanguage: saved.detectedLanguage,
              targetLanguage: primaryTarget,
              providerId: saved.providerId,
            }
          : null,
      );
      setPhase(value.restored ? "done" : "idle");
      setKind(value.capture ? "ocr" : "text");
      setError(value.error ?? "");
      setConfidence(undefined);
      setKeptOcrText(false);
      setEditor(
        !value.text && value.source !== "selection-unavailable" ? {} : null,
      );
      setShowImage(true);
      setPinned(!!value.pinned);
      setExpanded(restoredOcr);
      noteDraft.current = saved
        ? noteForResult(
            saved.action,
            value.text,
            value,
            saved.model,
            saved.targetLanguage,
          )
        : null;
      request.current = saved
        ? {
            actionId: saved.action.id,
            providerId: saved.providerId,
            text: value.text,
            context: saved.context,
            sourceLanguage: saved.sourceLanguage,
            targetLanguage: saved.targetLanguage,
          }
        : null;
      setDirection(
        saved?.action.id === "translate"
          ? {
              targetLanguage: saved.targetLanguage,
              autoSwitched: saved.autoSwitched,
            }
          : undefined,
      );
      setNoteError("");
      setTarget(primaryTarget);
      setSourceLanguage(
        saved?.sourceLanguage ??
          value.comparison?.sourceLanguage ??
          defaults.current.sourceLanguage,
      );
      setOcrProfile(defaults.current.ocrProfileId);
      setStartedOcrProfile("");
      setActiveAction(saved?.action ?? null);
      setProviderId(saved?.providerId ?? defaults.current.textProfileId);
      modelChoice.current = saved
        ? {
            actionId: saved.action.id,
            ref: { providerId: saved.providerId, model: saved.model },
          }
        : undefined;
      content.current?.closest(".panel-scroll")?.scrollTo({ top: 0 });
      stopSpeaking();
    }
    const offs = [
      window.readfinch.on("interaction", receive),
      window.readfinch.on("focusInputDraft", (id) => focusInputDraft(id)),
      window.readfinch.on("inputReadStarted", (generation) => {
        pendingInputRead.current = generation;
        setReadError(undefined);
      }),
      window.readfinch.on("inputReadError", (issue) => {
        pendingInputRead.current = 0;
        setReadError(issue);
      }),
      window.readfinch.on("noteSuggestions", (value) => {
        if (value.id === resultRun.current)
          setSuggestions(value.items.length ? value : null);
      }),
      window.readfinch.on("actionShortcut", ({ actionId }) =>
        shortcutAction.current(actionId),
      ),
      window.readfinch.on("hidden", () => {
        dismissPanelSelect();
        pendingInputRead.current = 0;
        composing.current = false;
        setPrevious(null);
        stop();
        stopSpeaking();
      }),
      window.readfinch.on("job", (event) => {
        if (event.id !== currentJob.current) return;
        const { languageDetection, detectedLanguage } = event;
        if (languageDetection)
          setSubmitted(
            (current) =>
              current && { ...current, languageDetection, detectedLanguage },
          );
        if (event.translation) {
          setDirection(event.translation);
          if (noteDraft.current)
            noteDraft.current.targetLanguage = event.translation.targetLanguage;
          if (request.current)
            request.current.targetLanguage = event.translation.targetLanguage;
        }
        if (event.kind === "text" && event.thinking)
          setThinking(event.thinking);
        if (event.kind === "ocr") {
          // Match textarea.value before comparing, counting or joining lines.
          const recognized = event.text?.replace(/\r\n?/g, "\n");
          const replacement = replacementOcr.current;
          if (replacement) {
            if (recognized !== undefined) replacement.text = recognized;
            if (event.confidence !== undefined)
              replacement.confidence = event.confidence;
          } else {
            if (recognized !== undefined) setText(recognized);
            if (event.confidence !== undefined) setConfidence(event.confidence);
          }
        } else if (event.text !== undefined) setResult(event.text);
        if (event.progress !== undefined) setProgress(event.progress);
        if (
          event.status === "done" ||
          event.status === "error" ||
          event.status === "cancelled"
        ) {
          const outcome = event.status;
          const completed = outcome === "done";
          // Unlock the textarea before replacing a reviewed draft. A direct
          // value assignment can replay old undo entries against new text.
          if (completed && replacementOcr.current)
            flushSync(() => setPhase(outcome));
          else setPhase(outcome);
          if (completed) setPrevious((old) => (old?.reverse ? old : null));
          if (event.kind === "ocr") finishOcr(completed);
          setThinking((value) => finishThinking(value, outcome));
          setError(
            event.status === "error" ? (event.message ?? t("请求失败")) : "",
          );
          currentJob.current = "";
        }
      }),
      window.readfinch.on("selectionInvalid", () =>
        setSession((value) =>
          value?.selection
            ? { ...value, selection: { ...value.selection, canReplace: false } }
            : value,
        ),
      ),
    ];
    void window.readfinch.call("interactionGet").then(receive);
    const key = (event: KeyboardEvent) => {
      if (composing.current) return;
      readingKey(event);
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !event.repeat &&
        !isComposing(event) &&
        !document.querySelector("dialog[open]")
      ) {
        event.preventDefault();
        escapePanel();
      }
    };
    addEventListener("keydown", key);
    addEventListener("blur", dismissPanelSelect);
    // Electron action shortcuts have no KeyboardEvent.isComposing flag.
    // Losing the field can also end a composition without compositionend.
    const composition = (event: Event) => {
      composing.current = event.type === "compositionstart";
      if (composing.current) cancelInputRead();
    };
    const ime = ["compositionstart", "compositionend", "focusout"];
    const edits = ["input", "paste", "drop"];
    for (const event of ime) addEventListener(event, composition, true);
    for (const event of edits) addEventListener(event, cancelInputRead, true);
    return () => {
      offs.forEach((off) => off());
      removeEventListener("keydown", key);
      removeEventListener("blur", dismissPanelSelect);
      for (const event of ime) removeEventListener(event, composition, true);
      for (const event of edits)
        removeEventListener(event, cancelInputRead, true);
    };
  }, []);
  useEffect(() => {
    if (!snapshot.platform.startsWith("darwin")) return;
    const reportFocus = (focused: boolean) => {
      if (sessionId.current)
        void window.readfinch
          .call("panelFocus", { focused, sessionId: sessionId.current })
          .catch(() => {});
    };
    const focus = () => reportFocus(true);
    const blur = () => reportFocus(false);
    window.addEventListener("focus", focus);
    window.addEventListener("blur", blur);
    if (document.hasFocus()) focus();
    return () => {
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", blur);
    };
  }, []);
  useEffect(() => {
    if (
      editing &&
      (session?.source === "empty" || session?.source === "action-test")
    )
      sourceEditor.current?.focus();
  }, [session?.id, editing]);
  useEffect(() => {
    if (
      !session?.actionId ||
      (session.source !== "selection" &&
        session.source !== "clipboard" &&
        !session.comparison) ||
      !!session.capture ||
      autoRan.current === session.id
    )
      return;
    const action = cfg.actions.find(
      (item) => item.id === session.actionId && item.enabled,
    );
    if (action) {
      autoRan.current = session.id;
      void run(action, session.comparison?.providerId);
    }
  }, [session?.id]);
  useEffect(() => {
    if (
      !session?.capture ||
      !["capture", "image", "clipboard"].includes(session.source) ||
      autoRecognized.current === session.id
    )
      return;
    // One recognition per explicit image acquisition. Background config updates
    // and returning to this card must not restart a cancelled job or upload an image.
    autoRecognized.current = session.id;
    if (selectedOcr?.kind === "offline") void recognize();
  }, [session?.id]);
  // Wait for the final OCR text to commit, including the last streamed chunk.
  // Consume this intent once. Later retries and edits stay in the review flow.
  useLayoutEffect(() => {
    if (
      !session ||
      session.id !== translateAfterOcr.current ||
      kind !== "ocr" ||
      phase !== "done"
    )
      return;
    translateAfterOcr.current = "";
    const translate = enabled.find((action) => action.id === "translate");
    if (
      translate &&
      selectedOcr &&
      text.trim() &&
      !overLimit &&
      session.id === sessionId.current
    )
      void run(translate);
  }, [phase, kind, session?.id]);
  useEffect(() => {
    const element = sourceText.current;
    if (!element) {
      setSourceOverflows(false);
      return;
    }
    const measure = () =>
      setSourceOverflows(
        element.scrollHeight >
          Math.ceil(parseFloat(getComputedStyle(element).lineHeight) * 2),
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, editing, session?.id]);
  useEffect(() => {
    if (!content.current) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const height = Math.max(
          180,
          Math.ceil(
            content.current!.getBoundingClientRect().height +
              (findBar.current?.offsetHeight ?? 0) +
              (notices.current?.offsetHeight ?? 0) +
              92,
          ),
        );
        void window.readfinch.call("panelResize", {
          height: Math.min(3000, height),
        });
      });
    });
    observer.observe(content.current);
    if (findBar.current) observer.observe(findBar.current);
    if (notices.current) observer.observe(notices.current);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [session?.id]);
  useLayoutEffect(() => {
    if (selectedOcr) return;
    // A settings change can remove the provider while its image request is
    // still running. Never attach its response or retry to the fallback.
    if (kind === "ocr") {
      if (running) stop();
      setPhase("idle");
      setError("");
      setConfidence(undefined);
    }
    setOcrProfile(cfg.defaults.ocrProfileId);
  }, [selectedOcr?.id, cfg.defaults.ocrProfileId, kind, running]);

  function completedCard() {
    if (
      phase !== "done" ||
      !activeAction ||
      !submitted ||
      !result ||
      !noteDraft.current
    )
      return null;
    return {
      action: activeAction,
      submitted,
      result,
      thinking,
      note: noteDraft.current,
      suggestionId: suggestions?.id,
      direction,
      request: request.current,
    };
  }
  async function run(
    action: Action,
    override?: string | ModelRef,
    targetOverride?: string,
    refresh = false,
  ) {
    if (overLimit || (running && kind === "ocr")) return;
    // A pinned card can outlive its command. Keep its result and draft
    // intact if the command was removed or disabled in another window.
    const current = enabled.find((item) => item.id === action.id);
    if (!current) return;
    if (
      unavailableProvider &&
      !override &&
      (!activeAction || activeAction.id === action.id)
    )
      return;
    action = current;
    if (!text.trim()) {
      if (!editing) setEditor({});
      return;
    }
    stop();
    setActiveAction(action);
    setDirection(undefined);
    setResult("");
    setThinking(null);
    setNoteError("");
    setError("");
    setKind("text");
    setKeptOcrText(false);
    setEditor(null);
    if (fixedTargetFor.current !== text) fixedTargetFor.current = null;
    setShowImage(false);
    const resultLanguage = resultLanguageName(targetOverride ?? target);
    const requested =
      typeof override === "string"
        ? { providerId: override }
        : override?.providerId
          ? override
          : !activeAction && inputProvider
            ? { providerId: inputProvider }
            : undefined;
    const remembered =
      activeAction && modelChoice.current?.actionId === action.id
        ? modelChoice.current.ref
        : undefined;
    const currentProvider =
      keepChoices && activeAction?.id === action.id
        ? { providerId }
        : undefined;
    const binding = actionModel(
      cfg,
      action,
      requested ?? remembered ?? currentProvider,
    );
    modelChoice.current =
      requested || remembered
        ? { actionId: action.id, ref: binding }
        : undefined;
    const selectedId = binding.providerId;
    const selected = cfg.providers.find((item) => item.id === selectedId);
    // Keep one completed card across a refresh or a command switch. Never
    // pair it with edited input or replace it with an unsuccessful attempt.
    const switching = activeAction?.id !== action.id;
    const retrying =
      refresh &&
      submitted?.providerId === selectedId &&
      noteDraft.current?.model === binding.model;
    if (
      !activeAction ||
      !submitted ||
      hasEdits ||
      submitted.targetLanguage !== (targetOverride ?? target) ||
      (!switching && !retrying && phase !== "setup")
    ) {
      setPrevious(null);
    } else if (
      phase === "done" &&
      !(previous?.reverse && retrying && !switching)
    ) {
      setPrevious(completedCard());
    }
    noteDraft.current = null;
    setInputProvider(null);
    setProviderId(selectedId);
    setSubmitted({
      text,
      context,
      sourceLanguage,
      targetLanguage: targetOverride ?? target,
      providerId: selectedId,
    });
    if (
      !selected?.enabled ||
      !providerCanServe(selected, "action:" + action.id) ||
      missingProviderKey(selected, snapshot.credentialIds) ||
      (!binding.model.trim() && !isTranslationOnly(selected))
    ) {
      setPhase("setup");
      return;
    }
    noteDraft.current = noteForResult(
      action,
      text,
      session,
      binding.model,
      resultLanguage,
    );
    const id = crypto.randomUUID();
    currentJob.current = id;
    resultRun.current = id;
    setThinkingRun(id);
    setThinking(
      selected && isTranslationOnly(selected)
        ? null
        : { status: "thinking", text: "" },
    );
    setPhase("running");
    try {
      request.current = {
        actionId: action.id,
        text,
        context,
        sourceLanguage,
        targetLanguage: resultLanguage,
        providerId: selectedId,
      };
      await window.readfinch.call("runAction", {
        ...request.current,
        id,
        fixedTarget: fixedTargetFor.current === text || !!targetOverride,
        refresh,
      });
    } catch (error) {
      if (currentJob.current === id) {
        currentJob.current = "";
        setPhase("error");
        setThinking((value) => finishThinking(value, "error"));
        setError((error as Error).message);
      }
    }
  }
  async function recognize(refresh = false, profileId = ocrProfile) {
    if (!image) return;
    stop();
    if (firstTranslationScan && session && !refresh)
      translateAfterOcr.current = session.id;
    setStartedOcrProfile(profileId);
    setKind("ocr");
    setActiveAction(null);
    setKeptOcrText(false);
    if (text.trim()) replacementOcr.current = { text: "" };
    else {
      // A fresh stream must not inherit the undo stack of a cleared field.
      setOcrEditorVersion((version) => version + 1);
      setText("");
    }
    setEditor({});
    setResult("");
    setError("");
    setProgress(0);
    setConfidence(undefined);
    setPhase("running");
    const id = crypto.randomUUID();
    currentJob.current = id;
    try {
      await window.readfinch.call("recognize", {
        id,
        profileId,
        dataUrl: image.dataUrl,
        refresh,
      });
    } catch (error) {
      if (currentJob.current === id) {
        finishOcr(false);
        currentJob.current = "";
        setPhase("error");
        setError((error as Error).message);
      }
    }
  }
  shortcutAction.current = (id) => {
    // An incoming interaction can update the session ref before React commits
    // its new text. Never run a key press against the preceding render's text.
    if (
      !session ||
      session.id !== sessionId.current ||
      composing.current ||
      document.querySelector("dialog[open]")
    )
      return;
    const action = cfg.actions.find((item) => item.id === id && item.enabled);
    if (action) void run(action);
  };
  const testAction = enabled.find(
    (action) =>
      session?.source === "action-test" && action.id === session.actionId,
  );
  const currentCommand = cfg.actions.find((a) => a.id === activeAction?.id);
  const translationWrite = useRef(Promise.resolve());
  function rememberTranslation(
    preference:
      | { sourceLanguage: string }
      | { targetLanguage: string }
      | { providerId: string },
  ) {
    const intent = ++translationIntent.current;
    const write = translationWrite.current.then(() =>
      window.readfinch.call("setTranslationPreference", preference),
    );
    translationWrite.current = write.then(
      () => {
        // Changing a preference must not send unsubmitted text to a provider.
        if (
          activeAction?.id === "translate" &&
          !draftChanged &&
          intent === translationIntent.current
        )
          void latestRun.current(
            activeAction,
            "providerId" in preference ? preference.providerId : undefined,
            "targetLanguage" in preference
              ? preference.targetLanguage
              : undefined,
          );
      },
      (error) => {
        if (intent === translationIntent.current)
          setNoteError((error as Error).message);
      },
    );
  }
  const working = !!activeAction && kind === "text";
  const autoSource =
    working && sourceLanguage === "auto" && submitted?.text === text
      ? submitted
      : undefined;
  const detectedLanguage = autoSource?.detectedLanguage;
  const detectingLanguage =
    working && running && submitted?.languageDetection === "pending";
  const inactive = working && !currentCommand?.enabled;
  const unavailableProvider = !inactive && !!selectedProviderId && !provider;
  const blocked = inactive || unavailableProvider;
  // Editing the draft leaves the current stream alone until an explicit
  // update. run() cancels the old job before submitting the revised draft.
  const canSubmitDraft =
    !blocked &&
    !overLimit &&
    !!text.trim() &&
    (!running || (working && draftChanged));
  const waitingForContent =
    working &&
    running &&
    (!result.trim() ||
      (activeAction.outputSchema &&
        !Object.values(streamingValues(result)).some(
          (v) => typeof v === "number" || (typeof v === "string" && v.trim()),
        )));
  const choosing = !working;
  const firstProvider = enabled[0]?.providerId ?? cfg.defaults.textProfileId;
  const differentProviders =
    choosing &&
    enabled.some(
      (action) =>
        (action.providerId ?? cfg.defaults.textProfileId) !== firstProvider,
    );
  const chooserProvider =
    inputProvider ?? (differentProviders ? null : firstProvider);
  // A speech-only account is a valid setup for reading aloud. Never offer
  // an empty text provider menu, even before the first command is run.
  const needsTextSetup =
    (unavailableProvider || (choosing && !differentProviders)) &&
    !cfg.providers.some(
      (item) =>
        item.enabled &&
        providerCanServe(item, providerPurpose) &&
        (item.model.trim() ||
          isTranslationOnly(item) ||
          (choosing && item.id === chooserProvider)),
    );
  const ocrInput = !!image && !working;
  const ocrBusy = running && kind === "ocr";
  const ocrPreview = ocrInput && !ocrBusy && startedOcrProfile !== ocrProfile;
  const lostOcrProvider =
    ocrPreview &&
    !!startedOcrProfile &&
    !availableOcr.some((item) => item.id === startedOcrProfile);
  const editorAction = enabled.find(
    (action) =>
      action.id === (activeAction?.id ?? session?.actionId ?? "translate"),
  );
  const mac = snapshot.platform.startsWith("darwin");
  const output = useMemo(
    () =>
      activeAction && result
        ? copyableResult(
            result,
            activeAction.format,
            snapshotOutput(activeAction),
            resultSource,
            phase !== "done",
          )
        : "",
    [activeAction, result, resultSource, phase],
  );
  const revision = useMemo(
    () =>
      phase === "done" && activeAction && session?.selection?.canReplace
        ? replacementText(result, activeAction)
        : "",
    [phase, activeAction, session?.selection?.canReplace, result],
  );
  const resultShortcut =
    working && phase === "done" && !hasEdits && !editing && output.trim()
      ? mac
        ? "Meta+C"
        : "Control+C"
      : undefined;
  // The answer can keep growing after a successful (or still pending) copy.
  const copied =
    confirmation &&
    confirmation.text === (confirmation.target === "source" ? text : output)
      ? confirmation.target
      : null;
  const copiedResult = copied === "result" || copied === "shortcut";
  const readingKey = useEffectEvent((event: KeyboardEvent) => {
    if (session?.id !== sessionId.current) return;
    handlePanelCommand(
      event,
      mac,
      (step) => {
        setReadingSize((size) =>
          step
            ? Math.max(
                12,
                Math.min(22, (size ?? cfg.appearance.fontSize) + step),
              )
            : undefined,
        );
      },
      hasEdits || (working && editing),
      () => {
        if ((working || ocrInput) && !ocrBusy && text.trim() && !expanded)
          flushSync(() => setExpanded(true));
      },
    );
    const shortcut = readingShortcut(event, mac);
    if (
      shortcut === "select" &&
      selectReadingBlock(
        clickedText.current,
        resultArea.current,
        sourceText.current,
      )
    )
      event.preventDefault();
    if (shortcut !== "copy" || !resultShortcut) return;
    event.preventDefault();
    void copy(output, "shortcut");
  });
  const editorShortcut = editorAction
    ? mac
      ? "Meta+Enter"
      : "Control+Enter"
    : undefined;
  const submitKey = mac ? "⌘ Enter" : "Ctrl+Enter";
  const editorHint = editorAction
    ? actionLabel(editorAction) + " · " + submitKey
    : undefined;
  const quickAction = session?.source === "empty" ? editorAction : undefined;
  function ocrReviewLabel() {
    if (overLimit)
      return t(
        "识别内容过长（{0} / {1}）。可先复制原文，再分段处理。",
        text.length.toLocaleString(),
        MAX_INPUT_LENGTH.toLocaleString(),
      );
    if (keptOcrText && !ocrPreview)
      return phase === "done"
        ? t("没有识别到新文字，已保留原文。")
        : t("已保留原文，可继续校对。");
    return t("识别文字 · 可直接校对，再选择下方指令");
  }
  function sourcePlaceholder() {
    if (image) return t("识别后的文字可在这里编辑…");
    if (quickAction)
      return quickAction.id === "translate" && quickAction.name === "翻译"
        ? t("输入文字，Enter 翻译，Shift+Enter 换行…")
        : t("Enter 执行「{0}」，Shift+Enter 换行…", actionLabel(quickAction));
    if (testAction && editorAction?.id === testAction.id && choosing)
      return t(
        "输入文字，按 {0} 测试「{1}」…",
        submitKey,
        actionLabel(testAction),
      );
    return t("粘贴或输入要处理的文字…");
  }
  function submitEditor(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    const quickInput =
      event.currentTarget === sourceEditor.current && quickAction;
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.altKey ||
      (!quickInput && !event.ctrlKey && !event.metaKey) ||
      composing.current ||
      isComposing(event.nativeEvent)
    )
      return;
    event.preventDefault();
    if (
      !event.repeat &&
      canSubmitDraft &&
      editorAction &&
      session?.id === sessionId.current
    )
      void run(editorAction, undefined, undefined, working);
  }
  const missingSelection =
    session?.source === "selection-unavailable" && !image && !text && !editing;
  const emptyInput = choosing && !image && !text && !missingSelection;
  const clipboardError =
    readError?.source === "clipboard" ? readError.message : "";
  const showReadNotice =
    readError?.source === "context" ||
    (readError?.source === "clipboard" && !emptyInput);
  const clipboardHint = emptyInput
    ? clipboardError
    : session?.source === "clipboard" && text === session.text
      ? session.clipboardNotice
      : undefined;
  const imageInput = useOcrImageInput(
    choosing && !image ? session?.id : undefined,
    !!text || !!context,
    !missingSelection && session?.source !== "action-test",
  );
  const captureShortcut = cfg.shortcuts.capture
    .replace(
      /CommandOrControl|CmdOrCtrl/g,
      snapshot.platform.startsWith("darwin") ? "⌘" : "Ctrl",
    )
    .replace(/\+/g, " + ");
  function changeSource(value: string) {
    if (working) {
      setReadError(undefined);
      translationIntent.current++;
      resetCopy();
    } else stop();
    setText(value);
  }
  function editSource(original?: string) {
    flushSync(() => setEditor({ original }));
    const field = sourceEditor.current;
    if (!field || field.readOnly) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }
  function finishEditing(cancel = false) {
    flushSync(() => {
      if (cancel && editor?.original !== undefined && editor.original !== text)
        changeSource(editor.original);
      setEditor(null);
    });
    editButton.current?.focus({ preventScroll: true });
  }
  const escapePanel = useEffectEvent(() => {
    if (editor?.original !== undefined) finishEditing(true);
    else void window.readfinch.call("window", { command: "dismiss" });
  });
  function editControls(size: number) {
    const label = editing ? t("完成编辑") : t("编辑原文");
    return (
      <>
        <button
          ref={editButton}
          className="icon-button"
          aria-label={label}
          title={label}
          disabled={ocrBusy || (editing && !text.trim())}
          onClick={() => (editing ? finishEditing() : editSource(text))}
        >
          {editing ? <Check size={size} /> : <Pencil size={size} />}
        </button>
        {editor?.original !== undefined && (
          <button
            className="icon-button"
            aria-label={t("取消编辑")}
            aria-keyshortcuts="Escape"
            title={t("取消编辑") + " · Esc"}
            onClick={() => finishEditing(true)}
          >
            <X size={size} />
          </button>
        )}
      </>
    );
  }
  function editRecognizedText() {
    stop();
    setPrevious(null);
    setActiveAction(null);
    setResult("");
    setError("");
    setKind("ocr");
    setPhase(text.trim() ? "done" : "idle");
    editSource();
  }
  const setupIssue =
    phase === "setup" && !configured && !inactive && provider
      ? missingKey
        ? t("请为「{0}」填写 API Key。", provider.name)
        : t("请为「{0}」选择文字模型。", provider.name)
      : "";
  const configureText = (
    <button
      className="text-button"
      onClick={() => {
        const target =
          provider ??
          cfg.providers.find(
            (item) => item.enabled && providerCanServe(item, providerPurpose),
          ) ??
          cfg.providers.find(
            (item) => item.id === (selectedProviderId ?? chooserProvider),
          );
        void window.readfinch.call("settingsOpen", {
          tab: "text",
          provider: target && {
            id: target.id,
            field:
              providerCanServe(target, providerPurpose) &&
              missingProviderKey(target, snapshot.credentialIds)
                ? "key"
                : "model",
          },
        });
      }}
    >
      {t("配置文字模型")}
      <ArrowUpRight size={14} />
    </button>
  );
  function regenerate() {
    // A failed refresh can leave an older complete answer in the cache.
    if (ocrInput) void recognize(true);
    else if (activeAction) void run(activeAction, undefined, undefined, true);
  }
  const reversePair = reverseLanguages(
    sourceLanguage,
    detectedLanguage,
    direction?.targetLanguage ?? target,
  );
  const reverseLabel = previous?.reverse ? t("返回原译文") : t("反向翻译");
  function reverseTranslation() {
    if (
      !session ||
      session.id !== sessionId.current ||
      hasEdits ||
      editing ||
      running
    )
      return;
    if (previous?.reverse) return restoreResult();
    const card = completedCard();
    if (
      !reversePair ||
      !card ||
      card.action.id !== "translate" ||
      blocked ||
      !output.trim() ||
      output.length > MAX_INPUT_LENGTH
    )
      return;
    const reverse = { image, fixedTarget: fixedTargetFor.current };
    // Swap the displayed pair locally, keeping the user's automatic defaults.
    // The original context and screenshot belong to the first direction only.
    stopSpeaking();
    flushSync(() => {
      setText(output);
      setContext("");
      setImage(null);
      setSourceLanguage(reversePair.source);
      setTarget(reversePair.target);
      fixedTargetFor.current = output;
      setDirection(undefined);
    });
    void latestRun.current(card.action, undefined, reversePair.target);
    setPrevious({ ...card, reverse });
  }
  function restoreResult() {
    if (!previous || !session || hasEdits || session.id !== sessionId.current)
      return;
    stop();
    if (previous.reverse) {
      stopSpeaking();
      setText(previous.submitted.text);
      setContext(previous.submitted.context);
      setSourceLanguage(previous.submitted.sourceLanguage);
      setTarget(previous.submitted.targetLanguage);
      setImage(previous.reverse.image);
      fixedTargetFor.current = previous.reverse.fixedTarget;
    }
    setActiveAction(previous.action);
    setSubmitted(previous.submitted);
    setProviderId(previous.submitted.providerId);
    modelChoice.current = {
      actionId: previous.action.id,
      ref: {
        providerId: previous.submitted.providerId,
        model: previous.note.model,
      },
    };
    setResult(previous.result);
    setThinking(previous.thinking);
    setThinkingRun(session.id);
    if (previous.suggestionId) {
      resultRun.current = previous.suggestionId;
      void window.readfinch.call("restoreSuggestions", {
        id: previous.suggestionId,
      });
    }
    noteDraft.current = previous.note;
    setDirection(previous.direction);
    request.current = previous.request;
    setPrevious(null);
    setError("");
    setNoteError("");
    setPhase("done");
  }
  const restoreButton = previous &&
    !hasEdits &&
    (phase === "error" || phase === "cancelled" || phase === "setup") && (
      <button
        className="text-button"
        title={actionLabel(previous.action)}
        {...(previous.reverse ? panelButton("reverse", reverseLabel) : {})}
        onClick={restoreResult}
      >
        {previous.reverse ? reverseLabel : t("恢复上次结果")}
      </button>
    );
  const resultNotice = working && phase !== "setup";
  const jobNotice = (
    <>
      {working && !inactive && phase === "setup" && configured && (
        <div className="source-changes">
          <span role="status">{t("「{0}」已配置。", provider.name)}</span>
          <button
            className="text-button"
            disabled={!text.trim()}
            onClick={() => void run(activeAction)}
          >
            {t("运行「{0}」", actionLabel(activeAction))}
          </button>
          {restoreButton}
        </div>
      )}
      {(setupIssue || error) && (
        <div className="panel-error" role="alert">
          <p>{setupIssue || t(error)}</p>
          {working && !blocked && !configured
            ? configureText
            : phase === "error" &&
              !blocked && (
                <button className="text-button" onClick={regenerate}>
                  <RotateCcw size={14} />
                  {t("重试")}
                </button>
              )}
          {restoreButton}
          {kind === "ocr" && (
            <button
              className="text-button"
              onClick={() =>
                void window.readfinch.call("settingsOpen", { tab: "ocr" })
              }
            >
              {t("检查识别设置")}
              <ArrowUpRight size={14} />
            </button>
          )}
        </div>
      )}
      {phase === "cancelled" && (
        <p className="panel-note" role="status">
          {t("已停止")}
          {kind === "ocr"
            ? text
              ? !keptOcrText && t("，已识别的部分可继续校对。")
              : t("，可重新识别或框选其他区域。")
            : output.trim()
              ? t("，已生成的内容仍可复制。")
              : ""}
          {restoreButton}
        </p>
      )}
    </>
  );
  const displayTitle = working
    ? activeAction.id === "translate"
      ? t("翻译")
      : actionLabel(activeAction)
    : image
      ? session?.source === "capture"
        ? translateImage
          ? t("截图翻译")
          : t("屏幕取词")
        : t("图片取词")
      : missingSelection
        ? t("选取文字")
        : session?.restored && !session.restored.card
          ? t("上次识别结果")
          : session?.source === "empty" && session.actionId === "translate"
            ? t("输入翻译")
            : t("选择指令");
  return (
    <div
      className={
        "interaction-shell rf-popover" + (choosing ? " command-launcher" : "")
      }
      style={
        readingSize
          ? ({ "--reading-size": readingSize + "px" } as React.CSSProperties)
          : undefined
      }
      data-image-drop={imageInput.dragging}
      {...panelSelectEvents}
      onPointerDownCapture={(event) => {
        clickedText.current = readingBlock(event.nativeEvent.composedPath()[0]);
      }}
      {...imageInput.dragHandlers}
    >
      <header className="panel-titlebar rf-header">
        <GripHorizontal className="drag-grip" size={16} />
        <div className="rf-title">
          {copied === "shortcut" ? (
            <Check size={18} />
          ) : working ? (
            <ActionIcon icon={activeAction.icon} size={18} />
          ) : image ? (
            <ScanLine size={18} />
          ) : (
            <BrandMark />
          )}
          <h2>
            {copied === "shortcut" ? (
              <span role="status">{t("已复制")}</span>
            ) : (
              displayTitle
            )}
          </h2>
          {working && (
            <CommandSwitch
              key={session?.id}
              config={cfg}
              current={activeAction}
              disabled={!text.trim()}
              running={running}
              onRun={(action) => void run(action)}
            />
          )}
        </div>
        <div className="grow" />
        {working &&
          activeAction.id === "translate" &&
          direction?.autoSwitched && (
            <span
              className="auto-language"
              title={t(
                "原文与目标语言相同，已自动译为{0}。",
                languageCaption(direction.targetLanguage),
              )}
            >
              {t("自动切换")}
            </span>
          )}
        {working && activeAction.id === "translate" && (
          <LanguageSelect
            label={t("目标语言")}
            value={direction?.targetLanguage ?? target}
            onChange={(value) => {
              // An explicit choice must win even when it matches the source.
              fixedTargetFor.current = text;
              setDirection(undefined);
              setTarget(value);
              rememberTranslation({ targetLanguage: value });
            }}
          />
        )}
        <button
          className={"icon-button " + (pinned ? "active" : "")}
          aria-label={pinned ? t("取消置顶") : t("保持浮窗")}
          aria-pressed={pinned}
          {...panelButton("pin", pinned ? t("取消固定") : t("固定"))}
          onClick={() => {
            setPinned(!pinned);
            void window.readfinch.call("window", {
              command: "pin",
              value: !pinned,
            });
          }}
        >
          {pinned ? (
            <ReferenceIcon name="tabler-pinned-filled" />
          ) : (
            <ReferenceIcon name="tabler-pin" />
          )}
        </button>
        <button
          className="icon-button"
          aria-label={t("收起浮窗")}
          {...panelButton(
            "close",
            editor?.original !== undefined ? t("收起浮窗") : t("关闭 · Esc"),
          )}
          onClick={() =>
            void window.readfinch.call("window", { command: "dismiss" })
          }
        >
          <ReferenceIcon name="tabler-x" />
        </button>
      </header>
      <div ref={findBar}>
        {working && result && (
          <ResultFind key={thinkingRun} area={resultArea} mac={mac} />
        )}
      </div>
      <div className="panel-scroll">
        <div className="rf-body" ref={content}>
          {imageInput.notice && (
            <p className="microcopy" role="status">
              {imageInput.notice}
            </p>
          )}
          {missingSelection && (
            <div className="selection-fallback">
              {session.excludedApp ? (
                <>
                  <h3>{t("已在「{0}」停用划词", session.excludedApp.name)}</h3>
                  <p>{t("此应用在排除名单中，本次未处理选中的文字。")}</p>
                  <button
                    className="secondary"
                    onClick={() =>
                      void window.readfinch.call("settingsOpen", {
                        tab: "general",
                      })
                    }
                  >
                    {t("查看排除名单")}
                    <ArrowUpRight size={14} />
                  </button>
                </>
              ) : (
                <>
                  <h3>{t("未读到选中文字")}</h3>
                  <p>{selectionHint(session.javaBridgeUnavailable)}</p>
                  <button
                    className="primary capture-entry"
                    onClick={() => void window.readfinch.call("capture")}
                  >
                    <ScanLine size={17} />
                    <span>{t("框选文字")}</span>
                    {captureShortcut && <kbd>{captureShortcut}</kbd>}
                  </button>
                </>
              )}
              <div className="fallback-alternatives">
                {session.excludedApp && (
                  <button
                    className="text-button"
                    onClick={() => void window.readfinch.call("capture")}
                  >
                    <ScanLine size={14} />
                    {t("框选文字")}
                  </button>
                )}
                <button
                  className="text-button"
                  onClick={() =>
                    void window.readfinch.call("panelOpen", {
                      source: "clipboard",
                    })
                  }
                >
                  <Clipboard size={14} />
                  {t("读取剪贴板")}
                </button>
                <button
                  className="text-button"
                  onClick={() => void imageInput.importImage()}
                >
                  <ImagePlus size={14} />
                  {t("导入图片")}
                </button>
                <button className="text-button" onClick={() => editSource()}>
                  {t("输入文字")}
                </button>
              </div>
            </div>
          )}
          {!missingSelection && (
            <section className="rf-source">
              {choosing && !imageInput.notice && clipboardHint && (
                <p className="microcopy" role="status">
                  {clipboardHint}
                </p>
              )}
              {choosing && !image && (
                <div className="command-source-heading">
                  <span>{t("原文")}</span>
                  {imageInput.ready && !imageInput.notice && (
                    <span className="image-input-hint">
                      {t("可粘贴截图或拖入图片")}
                    </span>
                  )}
                  <div>
                    <button
                      className="icon-button"
                      aria-label={t("复制原文")}
                      title={copied === "source" ? t("已复制") : t("复制原文")}
                      disabled={!text}
                      onClick={() => void copy(text, "source")}
                    >
                      {copied === "source" ? (
                        <Check size={13} />
                      ) : (
                        <Copy size={13} />
                      )}
                    </button>
                    {editControls(13)}
                  </div>
                </div>
              )}
              {image && (
                <div className="ocr-source-info">
                  <div className="ocr-source-heading">
                    <span>
                      <ScanLine size={13} />
                      {session?.source === "clipboard"
                        ? t("剪贴板图片")
                        : session?.source === "image"
                          ? t("来自图片")
                          : t("来自屏幕截图")}
                    </span>
                    <button
                      className="text-button"
                      aria-expanded={showImage}
                      onClick={() => setShowImage(!showImage)}
                    >
                      {showImage ? t("收起原图") : t("核对原图")}
                    </button>
                    {working ? (
                      <button
                        className="text-button"
                        onClick={editRecognizedText}
                      >
                        <Pencil size={13} />
                        {t("校对文字")}
                      </button>
                    ) : (
                      <button
                        className="text-button"
                        onClick={() => void window.readfinch.call("capture")}
                      >
                        <ScanLine size={13} />
                        {t("重新框选")}
                      </button>
                    )}
                  </div>
                  {showImage && (
                    <div className="capture-source">
                      <img src={image.dataUrl} alt={t("文字来源原图")} />
                    </div>
                  )}
                  {ocrInput && (
                    <>
                      <p className="microcopy">
                        {lostOcrProvider && (
                          <span role="status">
                            {t("原识别方式已不可用，请确认新的识别方式。")}
                            <br />
                          </span>
                        )}
                        {selectedOcr?.kind === "offline"
                          ? t("在此设备上识别")
                          : t(
                              ocrPreview
                                ? "点击识别后，将原图发送到「{0}」"
                                : "使用「{0}」识别原图",
                              selectedOcr?.name ?? "所选识别服务",
                            )}
                        {!ocrPreview && text.trim() && confidence !== undefined
                          ? t(" · 置信度 {0}%", Math.round(confidence))
                          : ""}
                      </p>
                      {ocrBusy && (
                        <div className="job-progress" role="status">
                          <LoaderCircle size={16} className="spin" />
                          {t("正在识别文字")}
                          {progress > 0
                            ? ` · ${Math.round(progress * 100)}%`
                            : ""}
                          <button className="text-button" onClick={stop}>
                            {t("取消")}
                          </button>
                        </div>
                      )}
                      {jobNotice}
                      {ocrPreview && (
                        <button
                          className="secondary ocr-start"
                          onClick={() => void recognize()}
                        >
                          <ScanLine size={14} />
                          {firstTranslationScan
                            ? t("识别并翻译")
                            : t("识别文字")}
                        </button>
                      )}
                      {!ocrPreview && phase === "done" && !text.trim() && (
                        <div className="ocr-empty" role="status">
                          {t(
                            "没有识别到文字。试试缩小范围，或放大原画面后重新框选。",
                          )}
                        </div>
                      )}
                      {text.trim() && !ocrBusy && (
                        <p
                          id="ocr-review"
                          className="ocr-review-label"
                          role="status"
                        >
                          {ocrReviewLabel()}
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
              {editing || !text ? (
                <PanelTextArea
                  key={`${session?.id}:${ocrEditorVersion}`}
                  ref={sourceEditor}
                  className="source-editor"
                  aria-describedby={
                    ocrInput && overLimit && !ocrBusy ? "ocr-review" : undefined
                  }
                  onPaste={imageInput.paste}
                  aria-keyshortcuts={
                    quickAction ? "Enter " + editorShortcut : editorShortcut
                  }
                  title={
                    quickAction
                      ? actionLabel(quickAction) + " · Enter"
                      : editorHint
                  }
                  aria-label={t("原文")}
                  placeholder={sourcePlaceholder()}
                  rows={ocrInput ? 5 : 3}
                  readOnly={ocrBusy}
                  value={text}
                  onChange={(event) =>
                    replacementOcr.current
                      ? setText(event.target.value)
                      : changeSource(event.target.value)
                  }
                  onKeyDown={submitEditor}
                />
              ) : (
                <div
                  className={"rf-source-row " + (expanded ? "expanded" : "")}
                >
                  <p
                    key={session?.id}
                    className="rf-source-text"
                    ref={sourceText}
                  >
                    {text}
                  </p>
                  {(!choosing || sourceOverflows || expanded) && (
                    <button
                      className="icon-button"
                      aria-label={expanded ? t("收起原文") : t("展开原文")}
                      aria-expanded={expanded}
                      onClick={() => setExpanded(!expanded)}
                    >
                      {expanded ? (
                        <ReferenceIcon name="tabler-chevron-up" />
                      ) : (
                        <ReferenceIcon name="tabler-chevron-down" />
                      )}
                    </button>
                  )}
                </div>
              )}
              {(!choosing || (expanded && !!image)) && (
                <div className="rf-inline-tools">
                  <button
                    className="icon-button"
                    aria-label={t("复制原文")}
                    title={copied === "source" ? t("已复制") : t("复制原文")}
                    disabled={!text}
                    onClick={() => void copy(text, "source")}
                  >
                    {copied === "source" ? (
                      <Check size={16} />
                    ) : (
                      <ReferenceIcon name="tabler-copy" />
                    )}
                  </button>
                  <Speak
                    settings={cfg.tts}
                    sourceShortcut
                    text={text}
                    language={
                      sourceLanguage === "auto"
                        ? detectedLanguage
                        : sourceLanguage
                    }
                  />
                  {editControls(15)}
                </div>
              )}
              {expanded && !ocrInput && (
                <div className="source-supplement">
                  <label>
                    {t("补充说明（可选）")}
                    <PanelTextArea
                      key={session?.id}
                      aria-label={t("补充说明（可选）")}
                      rows={2}
                      value={context}
                      onChange={(e) => {
                        translationIntent.current++;
                        setReadError(undefined);
                        setContext(e.target.value);
                      }}
                      onKeyDown={submitEditor}
                      aria-keyshortcuts={editorShortcut}
                      title={editorHint}
                      placeholder={t(
                        "例如术语含义或写作对象，下次生成时使用。",
                      )}
                    />
                  </label>
                  <label className="source-language">
                    {t("源语言")}
                    <LanguageSelect
                      label={t("源语言")}
                      auto
                      value={sourceLanguage}
                      detectedLanguage={detectedLanguage}
                      onChange={(value) => {
                        setSourceLanguage(value);
                        fixedTargetFor.current = null;
                        rememberTranslation({ sourceLanguage: value });
                      }}
                    />
                  </label>
                </div>
              )}
              {autoSource?.languageDetection === "fallback" && (
                <p className="microcopy" role="status">
                  {t("模型未能确定源语言，已改用本地检测。")}
                </p>
              )}
              {working && phase !== "setup" && hasEdits && (
                <div className="source-changes">
                  <span role="status">
                    {running && draftChanged
                      ? t("更新时会停止当前请求。")
                      : resultSource !== text
                        ? t("原文已修改，请重新生成结果。")
                        : t("输入已修改，结果尚未更新。")}
                  </span>
                  <button
                    className="text-button"
                    title={editorHint}
                    disabled={!canSubmitDraft}
                    onClick={() =>
                      void run(activeAction, undefined, undefined, true)
                    }
                  >
                    {t("更新结果")}
                  </button>
                </div>
              )}
              {ocrInput && text && !ocrBusy && (
                <div className="ocr-text-tools">
                  <OcrLineJoin
                    key={session?.id}
                    editor={sourceEditor}
                    text={text}
                    onChange={changeSource}
                  />
                  <button
                    className="text-button"
                    onClick={() => void copy(text, "source")}
                  >
                    {copied === "source" ? (
                      <Check size={13} />
                    ) : (
                      <Copy size={13} />
                    )}
                    {copied === "source" ? t("已复制") : t("复制原文")}
                  </button>
                </div>
              )}
            </section>
          )}
          {!working && !missingSelection && (
            <>
              <CommandChooser
                key={session?.id}
                focusOnOpen={
                  session?.source === "selection" && !session.actionId
                }
                actions={enabled}
                config={cfg}
                override={inputProvider}
                showProviders={differentProviders || ocrInput}
                disabled={!canSubmitDraft}
                onRun={(action) => void run(action)}
              />
              {testAction && (
                <button
                  className="test-action secondary"
                  disabled={!canSubmitDraft}
                  onClick={() => void run(testAction)}
                >
                  {t("测试「{0}」", actionLabel(testAction))}
                </button>
              )}
              {emptyInput && (
                <div className="empty-context-tools">
                  <button
                    className="secondary"
                    onClick={() =>
                      void window.readfinch.call("panelOpen", {
                        source: "clipboard",
                      })
                    }
                  >
                    <Clipboard size={15} />
                    {t("读取剪贴板")}
                  </button>
                  <button
                    className="secondary"
                    onClick={() => void window.readfinch.call("capture")}
                  >
                    <ScanLine size={15} />
                    {t("框选文字")}
                  </button>
                  <button
                    className="icon-button"
                    aria-label={t("导入图片")}
                    onClick={() => void imageInput.importImage()}
                  >
                    <ImagePlus size={16} />
                  </button>
                </div>
              )}
            </>
          )}
          {working && (
            <section
              key={"result-" + thinkingRun}
              className="rf-result"
              ref={resultArea}
              aria-label={t("处理结果")}
            >
              {detectingLanguage ? (
                <Thinking value={{ status: "detecting", text: "" }} />
              ) : (
                thinking && <Thinking value={thinking} />
              )}
              {running &&
                !detectingLanguage &&
                !thinking &&
                !result &&
                !(
                  activeAction.format === "writing" && activeAction.outputSchema
                ) && (
                  <LoaderCircle
                    size={16}
                    strokeWidth={1.6}
                    className="spin translation-loading"
                    role="status"
                    aria-label={t("正在翻译")}
                  />
                )}
              {result || (running && activeAction.outputSchema) ? (
                activeAction.id === "translate" ? (
                  <StreamingParagraph
                    className="rf-translation"
                    text={result}
                    marker={running && !thinking}
                  />
                ) : (
                  <Result
                    key={thinkingRun}
                    text={result}
                    format={activeAction.format}
                    view={snapshotOutput(activeAction)}
                    targetLanguage={noteDraft.current?.targetLanguage}
                    status={
                      running
                        ? "streaming"
                        : phase === "done"
                          ? "done"
                          : "error"
                    }
                    autoplay={thinkingRun !== session?.id}
                    source={resultSource}
                    finished={!running}
                  />
                )
              ) : null}
              {result && !waitingForContent && (
                <div className="rf-inline-tools" hidden={hasEdits}>
                  <button
                    className="icon-button"
                    aria-label={t("复制结果")}
                    aria-keyshortcuts={resultShortcut}
                    title={
                      copiedResult
                        ? t("已复制")
                        : t("复制结果") +
                          (resultShortcut ? (mac ? " · ⌘ C" : " · Ctrl+C") : "")
                    }
                    disabled={!output.trim()}
                    onClick={() => void copy(output)}
                  >
                    {copiedResult ? (
                      <Check size={16} />
                    ) : (
                      <ReferenceIcon name="tabler-copy" />
                    )}
                  </button>
                  {!hasEdits && (
                    <Speak
                      settings={cfg.tts}
                      language={
                        activeAction.id === "translate"
                          ? noteDraft.current?.targetLanguage
                          : undefined
                      }
                      text={output}
                    />
                  )}
                  {activeAction.id === "translate" &&
                    phase === "done" &&
                    !hasEdits &&
                    !editing &&
                    (previous?.reverse ||
                      (reversePair &&
                        !blocked &&
                        output.trim() &&
                        output.length <= MAX_INPUT_LENGTH)) && (
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={reverseLabel}
                        {...panelButton("reverse", reverseLabel)}
                        onClick={reverseTranslation}
                      >
                        {previous?.reverse ? (
                          <RotateCcw size={15} />
                        ) : (
                          <ArrowLeftRight size={16} />
                        )}
                      </button>
                    )}
                  {phase === "done" && currentCommand && noteDraft.current && (
                    <SaveNote
                      key={"note-" + thinkingRun}
                      config={cfg}
                      draft={noteDraft.current}
                      result={result}
                    />
                  )}
                  {!image &&
                    session?.source === "selection" &&
                    session.selection?.canReplace &&
                    phase === "done" &&
                    resultSource === text &&
                    !!revision &&
                    revision !== resultSource &&
                    resultSource === session.selection.text && (
                      <button
                        className="text-button"
                        onClick={async () => {
                          try {
                            await window.readfinch.call("replace", {
                              token: session.selection!.token,
                              text: revision,
                            });
                            await window.readfinch.call("window", {
                              command: "dismiss",
                            });
                          } catch (error) {
                            setError((error as Error).message);
                          }
                        }}
                      >
                        {t("替换原文")}
                      </button>
                    )}
                  {phase === "done" && noteDraft.current && session && (
                    <FollowUp
                      key={"follow-up-" + thinkingRun}
                      sessionId={session.id}
                      initialProvider={providerId}
                      credentialIds={snapshot.credentialIds}
                      config={cfg}
                      card={{
                        source: resultSource,
                        result,
                        command: actionLabel(activeAction),
                        targetLanguage: noteDraft.current.targetLanguage,
                      }}
                    />
                  )}
                </div>
              )}
              {noteError && <span role="alert">{noteError}</span>}
            </section>
          )}
          {phase === "done" &&
            activeAction?.id === "translate" &&
            cfg.noteSuggestion.enabled &&
            suggestions && (
              <div hidden={hasEdits}>
                <NoteSuggestionCard key={suggestions.id} data={suggestions} />
              </div>
            )}
          {!ocrInput && !resultNotice && jobNotice}
        </div>
      </div>
      <div className="rf-notices" ref={notices}>
        {unavailableProvider && (
          <p className="panel-note" role="status">
            {needsTextSetup
              ? t("先配置此指令使用的文字模型，即可开始处理。")
              : t("所选提供商已不可用，请在下方重新选择。")}
            {choosing && (
              <button
                className="text-button"
                onClick={() => setInputProvider(null)}
              >
                {t("按指令设置")}
              </button>
            )}
            {phase === "setup" && restoreButton}
          </p>
        )}
        {inactive && (
          <p className="panel-note" role="status">
            {t("此指令已停用或删除。点击左上角的指令名称可切换指令。")}
            {phase === "setup" && restoreButton}
          </p>
        )}
        {resultNotice && !hasEdits && jobNotice}
        {copyError && (
          <ReadingNotice onDismiss={resetCopy}>
            {t("复制失败，请重试")}
          </ReadingNotice>
        )}
        <SpeechNotice />
        <CaptureNotice />
        {readError?.source === "selection" && (
          <ReadingNotice tone="info" onDismiss={() => setReadError(undefined)}>
            {readError.excludedApp ? (
              <>
                {t("已在「{0}」停用划词", readError.excludedApp.name)}{" "}
                <button
                  className="text-button"
                  onClick={() =>
                    void window.readfinch.call("settingsOpen", {
                      tab: "general",
                    })
                  }
                >
                  {t("查看排除名单")}
                </button>
              </>
            ) : (
              <>
                {readError.javaBridgeUnavailable
                  ? selectionHint(true)
                  : t("未读到选中文字")}{" "}
                <button
                  className="text-button"
                  onClick={() => void window.readfinch.call("capture")}
                >
                  {t("框选文字")}
                </button>
              </>
            )}
          </ReadingNotice>
        )}
        {showReadNotice && (
          <ReadingNotice tone="info" onDismiss={() => setReadError(undefined)}>
            {readError.message}{" "}
            {readError.source === "clipboard" && !missingSelection && (
              <button
                className="text-button"
                onClick={() =>
                  void window.readfinch.call("panelOpen", {
                    source: "clipboard",
                  })
                }
              >
                {t("重新读取剪贴板")}
              </button>
            )}
          </ReadingNotice>
        )}
      </div>
      <footer className="rf-footer">
        {missingSelection ? (
          <span className="microcopy">{t("识别后可翻译、查词或润色")}</span>
        ) : ocrInput ? (
          <select
            className="provider-selector"
            aria-label={t("识别方式")}
            title={selectedOcr?.name}
            value={ocrProfile}
            onChange={(event) => {
              const id = event.target.value;
              const next = availableOcr.find((item) => item.id === id);
              if (!next || id === ocrProfile) return;
              setOcrProfile(id);
              // Choosing a destination for a local image is still a preview.
              // Keep quick switching once online recognition has started.
              if (
                next.kind === "offline" ||
                (selectedOcr?.kind === "openai" &&
                  startedOcrProfile === ocrProfile)
              ) {
                void recognize(false, id);
              } else {
                stop();
                setStartedOcrProfile("");
                setPhase("idle");
                setError("");
              }
            }}
          >
            <SelectCaption>{selectedOcr?.name}</SelectCaption>
            {availableOcr.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        ) : needsTextSetup ? (
          configureText
        ) : (
          <ProviderSelect
            config={cfg}
            value={working ? providerId : chooserProvider}
            emptyLabel={
              differentProviders && !unavailableProvider
                ? t("按指令设置")
                : undefined
            }
            disabled={inactive}
            label={t("文字提供商")}
            showModel={false}
            purpose={providerPurpose}
            onChange={(id) => {
              if (!working) {
                setInputProvider(id);
                return;
              }
              const p = cfg.providers.find((p) => p.id === id);
              if (!p) return;
              const ref = { providerId: p.id, model: p.model };
              setProviderId(p.id);
              modelChoice.current = { actionId: activeAction.id, ref };
              if (activeAction.id === "translate")
                rememberTranslation({ providerId: p.id });
              else if (!draftChanged) void run(activeAction, ref);
            }}
          />
        )}
        <span className="grow" />
        {working &&
          !inactive &&
          session &&
          phase === "done" &&
          !hasEdits &&
          request.current && (
            <CompareAction
              key={thinkingRun}
              config={cfg}
              sessionId={session.id}
              original={request.current}
              onPin={() => setPinned(true)}
            />
          )}
        <button
          className="icon-button"
          aria-label={t("打开设置")}
          title={working ? t("配置指令") : t("设置")}
          onClick={() =>
            void window.readfinch.call("settingsOpen", {
              tab: ocrInput
                ? "ocr"
                : missingSelection
                  ? "general"
                  : working
                    ? "actions"
                    : "text",
              actionId: working ? activeAction.id : undefined,
            })
          }
        >
          <ReferenceIcon name="tabler-tool" />
        </button>
        {running ? (
          <button
            className="icon-button"
            aria-label={t("停止")}
            title={t("停止")}
            onClick={stop}
          >
            <Square size={14} />
          </button>
        ) : (
          !missingSelection &&
          !ocrPreview &&
          phase !== "setup" &&
          (ocrInput || working) && (
            <button
              className="icon-button"
              aria-label={ocrInput ? t("重新识别") : t("重新生成")}
              {...panelButton(
                "retry",
                ocrInput ? t("重新识别") : t("重新生成"),
              )}
              disabled={!ocrInput && !canSubmitDraft}
              onClick={regenerate}
            >
              <ReferenceIcon name="tabler-refresh" />
            </button>
          )
        )}
      </footer>
    </div>
  );
}
