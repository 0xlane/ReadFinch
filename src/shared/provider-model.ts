import type { TextProfile } from "./config";
import { defaultProviderModel } from "./model-catalog";
import { withCatalogMatch, bundledDirectory } from "./model-capabilities";

// A model choice must never overwrite concurrent edits to the account or URL.
export function modelFields(p: TextProfile) {
  const {
    model,
    modelKind,
    catalogMatch,
    customModel,
    builtinModel,
    speechProtocol,
  } = p;
  return {
    model,
    modelKind,
    catalogMatch,
    customModel,
    builtinModel,
    speechProtocol,
  };
}

// The active model remains a single ID. Remember the list choice while editing a custom ID.
export function chooseProviderModel(
  provider: TextProfile,
  model: string,
  custom: boolean,
  directory = bundledDirectory,
): TextProfile {
  const selected = {
    ...provider,
    model,
    customModel: custom,
    builtinModel: custom
      ? provider.builtinModel ||
        (!provider.customModel && provider.model
          ? provider.model
          : defaultProviderModel(provider.preset).model)
      : model,
  };
  // Toggling how the same ID is entered must not accept a pending directory change.
  if (model === provider.model) return selected;
  return withCatalogMatch(
    {
      ...selected,
      modelKind: undefined,
      catalogMatch: undefined,
      speechProtocol: undefined,
    },
    directory,
  );
}
export function toggleCustomModel(
  provider: TextProfile,
  custom: boolean,
  directory = bundledDirectory,
): TextProfile {
  if (custom)
    return chooseProviderModel(provider, provider.model, true, directory);
  const model =
    provider.builtinModel ||
    (!provider.customModel && provider.model) ||
    defaultProviderModel(provider.preset).model;
  return chooseProviderModel(provider, model, false, directory);
}
