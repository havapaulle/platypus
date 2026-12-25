# 配置与环境变量

配置项统一使用 `PLATYPUS_` 前缀，通过系统环境变量或显式指定的配置文件提供。`{skill_path}` 是 `SKILL.md` 所在的 skill 根目录；所有调用使用 `node {skill_path}/scripts/platypus.js`，无第三方运行时依赖。

## 配置来源与优先级

CLI 只从两个位置取配置，顺序固定：

1. `--env <文件路径>` 指定的文件，放在命令前。可重复传入，按顺序读取，后文件覆盖前文件同名键。
2. 系统环境变量。

程序不自动查找 `.env`。没有配置文件时省略 `--env`，直接使用系统环境变量；显式指定的文件不存在会报错。文件键优先，只有键完全缺失才回退系统环境变量；文件中 `KEY=` 是空字符串，会遮蔽同名系统环境变量。

## RRF 融合系数

优先级模式与 `PLATYPUS_PRIORITY` 已彻底移除（遗留配置完全忽略）。多渠道融合模式下可通过 `PLATYPUS_RRF_COEFFICIENTS` 局部覆盖 RRF 系数：

```dotenv
PLATYPUS_RRF_COEFFICIENTS='{"exa":1.5,"tavily":1.2}'
```

- 仅在多渠道（`fusion`）模式下读取并校验。空串或空白使用默认系数：主力档（`exa`/`keenable`/`perplexity`/`epochal`/`parallel`）为 **1.5**，兜底档 `brave`/`tavily` 为 **1.0**、`you` 为 **0.8**，低权/备选档 `anysearch`/`tinyfish`/`linkup` 为 **0.5**。
- 键必须是 11 家统一网页渠道的小写名称之一，值为正有限数；非法配置在请求前预检报错。

## 搜索提供商变量（13 家：11 网页 + 2 特殊）

`list` 仅检查必需变量是否非空，不检测上游连通性。

| Provider | 类别 | 必需变量 | 可选 BASE_URL 变量 | 默认请求目标 |
| --- | --- | --- | --- | --- |
| `anysearch` | 网页 (0.5) | `PLATYPUS_ANYSEARCH_API_KEY` | 无 | `POST https://api.anysearch.com/v1/search` |
| `brave` | 网页 (1.0) | `PLATYPUS_BRAVE_API_KEY` | `PLATYPUS_BRAVE_BASE_URL` | `GET {base}/res/v1/web/search` |
| `doubao` | 特殊显式 | `PLATYPUS_DOUBAO_API_KEY` | 无 | `POST https://open.feedcoopapi.com/search_api/global_search` |
| `epochal` | 网页 (1.5) | `PLATYPUS_EPOCHAL_API_KEY` | 无 | `POST https://api.epochal.com/v1/search` |
| `exa` | 网页 (1.5) | `PLATYPUS_EXA_API_KEY` | `PLATYPUS_EXA_BASE_URL` | `POST {base}/search` |
| `keenable` | 网页 (1.5) | `PLATYPUS_KEENABLE_API_KEY` | 无 | `POST https://api.keenable.ai/v1/search` |
| `linkup` | 网页 (0.5) | `PLATYPUS_LINKUP_API_KEY` | 无 | `POST https://api.linkup.so/v1/search` |
| `parallel` | 网页 (1.5) | `PLATYPUS_PARALLEL_API_KEY` | 无 | `POST https://api.parallel.ai/v1/search` |
| `perplexity` | 网页 (1.5) | `PLATYPUS_PERPLEXITY_API_KEY` | 无 | `POST https://api.perplexity.ai/search` |
| `tavily` | 网页 (1.0) | `PLATYPUS_TAVILY_API_KEY` | `PLATYPUS_TAVILY_BASE_URL` | `POST {base}/search` |
| `tinyfish` | 网页 (0.5) | `PLATYPUS_TINYFISH_API_KEY` | 无 | `GET https://api.search.tinyfish.ai/` |
| `you` | 网页 (0.8) | `PLATYPUS_YOU_API_KEY` | 无 | `POST https://ydc-index.io/v1/search` |
| `zhihu` | 特殊显式 | `PLATYPUS_ZHIHU_API_KEY` | 无 | `POST https://developer.zhihu.com/v1/chat/completions` |

- `exa`、`tavily` 的可选 BASE_URL 写服务根地址，自动追加 `/search`；`brave` 追加 `/res/v1/web/search`。
- 知乎模型优先级：CLI `--model` > 非空 `PLATYPUS_ZHIHU_MODEL` > `zhida-fast-1p5`。
- 统一网页搜索每家至多请求一次（不重试），非 200 响应体直接丢弃不读取，错误摘要严格脱敏。`--provider-timeout <秒>` 默认 30 秒。

## AI 清洗变量

仅启用 `--ai` 才读取并校验这些变量。只支持 OpenAI 兼容 Chat Completions 接口。

| 变量 | 必需 | 作用与默认值 |
| --- | --- | --- |
| `PLATYPUS_AI_FORMAT` | 是 | 只能为 `openai` |
| `PLATYPUS_AI_API_KEY` | 是 | 独立的 AI 服务密钥，绝不写入错误日志 |
| `PLATYPUS_AI_MODEL` | 是 | AI 清洗模型名，无默认值 |
| `PLATYPUS_AI_BASE_URL` | 否 | 默认 `https://api.openai.com/v1`；自定义地址将最后一段路径替换为 `v1` 后追加 `/chat/completions` |
| `PLATYPUS_AI_TIMEOUT` | 否 | AI 清洗整体超时秒数，默认 `120`，正整数 |
| `PLATYPUS_AI_STREAMBLE` | 否 | 保留此拼写；仅字符串 `true` 启用 SSE 流式聚合 |
