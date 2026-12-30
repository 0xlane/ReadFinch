# Third-party notices

ReadFinch is distributed under GPL-3.0-only. See LICENSE. Its desktop application code is developed independently except for the explicitly attributed adaptations below.

## Read Frog reference

Read Frog, copyright its respective contributors, GPL-3.0. Inspected version 1.54.1, commit `15c0cc56cfeb476c527cd57abfbfe8f03f2d6110`.

Source: https://github.com/mengxi-ream/read-frog

The provider defaults and ordered text-model IDs in `src/shared/provider-catalog.json` reflect `@read-frog/providers@0.6.2` as pinned by [Read Frog v1.70.0](https://github.com/mengxi-ream/read-frog/tree/b2e3a310cc06896fe92a059b0054a49c84cee28b). `scripts/sync-provider-catalog.mjs` verifies the archive against that lockfile and reads only the data literals. No library code is bundled. Desktop speech models, provider ID aliases and capability metadata are maintained separately.

The morphing thinking-icon paths in `src/renderer/Thinking.tsx` are adapted from `src/components/icons/thinking-icon.tsx` in Read Frog commit `96083134b111e56762f578b143bcd48e85058ba3`, copyright the Read Frog contributors, GPL-3.0. ReadFinch implements the animation with the Web Animations API and follows the reference thinking panel's labels, collapsed default, and scroll behavior.

Read Frog's interface screenshots, GPL selection components and custom-action prompts were studied to reproduce its selection toolbar and action-card behavior. ReadFinch implements these desktop components independently and uses the same publicly available icon sets listed below. No Read Frog brand logo, extension packaging or content scripts are included. The separately licensed proprietary `@read-frog/layout-engine` is not used or bundled. The local `.reference/` research directory is excluded from packaging and version control. The GPL license text is retained in LICENSE.

The More-menu hover timing in `src/renderer/SelectionToolbar.tsx` follows [Read Frog’s toolbar menu](https://github.com/mengxi-ream/read-frog/blob/96083134b111e56762f578b143bcd48e85058ba3/src/entrypoints/content-runtime/selection/selection-toolbar/more-menu.tsx) (GPL-3.0, same pinned commit): 100 ms to open and 200 ms to close. ReadFinch keeps an active pointer drag open and resumes pointer-leave dismissal after release.

## Reference UI icons

Local SVG paths are sourced without modification from the following public Iconify packages. They are included under `dist/renderer/reference-icons/`, together with `NOTICE.txt` and the Apache-2.0 license text. Labels, layout and surrounding components are ReadFinch implementations.

- Streamline Color 1.2.2, Streamline / Webalys, **CC BY 4.0**: `dictionary-language-book-flat` and `ai-edit-spark-flat`. Source: https://github.com/webalys-hq/streamline-vectors . License: https://creativecommons.org/licenses/by/4.0/ . No endorsement is implied.
- Remix Icon (`@iconify-json/ri` 1.2.10), Remix Design, **Apache-2.0**: `translate`. Source: https://github.com/Remix-Design/RemixIcon . The specific source package's license is recorded in the bundled notice.
- ReadFinch also bundles all 6,305 Tabler, 3,229 Remix Icon and 2,000 Streamline color glyphs from these same packages for the offline command icon picker. Their original SVG geometry is arranged into local sheets under `dist/renderer/command-icons`. The licenses and credits below apply to these sheets.
- Tabler Icons 1.2.43, copyright Paweł Kuna, **MIT**: pin, pinned-filled, close, copy, volume, chevrons, grip, context, tool and refresh. Source: https://github.com/tabler/tabler-icons . The full MIT notice is bundled.

## Provider marks

The bundled provider marks come from [LobeHub Icons](https://github.com/lobehub/lobe-icons), package `@lobehub/icons-static-webp` 2.6.0 (light and dark variants), and the retained SVG package 1.102.0. Copyright 2023 LobeHub. The MIT license is included in `dist/renderer/provider-icons/LICENSE.txt`. Jalapeno Cloud and Tensdaq marks are sourced from the pinned Read Frog GPL-3.0 tree identified above; their provenance is recorded in `provider-icons/NOTICE.txt`. These marks identify supported services and do not imply endorsement.

## Runtime dependencies and assets

Windows packages include the OpenJDK Java Access Bridge client and its Microsoft Visual C++ runtime dependency (`vcruntime140.dll`) from the build JDK. The Windows release workflow uses Eclipse Temurin 21. The JDK version and its license notices are included in `resources/native/bin/openjdk/`. The OpenJDK client is distributed under GPL-2.0 with the Classpath Exception. [OpenJDK 21 update sources](https://github.com/openjdk/jdk21u) · [Temurin source archives by release](https://github.com/adoptium/temurin21-binaries/releases).

The model capability snapshot contains model identifiers, names, modalities and context limits from [Models.dev](https://models.dev/) (Copyright © 2025 models.dev, [MIT license](src/renderer/public/licenses/models-dev.txt)) and the [OpenRouter public model directory](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties). The snapshot contains no model weights.

- franc 6.2.0 and its language-model dependencies retain their MIT notices.
- Electron: MIT (Chromium and bundled components retain their own notices in the Electron distribution).
- React and React DOM: MIT.
- Vercel AI SDK provider adapters for Anthropic, Google, Azure, Amazon Bedrock, Cohere and Open Responses: Apache-2.0. `ai-sdk-ollama`: MIT. Their exact versions and transitive dependency licenses are retained in the package lock and installed packages.
- Lucide: ISC.
- Zod: MIT.
- LiquidJS (MIT) evaluates local HTML + Liquid layouts. DOMPurify (Apache-2.0 or MPL-2.0) sanitizes the resulting markup.
- CodeMirror and its Liquid language support (MIT) power the layout source editor.
- Tesseract.js and Tesseract.js-core: Apache-2.0. Upstream engine components retain their included license files.
- `eng.traineddata` and `chi_sim.traineddata`: tesseract-ocr/tessdata_fast 4.1.0, Apache-2.0. https://github.com/tesseract-ocr/tessdata_fast
- react-markdown, remark-gfm and diff: MIT. Transitive dependency licenses are shipped with their packages.
- electron-updater: MIT. It provides the Windows NSIS and Linux AppImage update installation engine; its license and runtime dependencies are included in the distribution.

Exact installed runtime dependency versions are recorded in package-lock.json; static reference icon package versions are recorded above and in their bundled notice. Other UI icons are Lucide and the original ReadFinch mark. No remotely hosted fonts or stock illustrations are loaded.

## macOS selection references

The focused-element/direct-child/ancestor lookup and numeric AXSelectedText support in `native/macos/SelectionReading.swift`, and the Chromium accessibility activation in `SelectionBridge.swift`, are adapted from [selection-hook](https://github.com/0xfullex/selection-hook/tree/d8ac605db1b0a87f816f6fdfd880e054033737e5), `src/mac/core/engine.mm`, under MIT. ReadFinch retains its own bounded Swift reader, secure-field checks, mouse-only automatic trigger and text-marker support; selection-hook's clipboard simulation and keyboard hooks are not included.

MIT License

Copyright (c) 2025 0xfullex

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

The toolbar lifetime policy in `native/macos/SelectionReading.swift` and `SelectionBridge.swift` is adapted from [Easydict](https://github.com/tisfeng/Easydict/tree/a4d2681132b8687702f561f389dfd8cdfc119020), copyright (c) 2023 Tisfeng, GPL-3.0: `Easydict/Swift/Utility/EventMonitor/UI/PopButtonVisibilityController.swift` and `Core/EventMonitor.swift`. ReadFinch keeps the mouse-release-to-toolbar path inside the protected region, protects clicks and scrolling inside its toolbar, and uses keyboard events only to dismiss, never to trigger automatic selection. The GPL-3.0 license is retained in LICENSE.

The macOS panel bridge in `native/macos/PanelWindow.mm` and `src/main/macos-panel.ts` follows the native-handle / show-inactive / key-window approach of [goabstract/electron-panel-window](https://github.com/goabstract/electron-panel-window/tree/92514f274527f9944c1fca430d165722693afa04), Copyright (c) 2018 Elastic Projects, Inc, MIT. Its full notice is retained in `native/macos/PANEL-NOTICE.txt` and shipped with the native resources. ReadFinch preserves Electron's original window superclass and callbacks, disables main-window promotion as discussed in [Electron #52914](https://github.com/electron/electron/pull/52914), and guards the activation-tag compatibility call described in [Electron #53889](https://github.com/electron/electron/issues/53889).
