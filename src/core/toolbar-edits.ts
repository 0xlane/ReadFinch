import { editToolbar, type ToolbarEdit } from "../shared/toolbar";
import type { ConfigStore } from "./store";

// Each arrow press is relative to the preceding edit, even if the renderer
// hasn't seen its snapshot yet. Fold all input received during a write into
// the next save so key repeat cannot build up a backlog of disk writes.
export function createToolbarEditor(
  store: Pick<ConfigStore, "config" | "revision" | "save">,
  changed: () => Promise<unknown>,
) {
  let previous = Promise.resolve();
  let queued: Promise<void> | undefined;
  const edits: ToolbarEdit[] = [];
  return (edit: ToolbarEdit) => {
    edits.push(edit);
    if (!queued) {
      queued = previous.then(async () => {
        queued = undefined;
        const config = store.config;
        const next = edits.splice(0).reduce(editToolbar, config);
        if (next === config) return;
        await store.save(next, store.revision);
        await changed();
      });
      previous = queued.catch(() => {});
    }
    return queued;
  };
}
