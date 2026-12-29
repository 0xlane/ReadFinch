import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Config } from "../shared/config";

type SampleResult = {
  phase: "idle" | "running" | "done" | "cancelled" | "error";
  text: string;
  progress?: number;
  message?: string;
};

const empty: SampleResult = { phase: "idle", text: "" };

export function useOcrTest(config: Config, prepare: () => Promise<void>) {
  const [result, setResult] = useState<SampleResult>(empty);
  const current = useRef("");
  const profileId = config.defaults.ocrProfileId;
  const identity = JSON.stringify([
    profileId,
    config.providers.find((item) => item.id === profileId),
  ]);

  function cancel() {
    const id = current.current;
    current.current = "";
    if (id) void window.readfinch.call("cancel", { id });
  }

  useLayoutEffect(() => {
    setResult(empty);
    return cancel;
  }, [identity]);

  useEffect(
    () =>
      window.readfinch.on("job", (event) => {
        if (!current.current || current.current !== event.id) return;
        const phase =
          event.status === "progress" || event.status === "streaming"
            ? "running"
            : event.status;
        if (phase !== "running") current.current = "";
        setResult((previous) => ({
          phase,
          text: event.text ?? previous.text,
          progress: event.progress ?? previous.progress,
          message: event.message,
        }));
      }),
    [],
  );

  async function start() {
    if (current.current) return;
    const id = crypto.randomUUID();
    current.current = id;
    setResult({ phase: "running", text: "" });
    try {
      await prepare();
      // The user can stop or change providers while settings are saving.
      if (current.current !== id) return;
      await window.readfinch.call("testVision", { id, profileId });
    } catch (error) {
      if (current.current !== id) return;
      current.current = "";
      setResult({
        phase: "error",
        text: "",
        message: (error as Error).message,
      });
    }
  }

  function stop() {
    if (!current.current) return;
    cancel();
    setResult((previous) => ({ ...previous, phase: "cancelled" }));
  }

  return { result, start, stop };
}
