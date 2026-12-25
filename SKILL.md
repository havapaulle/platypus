---
name: platypus
description: 使用 Platypus 从多个渠道进行网络搜索. 适用于普通网页搜索和资料检索; 查询代码库或第三方库/框架时优先使用 context7.
---

Platypus 将多个网络搜索服务封装为 CLI. 下文 `{skill_path}` 指本 skill 的根目录, 即 `SKILL.md` 所在目录；

Platypus的源码位于  `{skill_path}/source-code/` , 使用时只需使用单文件 CJS  `{skill_path}/scripts/platypus.js`,  无第三方运行时依赖


## 配置与提供商检查

使用前先列出当前可用的搜索提供商

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env list
```

没有可用配置时阅读 `{skill_path}/references/config.md` 指导用户配置; 已有配置不要重复配置。

CLI 不自动读取 `.env`. 只有显式传入 `--env <文件>` 才读取该文件, 文件键优先, 缺键才回退系统环境变量, 空值会遮蔽系统环境变量. 没有配置文件时省略 `--env`, 使用系统环境变量; 显式指定的文件不存在会报错, 不会自动回退.

## 支持的搜索提供商

原生方式使用 `node {skill_path}/scripts/platypus.js search <provider> --query "关键词"`:

- `brave`: 低延时的通用网页检索，适合快速发现网页和近期内容线索，但返回结果质量较低，易出现来源重复集中，主要作为其他渠道不可用时的兜底；支持时间与语言参数，会返回来源URL。
- `exa`: 适合搜索论文、新闻、生活技巧与博客，返回结果较多元, 也适合核验其他搜索结果；支持发布日期筛选, 不支持语言筛选，会返回来源URL。
- `perplexity` : 适合搜索技术文档和论文，新闻和博客搜索能力较差； 支持日期和域名筛选，支持语言筛选。
- `tavily`: 返回内容为结构化结果, 适合新闻, 一般事实与初步资料收集，质量较低，适合作为exa的fallback渠道；支持时间范围或日期筛选, 不支持搜索语言筛选，会返回来源URL。
- `zhihu`: 通过知乎大语言模型返回结论，内容主要来自知乎平台，适合中国生活技巧、中国新闻的快速解释、观点和方案梳理，通常不返回来源链接，不宜单独用于官方文档、论文和新闻核验；不支持时间与语言筛选参数.
- `anysearch`: 通用与垂直搜索网关，自动路由并融合结果，英文搜索能力较强，适合发现英文网页、英文官方资料文档、英文技术文档，当搜索英文资料时优先使用；
- `keenable` : 超低延迟通用网页搜索，返回已提取正文片段，适合需要可引用上下文的中英文资料、新闻和论文线索，博客与生活经验类资料搜索能力差；支持域名筛选与日期筛选，会返回来源URL。
- `doubao` : 仅有文字搜索图片功能，当需要通过文字搜索相关图片时使用，其他情况不使用；支持域名筛选与日期筛选，返回来源URL。

## 用法

### 统一网页搜索

在 skill 根目录运行（其他目录使用绝对路径）：

```bash
# 省略渠道：按优先级只取一家，非 200 再试下一家
node scripts/platypus.js --env .env --search "Node.js fetch" --limit 3
# 并发：六家或点名多家，每条链接合票后再取前 N 条
node scripts/platypus.js --env .env --provider all --search "Node.js fetch" --max_per_host 2
node scripts/platypus.js --env .env --provider exa,tavily --search "Python tutorial" --site_path docs.python.org/3 --limit 3
# 单一渠道：可追加原生字段
node scripts/platypus.js --env .env --provider tavily --search "Artemis" --topic news
```

`all` 和优先级候选都是 Exa、Tavily、Keenable、Perplexity、AnySearch、Brave（默认优先级从高到低）。AnySearch 作为一家投票。知乎、豆包和待移除的 Ollama 仅保留原生命令，Jina 未注册。

- 公共字段：`--search`、`--limit`（默认 5）、`--include_domains`、`--exclude_domains`、`--snippet_max_chars`、`--after`、`--before`、`--title_contains`、`--url_contains`、`--site_path`、`--max_per_host`。规则和输出见 [统一搜索](references/search.md)。
- 仅显式单家可以透传专属参数；与生成的查询、数量、日期等同名会报错。`PLATYPUS_PRIORITY` 只管选择和降级，`PLATYPUS_RRF_COEFFICIENTS` 只管并发计分，见 [配置](references/config.md)。
- 未启用 AI 时检查统一 JSON 的 `providers`、`used_provider`、`results` 和 `shortfall`。空榜不触发降级；部分失败仍可用。不自动放宽条件或补页。

### 原生命令与全局选项

```bash
node {skill_path}/scripts/platypus.js [--env <文件>] [--ai] [--prompt <要求>] [--ai-timeout <秒>] [--provider-timeout <秒>] search <provider> --query "关键词" [提供商参数]
```

全局选项也可用于统一搜索；原生命令须放在 `search` 前，`<provider>` 后的参数交给原适配器。`list` 只支持 `--env`。

- `--env <文件>`: 可选, 显式选择配置文件. 未传入时只使用系统环境变量, 不自动寻找 `.env`.
- `--ai`: 将统一搜索的最终 JSON（原生命令为上游原始响应）交给 OpenAI 兼容 Chat Completions 接口清洗, 成功后一次性向 stdout 输出纯文本; 未启用时输出相应 JSON. 必须配置 `PLATYPUS_AI_FORMAT=openai`, `PLATYPUS_AI_API_KEY` 和 `PLATYPUS_AI_MODEL`. 已配置时推荐按需使用, 以减少噪音.
- `--prompt <要求>`: 仅与 `--ai` 同用, 替换默认清洗要求; AI 同时接收搜索词与待清洗的响应.
- `--ai-timeout <秒>`: 仅与 `--ai` 同用, AI 清洗整体超时, 默认 120 秒. 初次请求, 自动重试和等待共用同一个超时预算, 不包含上游搜索耗时. 优先级为 CLI 参数 > 配置文件中的 `PLATYPUS_AI_TIMEOUT` > 系统环境变量 > 默认值.
- `--provider-timeout <秒>`: 单次上游搜索请求及响应正文读取的超时, 默认 30 秒, 只通过 CLI 指定. 统一搜索每家至多请求一次, 与 AI 清洗分别计时.
- `--query "关键词"`: 仅原生命令使用. 其余参数使用选定提供商支持的字段, 不假定跨平台通用.

AI 仅支持 `PLATYPUS_AI_FORMAT=openai`. `PLATYPUS_AI_STREAMBLE` 保留这一拼写, 只有值为字符串 `true` 才启用流式请求: 用原生 `fetch` 读取 SSE 并聚合内容, 完成后一次性输出纯文本, 不向 stdout 逐块输出. 默认走非流式 JSON 响应. AI 对连接错误, HTTP 408/409/429/5xx 最多自动重试 2 次, 即含初次请求最多 3 次尝试; 流式响应已开始后不自动重试. 详细配置见 `references/config.md`.

### 搜索原则

1. **先理解, 再检索**: 提取用户需求的主题, 知识类型, 时间要求和期望结果类型.
2. **来源优先级**: 官方文档/发布说明 > 学术/标准/机构资料 > 主流可靠媒体/专家博文 > 社区论坛/社交媒体.
3. **诚实表达不确定性**: 证据不足, 来源冲突或时间不确定时明确说明.
4. **由Subagent执行搜索时，不使用AI清洗** ： 当搜索任务交给SubAgent时，要求Subagent不使用AI清洗能力。
根据任务类型，按需选择提供商:

- 精准权威: 优先检索官方文档与权威资料. 提供商支持域名筛选时限制官方网站, 并核对原始来源.
- 广度优先: 使用 `--provider all` 比较网页结果并交叉验证.
- 新鲜度优先: 优先选择支持时间筛选的提供商, 优先用 `--after` / `--before`, 并核对发布时间.

### 提供商文档与调用约束

选定提供商后先读 `{skill_path}/references/provider/{provider}/common.md`. 常用参数不足或需要核对上游 API 时, 再读同目录的 `advanced.md` 。

阅读上游文档后, 通过上述 CLI 调用, 不另写 `curl` 或 Node.js 请求脚本. 使用原生命令时，只有搜索词统一为 `--query`; 其他字段必须先核对 adapter 支持范围, 不要套用其他端点的字段. 支持数组和对象的参数传 JSON 字符串, 例如 `--includeDomains '["example.com"]'`. 知乎 adapter 仅接受 `--query` 和 `--model`, 不能透传其他字段.

### 页面抓取

上游只返回标题与 URL 而任务需要正文时, 使用 `pullpage` skill 抓取. 不抓取低价值页面, 优先官方, 权威和原始来源.

### 异常排查

- AI 清洗失败: stdout 提示 `/tmp/platypus-error-*.json` 路径. 仅在本机检查原因, 按 `references/ai-troubleshooting.md` 排查, 不粘贴完整诊断文件或凭据.
- 提供商失败: 统一搜索先查 `providers`；结合 stderr 和退出码排查, 需要上游约定时阅读 `references/provider/{provider}/advanced.md`.

### 维护与发布

当需要新增渠道、深度debug时，可参考 `references/install.md`.  正常工作时无需读取。
