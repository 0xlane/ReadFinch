import { useEffect, useState } from "react";
import type { TextProfile } from "../shared/config";
import { catalogKey } from "../shared/models";

type Edit<T> = {
  draft?: T;
  change: (draft?: T, original?: TextProfile) => void;
};
type PendingJson = { value: string; message: string };
export type JsonEdit = Edit<PendingJson>;
export type ModelEdit = Edit<string>;

const headerScope = (p: TextProfile) => JSON.stringify([p.id, p.endpoint]);
const optionsScope = (p: TextProfile) =>
  JSON.stringify([p.id, p.endpoint, p.providerOptions]);
const modelScope = (p: TextProfile) =>
  JSON.stringify([catalogKey(p), p.model, p.customModel]);

// Drafts live only in the Settings window. An endpoint change, removal or
// external change to the underlying field invalidates only the affected edit.
function useEdits<T>(
  providers: TextProfile[],
  scope: (p: TextProfile) => string,
) {
  const [edits, setEdits] = useState(() => new Map<string, T>());
  useEffect(() => {
    setEdits((current) => {
      if (!current.size) return current;
      const keys = new Set(providers.map(scope));
      const next = new Map([...current].filter(([key]) => keys.has(key)));
      return next.size === current.size ? current : next;
    });
  }, [providers, scope]);

  return (provider: TextProfile): Edit<T> => ({
    draft: edits.size ? edits.get(scope(provider)) : undefined,
    change(value, original = provider) {
      const key = scope(original);
      setEdits((current) => {
        if (current.get(key) === value) return current;
        const next = new Map(current);
        if (value === undefined) next.delete(key);
        else next.set(key, value);
        return next;
      });
    },
  });
}

export function useProviderEdits(providers: TextProfile[]) {
  const options = useEdits<PendingJson>(providers, optionsScope);
  const headers = useEdits<PendingJson>(providers, headerScope);
  const model = useEdits<string>(providers, modelScope);
  return (p: TextProfile) => ({
    options: options(p),
    headers: headers(p),
    model: model(p),
  });
}
