# Language preferences

In **General → Translation languages**, choose the source and target for your selections.

- **Source language** starts on **Auto-detect**. Choose a language when the same word can mean different things in different languages, or when you already know what you are reading. A fixed source bypasses language detection for translation. Detection of a selection never changes your preferences.
- **Target language** is the main language for translations, dictionary definitions, grammar notes and writing feedback. Suggested vocabulary notes use the language of the current translation. Writing revisions keep the original language. On first use, ReadFinch saves the first supported language in your operating system’s preference list, or English if none match. It stays selected until you change it, including from the translation window.
- **Secondary language** applies only to Translate. If the detected or selected source language matches your target, ReadFinch translates into the secondary language. For example, with Simplified Chinese as the target and English as the secondary language, Chinese is translated to English and other languages to Simplified Chinese. Regional variants of the same language count as a match. If detection is inconclusive, the primary target is used.
- **Auto-switched** marks the actual output language on the result. Switching automatically leaves your settings intact. A manual target selection takes priority for that text. Choosing the secondary language as your primary swaps the pair. Select **Do not switch** to use a single target. The default secondary language is English, or Simplified Chinese if your primary language is English.
- **Interface language**, under **Appearance**, defaults to **Follow system**. On Windows it follows the current user's Windows display language. If the interface is unavailable in that language, ReadFinch uses the first supported language in the preference list, then English. Menus, built-in prompt wording and field labels support English and Simplified Chinese.

The eight preset translation languages are English, Simplified Chinese, Traditional Chinese, Japanese, Korean, French, German and Spanish. **Auto-detect** is available only for the source. Its detection method is configured under **API providers → Language detection**.

![Translation settings with automatic source detection, Simplified Chinese as the target and English as the secondary language.](screenshots/current/translation-languages.png)

## Custom commands and saved results

Use `{{sourceLanguage}}` for the input language and `{{targetLanguage}}` for the language of the answer. The older `{{explanationLanguage}}` token still works as an alias for the target language. ReadFinch preserves edited prompts, layouts, samples and saved notes. A result already streaming keeps its original schema and language.

Changing languages or the translation provider in one window updates the defaults for new selections. Existing translations and pinned results keep their own language and provider choices when you regenerate them. You can change these choices in the result window.

Changing the source language, target language or provider refreshes the current translation. If you have edited the original text or additional instructions, ReadFinch waits for you to choose **Update result** or press **Ctrl+Enter** (**Command+Enter** on macOS) before sending those edits.

An upgrade from a version with **Follow app language** saves its last effective target as a concrete language. Explicit source and target choices are kept. Exports and WebDAV carry those selections to another device without detecting them again.
