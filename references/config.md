# 配置与环境变量

配置项统一使用 `PLATYPUS_` 前缀, 通过系统环境变量或显式指定的配置文件提供. `{skill_path}` 是 `SKILL.md` 所在的 skill 根目录; 所有调用使用 `node {skill_path}/scripts/platypus.js`, 不依赖全局命令. 发布入口为单文件 CJS, 使用 Node.js >=22.21 的内置能力, 无 SDK 或 `node_modules`.

## 配置来源与优先级

CLI 只从两个位置取配置, 顺序固定:

1. `--env <文件路径>` 指定的文件, 放在命令前。可重复，按顺序读取，后面的文件只覆盖同名键。只加载可信文件，尤其注意 BASE_URL。
2. 系统环境变量.

程序不自动查找当前目录, skill 根目录或入口附近的 `.env`. 没有配置文件时省略 `--env`, 直接使用系统环境变量:

```bash
node {skill_path}/scripts/platypus.js list
```

仅在确认指定文件存在且希望使用它时显式传入:

```bash
node {skill_path}/scripts/platypus.js --env /path/to/config.env list
```

显式路径不存在会报错, 不会忽略该路径或回退为仅使用环境变量. 不存在的文件不要传入 `--env`. 无需创建 `.env` 或 `.env.example` 才能运行.

文件键优先, 只有键完全缺失才回退系统环境变量, 相当于 `??` 语义. 文件中 `KEY=` 是存在的空字符串, 会遮蔽同名系统环境变量. 不使用的键应删掉该行, 而不是保留空值. 例如文件中 `PLATYPUS_BRAVE_API_KEY=` 会遮蔽系统中的同名 key, 使 Brave 不出现在 `list` 中.

变量值按原始字符串使用, 不统一 trim. `list` 用 `trim()` 判定必需配置是否非空; 因此纯空格值不会使提供商出现在列表中, 也不会回退到系统环境变量.

## 统一搜索：优先级和 RRF 系数

可在配置文件中分别写两个 JSON 对象（系统环境变量同名）。以下示例将 Tavily 提至首选，但在并发合榜时给 Exa 更高票值：

```dotenv
PLATYPUS_PRIORITY='{"exa":10,"tavily":20}'
PLATYPUS_RRF_COEFFICIENTS='{"exa":1.5,"anysearch":0.8}'
```

- `PLATYPUS_PRIORITY` 只在省略 `--provider` 时读取。空串或纯空白按未配置处理，使用内置默认权重：`exa`/`keenable`/`perplexity`/`epochal`/`parallel` 为 **2**，`brave`/`tavily`/`anysearch`/`you`/`tinyfish`/`linkup` 为 **1**。按权重从高到低尝试，每次查询随机排列同权渠道，降级时沿用本次顺序。
- `PLATYPUS_RRF_COEFFICIENTS` 只在多渠道时读取。空串或纯空白按未配置处理，使用内置默认系数：主力档（`exa`/`keenable`/`perplexity`/`epochal`/`parallel`）为 **1.5**，兜底档 `brave`/`tavily` 为 **1.0**、`you` 为 **0.8**，低权/备选档 `anysearch`/`tinyfish`/`linkup` 为 **0.5**。每张合格票得 `系数 / (60 + 原始名次)`，不影响调用顺序。
- 两项都可省略；每个对象中未写的渠道保留各自内置默认值。键必须是上述 11 个小写名称之一，值为有限正数，非法配置在请求前报错。文件之间按整个变量覆盖，不深合并对象。
- [统一搜索](search.md) 缺少凭据的渠道标为 `skipped`，不请求；各家最多一次。以下适配器的校验、重试和原始响应说明针对旧 `search <provider>` 命令。

## 搜索提供商变量

`list` 只检查必需变量是否非空, 不检测连通性或权限. 原生命令缺少必需变量时会在请求前报 `缺少配置: <变量名>`.

| Provider | 必需变量 | 可选 BASE_URL 变量 | 默认地址 | 请求目标 |
| --- | --- | --- | --- | --- |
| `anysearch` | `PLATYPUS_ANYSEARCH_API_KEY` | 无 | `https://api.anysearch.com` | `POST https://api.anysearch.com/v1/search` |
| `brave` | `PLATYPUS_BRAVE_API_KEY` | `PLATYPUS_BRAVE_BASE_URL` | `https://api.search.brave.com` | `GET {base}/res/v1/web/search` |
| `doubao` | `PLATYPUS_DOUBAO_API_KEY` | 无 | `https://open.feedcoopapi.com` | `POST https://open.feedcoopapi.com/search_api/global_search` |
| `epochal` | `PLATYPUS_EPOCHAL_API_KEY` | 无 | `https://api.epochal.com` | `POST https://api.epochal.com/v1/search` |
| `exa` | `PLATYPUS_EXA_API_KEY` | `PLATYPUS_EXA_BASE_URL` | `https://api.exa.ai` | `POST {base}/search` |
| `jina`（暂未注册） | `PLATYPUS_JINA_API_KEY` | `PLATYPUS_JINA_BASE_URL` | `https://s.jina.ai` | `GET {base}/search` |
| `keenable` | `PLATYPUS_KEENABLE_API_KEY` | 无 | `https://api.keenable.ai` | `POST https://api.keenable.ai/v1/search` |
| `linkup`（备选） | `PLATYPUS_LINKUP_API_KEY` | 无 | `https://api.linkup.so` | `POST https://api.linkup.so/v1/search` |
| `ollama`（未来将移除，不再适配） | `PLATYPUS_OLLAMA_API_KEY` | `PLATYPUS_OLLAMA_BASE_URL` | `https://ollama.com` | `POST {base}/api/web_search` |
| `parallel` | `PLATYPUS_PARALLEL_API_KEY` | 无 | `https://api.parallel.ai` | `POST https://api.parallel.ai/v1/search` |
| `perplexity` | `PLATYPUS_PERPLEXITY_API_KEY` | 无 | `https://api.perplexity.ai` | `POST https://api.perplexity.ai/search` |
| `tavily` | `PLATYPUS_TAVILY_API_KEY` | `PLATYPUS_TAVILY_BASE_URL` | `https://api.tavily.com` | `POST {base}/search` |
| `tinyfish`（备选） | `PLATYPUS_TINYFISH_API_KEY` | 无 | `https://api.search.tinyfish.ai` | `GET https://api.search.tinyfish.ai/` |
| `you` | `PLATYPUS_YOU_API_KEY` | 无 | `https://ydc-index.io` | `POST https://ydc-index.io/v1/search` |
| `zhihu` | `PLATYPUS_ZHIHU_API_KEY` | 无 | `https://developer.zhihu.com` | `POST https://developer.zhihu.com/v1/chat/completions` |

搜索提供商的 BASE_URL 写服务根地址, 不附加具体请求路径. `exa`, `tavily`, `jina` 追加 `/search`, `brave` 追加 `/res/v1/web/search`, `ollama` 追加 `/api/web_search`. 尾部斜杠会被去掉. `brave`, `ollama` 替换厂商根地址, 其余可配置 BASE_URL 的提供商替换 API 根地址.

知乎不提供 BASE_URL 配置, 使用固定端点.

知乎搜索模型优先级为 CLI `--model` > 非空 `PLATYPUS_ZHIHU_MODEL` > `zhida-fast-1p5`. 文件中模型键为空时仍遮蔽系统同名键, 然后使用默认模型. 当前 adapter 只支持 `--query` 和 `--model`, 自动发送 `Authorization: Bearer <PLATYPUS_ZHIHU_API_KEY>` 和 `X-Request-Timestamp: <秒级 Unix 时间戳>`, 请求固定 `stream=false`. 支持的模型和历史验证上下文见 `provider/zhihu/common.md` 与 `advanced.md`.

AnySearch 使用 `PLATYPUS_ANYSEARCH_API_KEY` 做 Bearer 鉴权, 不读取上游示例中的 `ANYSEARCH_API_KEY` 变量. 支持 `query`, `max_results`, `tag`, `zone`, `language`, `params` 和 `format`, 固定调用 `/v1/search`; 垂直搜索需先发现合法 tag 和参数. 成功时保留原始 JSON, `format=markdown` 只改变结果 content, 外层仍为 JSON. 错误只输出 HTTP 状态和 `request_id`, 不打印或保存错误正文, 不调用 AI; HTTP 402 的正文可能含密码和 API Key. 不提供匿名调用或自动注册凭据处理. 具体参数见 `provider/anysearch/common.md` 和 `advanced.md`.

豆包搜索使用 Global 版文搜图端点, `SearchType` 固定为 `image`, 仅支持文字搜索图片. 支持 `DocCount`, `EnableWaiting`, `MaxWaitTime` 和 `ImageFilter` 的短边与宽高比上下限; 不支持文搜文, 图搜图或 ICP 备站过滤. 该接口鉴权只使用 API Key 本身, 不需要 API Key ID, 因此 `PLATYPUS_DOUBAO_API_KEY` 只存 key. 成功时保留原始 JSON; HTTP 200 但 `ResponseMetadata.Error` 或 `Result.ErrorCode` 非 0 时报错并输出 Code, Message 和 RequestId. 参数见 `provider/doubao/common.md` 和 `advanced.md`.

Perplexity 使用 `PLATYPUS_PERPLEXITY_API_KEY` 做 Bearer 鉴权, 调用 Search API 固定端点, 返回 `results[]` 原始 JSON. 支持 `max_results` (web/fast 上限 20, people 上限 50), `search_type`, `country`, `search_language_filter`, `search_domain_filter`, MM/DD/YYYY 日期过滤和 `search_recency_filter`; 不接入 Agent API. 参数见 `provider/perplexity/common.md` 和 `advanced.md`.

Keenable 使用 `PLATYPUS_KEENABLE_API_KEY` 发送 `X-API-Key`, 并标记 `X-Keenable-Title: Platypus`. 不读取 SDK 的 `KEENABLE_API_KEY`, 不自动切换匿名端点. 保留原始响应及 usage, 正文读取 `results[].snippet`, 不使用废弃的 description. 402 停止并提示人工充值, 不重试; 429/5xx 最多尝试 3 次, 遵守 Retry-After, 无有效等待值时退避 1、2 秒. 等待和请求共用 provider 总超时. 其余搜索提供商不自动重试. 具体参数见 `provider/keenable/common.md`, 官方文档直链见该目录的 `advanced.md`. `--provider-timeout <秒>` 覆盖请求与响应正文读取, 默认 30 秒, 只支持 CLI, 不读取文件或系统中的 timeout 变量. 深度思考请求较慢时可按需提高该值.

## AI 清洗变量

仅启用 `--ai` 才读取这些变量. 未启用时无需 AI 配置, stdout 输出统一 JSON 或原生命令的原始 JSON. AI 只支持 OpenAI 兼容 Chat Completions 接口.

| 变量 | 必需 | 作用与默认值 |
| --- | --- | --- |
| `PLATYPUS_AI_FORMAT` | 是 | 只能为 `openai` |
| `PLATYPUS_AI_API_KEY` | 是 | 独立的 AI 服务密钥, 不复用搜索提供商 key |
| `PLATYPUS_AI_MODEL` | 是 | AI 清洗模型名, 无默认值 |
| `PLATYPUS_AI_BASE_URL` | 否 | 未设置或为空时使用 `https://api.openai.com/v1`; 自定义值的路径改写规则见下方 |
| `PLATYPUS_AI_TIMEOUT` | 否 | AI 清洗整体超时秒数, 默认 `120`, 必须为正整数; 初次请求, 自动重试和等待共用这一预算 |
| `PLATYPUS_AI_STREAMBLE` | 否 | 保留此拼写; 只有字符串 `true` 才启用 `fetch` + SSE 聚合, 其他值使用非流式 JSON |

`--ai-timeout` 优先于配置文件和系统中的 `PLATYPUS_AI_TIMEOUT`. 超时仅计 AI 清洗, 不含上游搜索耗时. 文件键缺失才回退系统; 文件空值也遮蔽系统 timeout, 不应将不用的键写成空值.

### OpenAI BASE_URL 的旧行为

默认 API 根地址为 `https://api.openai.com/v1`, 最终请求为 `https://api.openai.com/v1/chat/completions`.

非空自定义 `PLATYPUS_AI_BASE_URL` 必须使用 http 或 https, 并保留旧路径改写规则:

1. 用 URL 解析地址, 将路径拆成非空段.
2. 去掉最后一段, 再追加 `v1`; 若没有路径段, 直接使用 `/v1`.
3. 清除 query 和 hash, 然后在改写后的 API 根地址追加 `/chat/completions`.

| 自定义 BASE_URL | 改写后的 API 根地址 | 最终请求地址 |
| --- | --- | --- |
| `https://host` | `https://host/v1` | `https://host/v1/chat/completions` |
| `https://host/v1/` | `https://host/v1` | `https://host/v1/chat/completions` |
| `https://host/v2` | `https://host/v1` | `https://host/v1/chat/completions` |
| `https://host/proxy/v2?x=1#part` | `https://host/proxy/v1` | `https://host/proxy/v1/chat/completions` |
| `https://host/v1/chat/completions` | `https://host/v1/chat/v1` | `https://host/v1/chat/v1/chat/completions` |

因此不要把完整 Chat Completions 端点当作 BASE_URL. 需要代理前缀时, 例如目标为 `/proxy/v1/chat/completions`, 应配置 `https://host/proxy/v1`, 不能只配置 `https://host/proxy`, 否则该末段也会被替换为 `v1`.

