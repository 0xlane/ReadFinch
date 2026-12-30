// Keep the user's old clipboard until we have a complete, non-empty result.
// An overlapping capture cancels the old worker and invalidates its result.
export class SilentOcr {
  private controller?: AbortController;
  cancel() {
    this.controller?.abort();
    this.controller = undefined;
  }

  async copy(
    recognize: (signal: AbortSignal) => Promise<string>,
    clipboard: {
      readText(): Promise<string>;
      writeText(text: string): Promise<void>;
      has(type: string): Promise<boolean>;
    },
  ) {
    this.cancel();
    const controller = new AbortController();
    const { signal } = controller;
    this.controller = controller;
    const snapshot = async () => {
      const text = await clipboard.readText();
      return text || ((await clipboard.has("image/png")) ? null : "");
    };
    try {
      const before = await snapshot();
      if (signal.aborted) return "cancelled";
      const result = (await recognize(signal))
        .replace(/\r\n?/g, "\n")
        .replace(/\n+$/, "");
      if (signal.aborted) return "cancelled";
      if (!result.trim()) return "empty";
      const current = await snapshot();
      if (signal.aborted) return "cancelled";
      if (before !== current) return "changed";
      await clipboard.writeText(result);
      return "copied";
    } catch (error) {
      if (signal.aborted) return "cancelled";
      throw error;
    } finally {
      if (this.controller === controller) this.controller = undefined;
    }
  }
}
