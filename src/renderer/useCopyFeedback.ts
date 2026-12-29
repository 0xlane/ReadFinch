import { useCallback, useEffect, useRef, useState } from "react";

type CopyTarget = "source" | "result" | "shortcut";

export function useCopyFeedback(scope?: string) {
  const [feedback, setFeedback] = useState<
    | { target: CopyTarget; text: string }
    | { target: CopyTarget; failed: true }
    | null
  >(null);
  const generation = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const invalidate = useCallback(() => {
    generation.current++;
    clearTimeout(timer.current);
  }, []);
  const resetCopy = useCallback(() => {
    invalidate();
    setFeedback(null);
  }, [invalidate]);
  useEffect(() => {
    setFeedback(null);
    return invalidate;
  }, [scope, invalidate]);

  async function copy(text: string, target: CopyTarget = "result") {
    resetCopy();
    const current = generation.current;
    try {
      await window.readfinch.call("clipboardWrite", { text });
      // A late clipboard completion must not mark another result as copied.
      if (generation.current !== current) return;
      setFeedback({ target, text });
      timer.current = window.setTimeout(() => setFeedback(null), 1500);
    } catch {
      if (generation.current === current) setFeedback({ target, failed: true });
    }
  }

  return {
    copy,
    resetCopy,
    copied: feedback && "text" in feedback ? feedback : null,
    copyError: feedback && "failed" in feedback ? feedback.target : null,
  };
}
