# API 提供商与功能分配

伴读雀提供 **35 种连接选项**，包括 21 种 LLM 提供商、10 种兼容 API 提供商和 4 种纯翻译服务。安装后只创建一个 OpenAI 示例，按需添加账户。每个 AI 提供商条目使用一个模型，同一账户需要多个模型时可点击「复制」。

## 提供商范围

- **LLM**：OpenAI、Xiaomi MiMo、DeepSeek、Gemini、Anthropic、Grok、Azure、Amazon Bedrock、Groq、DeepInfra、Mistral AI、Together.ai、Cohere、Fireworks AI、Cerebras、Replicate、Perplexity、Ollama、阿里云百炼、Moonshot AI、Hugging Face。
- **兼容 API**：自定义 Chat Complete、自定义 Responses、Jalapeno Cloud、IF API、Atlas Cloud、OpenRouter、MiniMax、硅基流动、Tensdaq、Volcengine。
- **纯翻译**：DeepL、DeepLX、Google 翻译、Microsoft 翻译。它们无需模型 ID，只能分配给翻译；不显示温度、推理强度和流式输出选项。

目录覆盖 Read Frog 的 32 种可配置 API 类型，并提供其 Google 与微软翻译选项。Read Frog 的「内置 AI」「高级内置 AI」依赖其账号和托管服务，伴读雀不接入这些服务。

## 连接设置

| 类型 | 配置方式 |
| --- | --- |
| OpenAI 及兼容平台 | Base URL、API Key、模型 ID，使用 Chat Completions |
| Anthropic | 原生 Messages API，使用 `x-api-key` |
| Gemini | 原生 GenerateContent API；显式配置以 `/openai` 结尾的兼容地址时使用 Chat Completions |
| Azure | 资源名称、部署 ID、Responses 或 Chat 模式、API 版本；可覆盖 Base URL |
| Amazon Bedrock | Bedrock API Key、AWS 区域、模型或推理配置 ID；使用 Converse API |
| Cohere | 原生 v2 Chat API |
| 自定义 Responses | 完整 Responses URL、API Key、模型 ID |
| Replicate | API Token、`owner/name` 或 `owner/name:version`；文字 Predictions，支持轮询、流式与取消 |
| Ollama | 连接已有服务，默认 `http://127.0.0.1:11434/api`；不下载或管理本地模型 |
| DeepL | API Key；官方地址遇到 `:fx` 密钥时自动选择 Free API |
| DeepLX | 完整翻译 URL；可使用 `{{apiKey}}` 占位符引用单独保存的密钥 |
| Google、微软翻译 | 无需 API Key；可用性和限制取决于服务与网络 |

所有连接统一使用本机凭据、请求超时、自定义请求头和每个提供商的代理配置。可选择跟随系统、禁用或自定义代理，模型发现、测试连接、文字与图片请求均遵循该设置。[代理说明](PROXY.md)

展开「高级选项」可调整文字生成温度、提供商选项和自定义请求头。温度留空会使用服务端默认值。「提供商选项」接收一个 JSON 对象，参数取决于当前协议，例如 Gemini 的 `{"thinkingConfig":{"includeThoughts":true}}`。有效修改会自动保存并随提供商复制和导出。请求头单独加密保存在本机。划词结果浮窗按账户名称选择提供商，模型 ID 可在设置中查看。

支持流式的 LLM 会逐步展示结果；半截响应、取消和错误不会写入成功缓存。结构化指令会按对应协议发送输出 Schema，服务明确拒绝结构化参数时仅在尚未输出内容前重试一次；最终字段仍由本机校验。

## 默认模型与候选

默认值、候选 ID 和顺序取自 [Read Frog v1.70.0](https://github.com/mengxi-ream/read-frog/tree/b2e3a310cc06896fe92a059b0054a49c84cee28b) 锁定的 `@read-frog/providers@0.6.2`，共 **364 个文字模型候选**。实际可用性由服务商和账户权限决定。

| 提供商 | 新增时的模型 | 文字候选数 |
| --- | --- | --- |
| openrouter | `google/gemma-4-31b-it:free` | 8 |
| jalapenocloud | `GLM-5.3` | 19 |
| IF API | `claude-haiku-5-5` | 5 |
| atlascloud | `deepseek-ai/deepseek-v4-flash` | 19 |
| 自定义 Chat Complete | 用户填写 | 0 |
| 自定义 Responses | 用户填写 | 0 |
| openai | `gpt-6-luna` | 23 |
| azure | `gpt-5.6-luna` | 28 |
| deepseek | `deepseek-flash` | 2 |
| Gemini | `gemini-3.5-flash-lite` | 15 |
| anthropic | `claude-haiku-5-5` | 14 |
| xai | `grok-4.3` | 8 |
| bedrock | `us.amazon.nova-micro-v1:0` | 61 |
| groq | `openai/gpt-oss-20b` | 3 |
| deepinfra | `Qwen/Qwen3.5-9B` | 32 |
| mistral | `mistral-small-latest` | 13 |
| togetherai | `Qwen/Qwen3.5-9B` | 8 |
| cohere | `command-a-translate-08-2025` | 11 |
| fireworks | `accounts/fireworks/models/gpt-oss-120b` | 23 |
| cerebras | `gpt-oss-120b` | 1 |
| replicate | `meta/meta-llama-3.1-70b-instruct` | 2 |
| perplexity | `perplexity/sonar` | 6 |
| ollama | `gemma3:4b` | 4 |
| 硅基流动 | `Qwen/Qwen3-Next-80B-A3B-Instruct` | 1 |
| tensdaq | `Qwen3-30B-A3B-Instruct-2507` | 2 |
| volcengine | `doubao-seed-1-6-flash-250828` | 3 |
| minimax | `MiniMax-M2.7` | 10 |
| 阿里云百炼 | `qwen3.8-flash` | 18 |
| moonshotai | `kimi-k3` | 4 |
| huggingface | `Qwen/Qwen3.5-9B` | 21 |

模型列表直接在输入框下展开，支持搜索、键盘选择和自定义 ID。硅基流动、Tensdaq、Volcengine 按上游开启自定义模式并预填默认值；两个自定义协议入口保留空 ID。已有非空模型不会被目录更新覆盖。

模型发现支持对应服务的列表格式与分页。成功获取的列表保存在本机，按提供商、协议、地址、原生设置和代理区分。重启后，设置会打开上次查看的提供商，模型列表也可离线查看。手动刷新成功后会替换列表，包括接口返回空列表的情况。刷新失败时保留上次结果。已选模型独立保存。Azure、Bedrock、Perplexity 使用内置列表或手动输入。

获取成功后，候选只包含该提供商返回的模型，不再混入内置列表；返回空列表时也不会回填预设。选择列表项保持普通选择模式，只有手动输入或勾选才进入自定义模式。切回普通模式会恢复上次的列表选择。

模型下方显示能力、目录中的名称和已知上下文长度。伴读雀先查找完整 ID，再识别厂商别名、网关前缀、Fireworks 和 Vertex 资源路径，以及常见的版本拼写与路由后缀。例如 `openrouter/Qwen/Qwen2.5-VL-72B-Instruct:free` 可以匹配 Qwen 的目录记录。匹配仅用于展示和能力判断，发给提供商的模型 ID 保持原样。找不到记录或存在同名冲突时，默认按文本模型处理。元数据来自 [Models.dev](https://models.dev/) 和 [OpenRouter](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties)。

![从供应商列表选中 DeepSeek 模型后，输入框下方显示文本与图片能力及 1M 上下文。](screenshots/current/model-metadata.png)

目录随应用附带，打开「API 提供商」时后台更新，每个来源每天最多成功刷新一次。请求只下载公共目录，不发送模型 ID、私有地址、API Key 或选区；无法连接时继续使用本机缓存。获取供应商模型列表只改变可选 ID，公共目录不会往列表里添加其他模型。私有部署可在「高级选项 → 模型能力」指定图片理解或语音合成。文本模型不出现在 OCR 或在线朗读的提供商选择中。

如果目录更新会使已分配的某个功能无法继续使用，伴读雀会保留原来的模型能力，在模型下方提示差异。点击「查看更改」可预览新的分配，确认后才会切换。只打开设置、查看列表或切换同一模型 ID 的输入方式，都不会改变现有分配。

## 语音接口

| 接口 | 请求与响应 | 音色 |
| --- | --- | --- |
| OpenAI Audio Speech | `/audio/speech`，发送 `input`、`voice`、`speed`，接收音频文件 | 按模型提供内置音色，也可添加自定义 ID |
| Xiaomi MiMo | `/chat/completions`，原文放入 `assistant` 消息，通过 `audio` 指定音色与 WAV 格式，解码返回的 Base64 音频 | MiMo-V2.5-TTS 的中文、英文预置音色；MiMo-V2-TTS 的旧版音色 |
| Azure OpenAI | 通过 Azure 部署对应的语音接口 | 部署支持的音色 |

已知模型自动匹配语音接口；使用重命名模型或兼容网关时，可手动指定模型能力和接口协议。语音模型的连接测试会实际合成短音频。语音也使用提供商独立的代理、请求头和凭据，支持取消与音频大小限制。

「朗读风格」用于支持指令的语音模型。MiMo 的语速通过模型的风格指令控制；OpenAI 使用数值语速。音高与音量在播放时调整。MiMo Voice Design 需要填写音色描述；需要参考录音的 Voice Clone 尚未接入。语音播放按段获取音频，当前不逐帧播放音频流。

协议依据：[OpenAI Text to Speech](https://developers.openai.com/api/docs/guides/text-to-speech)、[MiMo 语音合成](https://mimo.mi.com/docs/en-US/quick-start/usage-guide/audio/speech-synthesis-v2.5)。MiMo 的预置文本模型参考[官方模型目录](https://mimo.mi.com/docs/en-US/quick-start/summary/model)，默认 `mimo-v2.6-flash`。

密钥始终在连接区域填写；自定义兼容接口无需身份验证时可留空，不需要额外开关。文本生成默认流式输出；兼容聊天接口明确拒绝流式参数时，自动退回非流式请求，不对认证或网络错误重试。

OpenAI 额外提供 `gpt-4o-mini-tts`、`tts-1`、`tts-1-hd` 语音分组。图片标签表示模型可以读取图片；有选错部署或接口不兼容的疑问时，可在 OCR 设置中发送样例图片测试。Replicate 当前仅接入文字预测。

复现当前目录时，在 `.reference/read-frog` 准备上述提交，运行 `npm pack @read-frog/providers@0.6.2 --ignore-scripts --pack-destination .reference`，再执行 `npm run models:sync`。脚本用上游锁文件校验归档的 SHA-512，只解析模型 ID 和默认值，不执行包内代码。也可以用 `npm run models:sync -- .reference/read-frog <commit>` 指定其他版本并准备对应的包。

## 连接测试

API Key 留空也可以测试连接或获取模型列表，由服务端决定是否需要身份验证。测试成功时按钮短暂显示「成功」，超过 3 秒会提示响应缓慢。失败原因在设置窗口右下角的通知中显示，例如 HTTP 401 会提示检查 API Key 或认证请求头。通知可直接关闭，5 秒后也会自动消失。鼠标悬停或键盘聚焦时可继续阅读。再次点击「测试连接」会发送新的测试请求。

提供商选项或自定义请求头的 JSON 未写完时，折叠「高级选项」会保留当前编辑器中的草稿并隐藏请求头。测试连接仍使用上次有效的值。可以继续编辑，或在对应字段下点击「恢复上次有效值」放弃这份草稿。草稿仅保留在当前提供商的编辑界面，切换提供商或离开设置页前请先完成编辑。

## 等待与思考过程

翻译和自定义 AI 指令使用 LLM 时，结果上方显示「思考中」，配合动态图标和文字高光。提供商返回可读的思考内容或思考摘要后，可展开查看。卡片默认折叠，展开区域内部滚动。手动向上阅读时暂停自动滚动，滚回末尾或重新展开后继续跟随新内容。开始输出答案时切换为「思考完成」。后续若再次收到思考片段，会恢复「思考中」。纯翻译提供商使用简洁的加载图标。

支持兼容接口的 `reasoning_content`、`reasoning` 与可读 `reasoning_details`，以及原生协议的 reasoning 事件和非流式结果。仅显示提供商实际返回的可读内容，不显示签名、加密数据或推测生成的思考。Gemini 思考模型请求可读思考，Responses 在启用推理时请求摘要；提供商、模型与推理设置决定是否返回这些内容。

思考与答案独立传输，复制、朗读和笔记只使用答案。成功结果的内存缓存同时保留思考，遵循相同的时间和容量限制。取消、失败或不完整结果不写入缓存。

思考过程中手动停止时，卡片显示「思考已停止」。遇到断线等错误时显示「思考中断」。这两种情况下仍能展开查看已收到的思考。如果思考已结束，停止生成答案不会改变「思考完成」的状态。新一轮指令从空状态开始。

## 功能分配

展开提供商中的「功能提供商」，或使用页面下方的功能分配区域，可为翻译、词典、写作改进、自定义指令、猜你想存、OCR、在线朗读和语言检测选择适用的提供商。两个入口即时联动，未单独指定的指令继承默认 LLM，结果窗口可临时切换。

OCR 默认使用内置离线引擎；远程识别需选择支持图片的 LLM。语言检测默认在本机完成，LLM 模式最多发送 500 个字符，失败时回到本地检测。在线朗读支持 OpenAI 兼容语音接口、MiMo 与 Azure 语音部署，系统离线语音始终可用。

如果更换模型或手动调整模型能力会改变已分配的功能，设置会列出受影响的用途及新的提供商。输入自定义模型 ID 时可点击「查看更改」或按 Enter 预览，按 Esc 可保留原模型。确认前原分配继续生效。更改默认文字提供商时，可以选择接替的账号。若只剩语音模型，文字功能需重新配置可用的文字提供商。

## 删除提供商

点击「删除」可预览受影响的指令和各项功能的新设置。删除默认提供商时，如果有多个候选账户，可在确认前选择新的默认提供商。已填写文字模型、具备所需凭据的账户会优先显示。取消或按 Esc 不会改变配置。

确认删除后，原先绑定此账户的文字指令和「猜你想存」会跟随默认提供商。原先绑定的 OCR 改用内置离线识别，语言检测改用本机基础检测，在线朗读解除绑定。其他账户的独立分配保持不变。

删除提供商配置会保留本机已保存的 API Key 和自定义请求头。如果需要一并清除，请先在该账户中移除密钥并清空请求头。

## 验证范围

协议测试覆盖所有 Chat Completions 预设，以及原生 JSON、流式终止与截断、图片输入、翻译语言映射、Replicate 任务处理、模型发现和错误脱敏。桌面回归检查 35 项添加、默认模型、自动保存、复制、功能分配、原生设置、深浅色图标、代理与结果显示。语音测试通过本地协议服务验证音频解码、播放、取消和按模型切换音色，实际账户可用性需以服务商为准。

测试使用隔离配置与本地 HTTP 服务，不代表拥有或逐一验收了所有供应商的付费账户。[桌面验证记录](provider-parity-verification.json)
