import { useEffect, useState } from "react";
import type { TextProfile } from "../shared/config";

type PendingJson = { value: string; message: string };
type Field = "options" | "headers";
type Entry = {
  field: Field;
  id: string;
  endpoint: string;
  optionsBase?: string;
  draft: PendingJson;
};
export type JsonEdit = {
  draft?: PendingJson;
  change: (draft?: PendingJson) => void;
};

function matches(entry: Entry, provider: TextProfile) {
  return (
    entry.id === provider.id &&
    entry.endpoint === provider.endpoint &&
    (entry.field === "headers" ||
      entry.optionsBase === JSON.stringify(provider.providerOptions))
  );
}

// Keep unfinished JSON in this Settings window only. Discard drafts when
// their account disappears, moves to another endpoint or gets new options.
export function useProviderEdits(providers: TextProfile[]) {
  const [edits, setEdits] = useState<Entry[]>([]);
  useEffect(() => {
    setEdits((current) => {
      const next = current.filter((e) => providers.some((p) => matches(e, p)));
      return next.length === current.length ? current : next;
    });
  }, [providers]);

  return (provider: TextProfile) => {
    function binding(field: Field): JsonEdit {
      const selected = (entry: Entry) =>
        entry.field === field && matches(entry, provider);
      return {
        draft: edits.find(selected)?.draft,
        change(draft) {
          setEdits((current) => {
            const rest = current.filter((e) => !selected(e));
            if (!draft) return rest.length === current.length ? current : rest;
            return [
              ...rest,
              {
                id: provider.id,
                endpoint: provider.endpoint,
                field,
                draft,
                optionsBase:
                  field === "options"
                    ? JSON.stringify(provider.providerOptions)
                    : undefined,
              },
            ];
          });
        },
      };
    }
    return { options: binding("options"), headers: binding("headers") };
  };
}
