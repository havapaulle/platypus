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

**第一梯队（主力，默认优先级权重 2，RRF 系数 1.5）**

- `exa`: 通用主力，技术文档、报错排错、论文与长尾检索首选；默认 `type=auto` + Markdown `highlights`，支持发布日期与单域筛选，不支持语言筛选。
- `keenable`: 通用主力，标准原文、精确数字与可引用上下文强；默认 `mode=pro`，支持域名包含/排除与双边日期筛选。
- `perplexity`: 通用主力，中英文政策、新闻与权威核验强；默认 `search_type=web`，支持日期、域名与语言/国家筛选。
- `epochal`: 第一梯队主力，一手权威来源、中文政策与双边日期/7 类垂直筛选表现突出；默认 `include_text=false`（不抓取全文，仅返回摘录）。额度与超额计费规则未知，请关注控制台用量。
- `parallel`: 主力级渠道，中英文质量均处第一梯队；默认锁定 `fast` 档控费，原生仅支持发布日期下界（上界由本地筛选）。绑卡账户超额按量扣费，请注意用量控制。

**兜底与降级档（默认优先级权重 1）**

- `brave`（RRF 系数 1.0）: 低延迟通用网页与英文新闻线索，日期覆盖高但摘要偏短；统一模式将 `--include_domains` 下推为 `site:` 查询。
- `tavily`（RRF 系数 1.0）: 结构化摘要兜底，默认 `search_depth=basic`，支持日期与域名筛选，不支持语言筛选。
- `you`（RRF 系数 0.8）: 低延迟兜底，新闻与双边日期区间强；统一模式默认 `POST` + `highlights`，中文查询自动传 `language=ZH-HANS`。赠金额度为限时一次性额度，请注意到期日。
- `anysearch`（RRF 系数 0.5）: 通用与垂直搜索网关，保留作为低权重补充链接源，默认 `format=markdown`，日期筛选在本地执行。

**备选渠道（默认优先级权重 1，RRF 系数 0.5）**

- `tinyfish`: **备选**：质量约 70 分档、额度尚可，主力不可用时兜底。默认普通网页检索（无原生条数参数，本地截断），支持双边日期与域名筛选。
- `linkup`: **备选**：质量约 70 分档、额度尚可，主力不可用时兜底。默认 `depth=standard`、`outputType=searchResults`，支持域名与日期筛选（同日窗口自动走本地精筛）。

**特殊渠道（仅原生显式调用，不进 `all` 与默认优先级）**

- `zhihu`: 通过知乎大语言模型返回中文综述与观点，通常不返回可核验来源链接；不支持时间与语言筛选，仅显式调用。
- `doubao`: 仅有文字搜索图片功能，仅在需要文字搜图时显式调用，不作网页检索。

## 用法

### 统一网页搜索

在 skill 根目录运行（其他目录使用绝对路径）：

```bash
# 省略渠道：按优先级权重降级选一家（第一梯队权重 2 优先于权重 1，同权随机），适配失败才试下一家
node scripts/platypus.js --env .env --search "Node.js fetch" --limit 3
# 并发：11 家全开（排除 zhihu/doubao）或点名多家，每条链接按 RRF 系数合票后再取前 N 条
node scripts/platypus.js --env .env --provider all --search "Node.js fetch" --max_per_host 2
node scripts/platypus.js --env .env --provider exa,tavily --search "Python tutorial" --site_path docs.python.org/3 --limit 3
# 单一渠道：可追加原生字段
node scripts/platypus.js --env .env --provider tavily --search "Artemis" --topic news
```

`all` 和默认优先级候选包含全部 11 家网页搜索渠道（排除 `zhihu`、`doubao` 两个特殊渠道）：主力档 `exa`、`keenable`、`perplexity`、`epochal`、`parallel`（默认权重 2，RRF 系数 1.5）；兜底档 `brave`、`tavily`（权重 1，系数 1.0）、`you`（权重 1，系数 0.8）、`anysearch`（权重 1，系数 0.5）；备选档 `tinyfish`、`linkup`（权重 1，系数 0.5）。同权渠道每次请求随机排序。AnySearch 作为一家投票。知乎、豆包和待移除的 Ollama 仅保留原生命令，Jina 暂未注册。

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

架构设计与决策金标准见 [detail.md](detail.md)，历史任务书归档见 [tasks/README.md](tasks/README.md)。
