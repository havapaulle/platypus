# Platypus 架构设计与决策金标准（detail.md）

> 本文档为 Platypus 项目级技术基线，浓缩已拍板的渠道决策金标准，如实记录当前源码结构与执行时序，并提出下一阶段架构优化方向（高内聚低耦合、适配器模式强化、DTO/VO 分层）。只记录设计与事实，不含任何凭据或密钥值。

---

## 一、决策金标准

> 浓缩自 `report-consolidated.md`、`platypus-TODO.md` 及五家新渠道接入后的现行实现（2026-12-25）。

### 1.1 渠道梯队与配置总表（13 家现役/接入渠道）

现行体系中，统一搜索候选 `candidates` 包含全部 **11 家**网页搜索渠道（`all` 与默认优先级仅排除 `zhihu`、`doubao` 两个特殊渠道）；另有 `zhihu`、`doubao` 2 家仅保留原生显式调用，合计 **13 家**在役渠道。

| 梯队 | 渠道 | 当前状态 | AA 跑分 | 默认优先级权重 | 默认 RRF 系数 | 调用边界与定位 |
|---|---|---|---:|---:|---:|---|
| 第一梯队（主力） | `exa` | 已接入主力 | 82.4 | 2 | 1.5 | 进 `all` / 默认优先级；技术文档、报错排错与长尾首选 |
| 第一梯队（主力） | `keenable` | 已接入主力 | 83.0 | 2 | 1.5 | 进 `all` / 默认优先级；标准原文、精确数字与长摘录强 |
| 第一梯队（主力） | `perplexity` | 已接入主力 | 84.1 | 2 | 1.5 | 进 `all` / 默认优先级；中英文政策、新闻与权威核验强 |
| 第一梯队（主力） | `epochal` | 已接入主力 | **85.4** | 2 | 1.5 | 进 `all` / 默认优先级；一手权威源、中文政策、双边日期与 7 类垂直强（额度/超额计费规则待专项核验） |
| 第一梯队（主力） | `parallel` | 已接入主力级 | 81.6 (`fast`) / 83.4 (`advanced`) | 2 | 1.5 | 进 `all` / 默认优先级；默认锁 `fast` 控费，绑卡超额按量计费需控用量 |
| 兜底与降级档 | `brave` | 已接入兜底 | 64.6 (Web) | 1 | 1.0 | 进 `all` / 降级优先级；低延迟、日期覆盖高、摘要短，统一层将 `--include_domains` 下推 `site:`（拼接后超过 400 字符自动退回原查询，由本地兜底过滤） |
| 兜底与降级档 | `tavily` | 已接入兜底 | 65.6 (`basic`) | 1 | 1.0 | 进 `all` / 降级优先级；长摘录备用源，不再居第二顺位主力 |
| 兜底与降级档 | `you` | 已接入兜底 | 74.1 (高亮) / 67.6 (片段) | 1 | 0.8 | 进 `all` / 降级优先级；全场最快（0.7–0.8s）、新闻与双边日期强，赠金限时一次性需关注到期日 |
| 兜底与降级档 | `anysearch` | 已接入兜底 | — | 1 | 0.5 | 进 `all` / 降级优先级；保留作低权重补充链接源，降低融合系数 |
| 备选渠道 | `tinyfish` | 已接入备选 | 71.2 | 1 | 0.5 | 进 `all` / 降级优先级；70 分档备选，无原生条数参数（本地截断） |
| 备选渠道 | `linkup` | 已接入备选 | 68.3 (`standard`) / 68.0 (`fast`) | 1 | 0.5 | 进 `all` / 降级优先级；70 分档备选，同日窗口自动走本地精筛 |
| 特殊渠道 | `zhihu` | 已接入特殊 | — | 不参与 | 不参与 | **仅原生 `search zhihu` 显式调用**；中文经验综述与直答，无来源链接，不进 `all` 与默认优先级 |
| 特殊渠道 | `doubao` | 已接入特殊 | — | 不参与 | 不参与 | **仅原生 `search doubao` 显式调用**；Global 版文字搜图，不作网页检索，不进 `all` 与默认优先级 |

**补充说明（未接入与退出渠道）**：
- **明确不接入（4 家）**：`Firecrawl`（慢、召回残缺、日期 0%）、`LangSearch`（日期错标、政策有误）、`Bright Data`（高失败率、大量跳转）、`Valyu`（日期虚高、通用查询无专有库增量）。注：`report-consolidated.md` 初稿曾将 `TinyFish`、`Linkup` 列为不接入，随后 Zen 改定为**备选接入**（权重 1、RRF 系数 0.5）并已随五家接入任务落地。
- **停用/退出中（3 家）**：`jina`（beta 关闭，源码保留文件但未在 `index.ts` 注册）；`ollama`（仅保留旧原生命令，计划未来移除，不入统一层）；`SearXNG`（已彻底删除）。
- **关于 `report-consolidated.md` 与现行代码的调用边界差异**：汇总报告阶段曾建议 `Parallel`/`Epochal`/`You.com` 先显式单渠道或点名融合、验收后再进默认 `all`/优先级；随后在 `task-agy-integrate-5.md` 阶段已按 Zen 拍板的「`all` = 全部 11 家网页渠道，仅排除 `zhihu`/`doubao`」落地到代码 `candidates` 中。

### 1.2 已拍板决策清单

1. **已接入渠道一个不移除**：`anysearch`、`doubao` 虽在质量评估中被建议移除，Zen 拍板保留——`anysearch` 降为权重 1 + RRF 系数 0.5；`doubao`、`zhihu` 按特殊场景保留，仅原生显式调用。
2. **默认优先级权重分档（2 / 1）**：拍板原则为主力档与兜底/备选档分档、权重与 RRF 系数严格分离且互不影响；现行实现落地的默认值为：主力 5 家（`exa`、`keenable`、`perplexity`、`epochal`、`parallel`）权重 `2`，其余 6 家兜底/备选权重 `1`，可通过 `PLATYPUS_PRIORITY` 覆盖。
3. **RRF 融合系数分档**：并发融合按 `Σ 系数 / (60 + 原位次)` 计分。拍板原则为按质量梯队拉开系数贡献、低系数只降低排位贡献而不减少请求或费用；`report-consolidated.md` 仅给出建议区间，现行源码最终定值（见 `report-agy-integrate-5.md` 与 `src/search/options.ts`）为主力 `1.5`、`brave`/`tavily` `1.0`、`you` `0.8`、`anysearch`/`tinyfish`/`linkup` `0.5`，可通过 `PLATYPUS_RRF_COEFFICIENTS` 覆盖。
4. **Adapter 默认参数三条铁律**（统一搜索 `all` / 优先级模式生效，单渠道可被同名原生参数覆盖）：
   - **搜索努力程度取中级**：不以最高档作为默认（如 `exa` `type=auto`、`keenable` `mode=pro`、`perplexity` `search_type=web`、`tavily` `search_depth=basic`、`linkup` `depth=standard`、`parallel` 锁 `fast` 控费优先）。
   - **格式优先 Markdown，没有则不传**：有格式参数时优先请求 Markdown（如 `anysearch` `format=markdown`），不为转格式额外发起抓页请求（注：`epochal` 的 `include_text=false` 表示不抓取全文、仅返回摘录，并非选择 Markdown 的格式开关）。
   - **高亮/清洗片段 + 原始 URL**：支持只返回高亮或清洗片段的渠道默认开启（如 `exa` `contents={highlights:true}`、`you` `extraction={extraction_mode:"highlights"}`），不把整页原文灌入融合结果。
5. **失败透传与脱敏原则**：
   - 三种统一模式（并发融合、优先级降级、单渠道）均在输出 JSON 中透传结构化 `failures[]` 与 `skipped[]`；两者“互斥”指**同一渠道不能同时出现在两个数组中**（不同渠道可分别失败与跳过，因此两个数组可以同时非空）。
   - 合法空榜或正常本地后筛全空视为渠道成功，不触发优先级降级，也不自动放宽条件或补发付费请求；但**非空榜中全部结果 URL 均无效**属于 `invalid_response` 失败。
   - 预检抛错（如交集参数非法、单渠道日期越界或参数冲突）直接由 CLI 抛出错误并退出 1，不输出统一 JSON。
   - 错误摘要严格脱敏，绝不回显 API Key、鉴权头及高敏渠道错误正文（`anysearch`、`keenable` 及 5 家新渠道均丢弃 HTTP 非 200 错误正文，仅保留状态码与安全 `request_id`）。
6. **密钥永不入库**：任何代码、文档、报告、任务书与公开仓库均禁止出现真实 Key 值；同步到公开仓库前须以 `.env` 真实值做全量扫描校验。

### 1.3 未决问题清单（待后续拍板）

1. **日期边界含不含当天**：`--after` / `--before` 当前实现为严格开区间（不含当天，通过 `L = after + 1`、`U = before - 1` 映射），尚未最终拍板是否改为含当天闭区间。
2. **日期区间简写 `--between`**：是否新增 `--between <start>,<end>` 语法糖以简化双边时间查询，尚未定案。
3. **优先级权重 `2/1` 的调度语义**：`platypus-TODO.md` 中提及「权重 2 是被选中概率更高而非先选」，但当前代码实现为**按权重降序、仅同权随机**（即严格分档：权重 2 全部排在权重 1 之前）。改代码前需确认维持严格分档还是改为加权随机抽签。

---

## 二、当前代码结构设计

> 本节依据 `source-code/` 实际源码（共约 4,353 行 TypeScript，含 1,191 行测试）如实描述，不臆测未实现能力。

### 2.1 目录树与模块职责

```text
platypus/
├── SKILL.md                      # Agent 使用手册与命令入口说明
├── detail.md                     # 本文件：决策金标准、架构现状、时序图与优化方向
├── tasks/                        # 24 份历史任务书归档及 README.md 索引
├── references/                   # 配置说明、统一搜索契约、AI 排错与 15 家 provider 文档
├── scripts/
│   └── platypus.js               # esbuild 打包的单文件 CJS 可执行产物（无第三方运行时依赖）
└── source-code/
    ├── package.json              # Node >=22.21.0；scripts: test / build / typecheck / lint
    ├── build.mjs                 # esbuild 打包脚本 + 外部依赖白名单校验（仅允许 node:*）
    └── src/
        ├── index.ts              # (222 行) CLI 入口：parseWrapper、全局选项、list/help/native/unified 分发、--ai 衔接
        ├── command.ts            # (1 行)   CLI_COMMAND 帮助文案模板常量
        ├── config.ts             # (12 行)  loadConfig：按顺序加载 --env 文件，文件键 ?? process.env 回退
        ├── providers/            # 原生渠道层（每个渠道独立文件）
        │   ├── types.ts          # (21 行)  BuildRequest / ProviderResponse / SearchProvider 三个基础类型
        │   ├── arguments.ts      # (59 行)  parseOptions / getQuery / requireKey 通用 CLI 参数解析器
        │   ├── request.ts        # (12 行)  旧版 requestJson / endpoint（返回原文，非 200 直接拼正文报错）
        │   ├── safe-http.ts      # (65 行)  新版 fetchStrictJson / formatHttpError / safeRequestId（不重定向、不吐正文）
        │   ├── exa.ts / brave.ts / tavily.ts / perplexity.ts / keenable.ts / anysearch.ts
        │   ├── epochal.ts / parallel.ts / you.ts / tinyfish.ts / linkup.ts
        │   ├── zhihu.ts / doubao.ts / ollama.ts   # 仅原生命令，无 BuildRequest
        │   └── jina.ts           # 源码保留但 index.ts 中注释未注册
        ├── search/               # 统一搜索层（交集抽象、规划、执行、归一、融合）
        │   ├── options.ts        # (236 行) candidates、默认权重/RRF 系数、parseSearch 参数校验与模式选择
        │   ├── plan.ts           # (217 行) plan() / dates()：交集字段翻译为各家上游参数 + 冲突检查
        │   ├── adapters.ts       # (318 行) prepare()：请求执行、超时、脱敏、错误分类与统计记录
        │   ├── results.ts        # (368 行) rows() / fields() / reject() / canonical() / collect() / fuse()
        │   ├── run.ts            # (57 行)  unified()：编排 priority / fusion / single 执行并拼装最终 JSON
        │   └── search.test.ts    # (1191 行) 单元测试与回归测试套件
        └── ai/                   # 可选 AI 清洗层（--ai）
            ├── clean.ts          # (64 行)  cleanResponse()：校验配置、组装 prompt、总超时控制
            ├── failure.ts        # (23 行)  saveAIFailure()：失败时以 0600 权限落盘 /tmp/platypus-error-*.json
            └── client/
                ├── openai.ts     # (184 行) OpenAI 兼容客户端（非流式 + 流式、408/409/429/5xx 最多重试 2 次）
                └── sse.ts        # (58 行)  原生 ReadableStream SSE 行解析器
```

### 2.2 适配器模式现状

Platypus 当前采用**两层分离的适配器架构**：

1. **原生层（`src/providers/*.ts`）**：
   - 负责旧命令 `search <provider> --query ...` 的完整执行，向外部暴露 `SearchProvider` 对象（`{ help, run(args, getConfig, signal) }`）。
   - 同时，参与统一搜索的 11 家渠道各自额外导出一个符合 `BuildRequest` 签名的纯请求构造函数（如 `exaRequest`、`braveRequest`、`epochalRequest`），仅负责将 `options: Record<string, unknown>` 拼装为 `[url, RequestInit]` 元组。
   - `zhihu`、`doubao`、`ollama`、`jina` 只导出 `SearchProvider`，不导出 `BuildRequest`，因此天然不进入统一层。
   - 原生层内部风格存在代际差异：早期 4 家（`exa`、`brave`、`tavily`、`perplexity`）使用 `requestJson()`；`anysearch` 与 `keenable` 自写 `fetch` 与脱敏逻辑（`keenable` 原生命令独有 429/5xx **最多尝试 3 次，即首次加最多 2 次重试**，402 立即停止；统一层不走原生重试）；新接入 5 家（`epochal`、`parallel`、`you`、`tinyfish`、`linkup`）统一使用 `safe-http.ts` 的 `fetchStrictJson()`，但各自保留独立的上游业务错误与结果结构校验。

2. **统一层（`src/search/*.ts`）**：
   - 不调用原生 `SearchProvider.run()`，而是通过 `adapters.ts` 中的 `requests` 映射表复用各渠道导出的 `*Request` 函数。
   - 渠道差异化逻辑**并未内聚在各渠道文件中**，而是横向切分并集中散落在统一层的 4 个文件里：
     - `options.ts`：候选名单 `candidates`、`DEFAULT_PRIORITY_WEIGHTS`、`DEFAULT_RRF_COEFFICIENTS`
     - `plan.ts`：`dates()` 与 `plan()` 中的大型 `switch (name)`（11 家各自的参数名映射、默认值注入、本地时间兜底标记）
     - `adapters.ts`：`requests` 静态映射表、`REDACT_ERROR_BODY_PROVIDERS` 集合、`prepare()` 中的 `anysearch` / 脱敏渠道分支
     - `results.ts`：`REDACT_UPSTREAM_ERROR_PROVIDERS` 集合、`rows()` 响应路径提取、`fields()` 字段映射、`reject()` 本地时间筛选分支

3. **Adapter 接口形状**：
   - 原生入口接口：`SearchProvider { run(args, getConfig, signal): Promise<ProviderResponse>; help: string }`
   - 请求构造接口：`BuildRequest = (options: Record<string, unknown>, getConfig: GetConfig, signal: AbortSignal) => [string, RequestInit]`
   - 统一执行闭包：`prepare(name, s, getConfig, timeout)` 返回 `{ name, info, run(): Promise<AdapterResult> }`，通过闭包共享并原地修改 `info` 统计对象。

4. **注册方式与新渠道接入改动清单**：
   当前采用**多点手工静态注册**，没有统一注册中心。接入一个新网页渠道需要改动至少 **6 个生产源码文件 + 1 个测试文件 + 4 类文档**：
   1. 新增 `src/providers/<name>.ts`（实现 `<name>Request` 与 `<name>: SearchProvider`）
   2. `src/index.ts`：`import` 并在 `providers` 与 `requiredProviderConfig` 两张表中注册
   3. `src/search/options.ts`：加入 `candidates`、`DEFAULT_PRIORITY_WEIGHTS`、`DEFAULT_RRF_COEFFICIENTS`
   4. `src/search/plan.ts`：在 `dates()`、`localTime` 判定、`plan()` 的 `switch` 与 `planTime` 中补充分支
   5. `src/search/adapters.ts`：在 `requests` 映射表注册，并按需加入 `REDACT_ERROR_BODY_PROVIDERS`
   6. `src/search/results.ts`：在 `rows()`、`fields()`、`reject()` 中补充分支，并按需加入 `REDACT_UPSTREAM_ERROR_PROVIDERS`
   7. 测试：`src/search/search.test.ts`（补充参数规划、归一、错误脱敏与融合测试）
   8. 文档：`references/provider/<name>/{common,advanced}.md`、`references/config.md`、`references/search.md`、`SKILL.md`

### 2.3 核心数据流

```text
CLI argv
  │
  ▼ index.ts: parseWrapper() ──► 分离全局选项 (--env/--ai/--prompt/--ai-timeout/--provider-timeout)
  │                              识别子命令: help | list | native (search <p>) | unified
  ▼ config.ts: loadConfig(envPaths) ──► GetConfig 闭包 (文件键 ?? process.env)
  │
  ├─[native]──► index.ts: nativeSearch() (AbortController 超时)
  │               └─► provider.run(args, getConfig, signal) ──► { query, rawResponse }
  │
  └─[unified]─► search/run.ts: unified()
                  ├─► options.ts: parseSearch() ──► 解析交集参数、域名/日期校验、选定 mode/names/coefficients
                  ├─► adapters.ts: prepare() × N
                  │     ├─► 检查 PLATYPUS_<NAME>_API_KEY 是否配置
                  │     └─► plan.ts: plan() ──► 翻译日期/域名/条数/默认参数、检查 single extra 冲突
                  ├─► 执行调度
                  │     ├─► priority: 串行 for 循环调用 adapter.run()，首个 ok 即 break
                  │     └─► fusion/single: Promise.all() 并发调用 adapter.run()
                  │           └─► buildRequest() ─► fetch(redirect:'manual') ─► 状态/JSON校验
                  │                 └─► results.ts: collect()
                  │                       ├─► rows(): 提取结果数组 & 识别 HTTP 200 业务错误
                  │                       ├─► fields(): 抽取 title/snippet/truncated/published_at
                  │                       ├─► reject(): 本地域名/路径/标题/URL/日期兜底过滤
                  │                       └─► canonical(): URL 规范化 + 渠道内去重 + 生成 Vote
                  ├─► results.ts: fuse() ──► 跨渠道按规范 URL 聚票、算 RRF 分、排序、按 max_per_host 限额截断至 limit
                  └─► 组装统一输出 JSON (mode/used_provider/providers/failures/skipped/results/shortfall)
  │
  ▼ 若启用 --ai 且搜索成功: ai/clean.ts: cleanResponse() ──► openai.ts (SSE/JSON + 最多 2 次重试) ──► stdout 纯文本
    若 AI 失败: ai/failure.ts: saveAIFailure() 落盘 /tmp/platypus-error-*.json 并退出 1
```

### 2.4 DTO / VO 现状分析

当前代码中的类型定义较轻量，且分散在各模块中，存在多处隐式推导与弱类型边界：

| 位置 | 已有类型/结构 | 现状与问题 |
|---|---|---|
| `src/index.ts` | `WrapperOptions` | 仅文件内私有接口；`aiTimeout`/`providerTimeout` 在解析期存为 `string`，校验推迟到 `main()` 与 `clean.ts` |
| `src/providers/types.ts` | `BuildRequest`, `ProviderResponse`, `SearchProvider` | `BuildRequest` 入参为宽泛的 `Record<string, unknown>`，缺少请求 DTO 约束 |
| `src/search/options.ts` | `Provider`, `Search` (`ReturnType<typeof parseSearch>`) | `Search` 通过 `ReturnType` 隐式推导，未显式声明接口；`extra` 为 `Record<string, unknown>`；`mode` 被推导为 `string` 而非字面量联合 `'priority' \| 'fusion' \| 'single'`（虽然只有这三个取值） |
| `src/search/plan.ts` | `Plan` (`ReturnType<typeof plan>`) | `params` 为 `Record<string, unknown>`，`time` 为 `unknown`，下游无法静态感知各渠道载荷结构 |
| `src/search/adapters.ts` | `FailureKind`, `ProviderFailure`, `SkipReason`, `ProviderSkip`, `AdapterResult` | 失败与跳过 VO 定义最清晰；但 `info`（渠道统计对象）为匿名内联对象，与 `results.ts` 的 `Counts` 隐式通过对象展开耦合，且在 `run()` / `collect()` / `fuse()` 三处被**原地可变修改** |
| `src/search/results.ts` | `Vote`, `ResponseError`, `Row` (`Record<string, unknown>`), `Counts` | 最终单条结果（`results[]` 元素）与 `unified()` 的最终输出 JSON 均**没有显式接口定义**，靠对象字面量拼装；`rows()` 与 `fields()` 大量使用 `Record<string, unknown>` 运行时强转与字段名字符串硬编码 |
| `src/providers/arguments.ts` | `parseOptions(): Record<string, unknown>` | 通用解析器将纯数字字符串自动转为 `number`（P2-4 已知问题，单渠道透传时仅 `stringOptions` 白名单免疫） |
| `src/ai/client/openai.ts` | `ChatChoice`, `ChatResponse` | 模块内私有接口，运行时逐字段手动判空与类型守卫 |

### 2.5 配置、环境变量与构建产物关系

- **配置加载（`src/config.ts`）**：CLI 永不自动读取 `.env`。只有显式传入一个或多个 `--env <路径>` 时，按顺序调用 `node:util` 的 `parseEnv()` 合并到无原型的 `fileVariables` 对象（后传文件覆盖先传同名键）；最终查值采用 `fileVariables[name] ?? process.env[name]`，因此文件中存在的空值（`KEY=`）会遮蔽系统环境变量。
- **核心环境变量族**：
  - 渠道密钥：`PLATYPUS_<PROVIDER>_API_KEY`（14 家已注册 + `jina` 注释保留）
  - 可选地址：`PLATYPUS_{BRAVE,EXA,JINA,OLLAMA,TAVILY}_BASE_URL`
  - 统一调度：`PLATYPUS_PRIORITY`（优先级权重 JSON）、`PLATYPUS_RRF_COEFFICIENTS`（融合系数 JSON）
  - 特殊/AI 配置：`PLATYPUS_ZHIHU_MODEL`、`PLATYPUS_AI_{FORMAT,API_KEY,MODEL,BASE_URL,TIMEOUT,STREAMBLE}`
- **构建产物（`source-code/build.mjs` → `scripts/platypus.js`）**：
  - 使用 `esbuild` 将 `src/index.ts` 单入口打包为压缩后的 CJS 单文件 `scripts/platypus.js`（target `node22`，带 `#!/usr/bin/env node` 与 `0o755` 权限），并把 `entities` 的 LICENSE 内联至文件尾注。
  - 构建阶段强校验 `metafile.outputs` 中的所有外部 `imports` 必须以 `node:` 开头，确保运行时零第三方依赖、脱离 `source-code/` 与 `node_modules/` 即可独立执行。
  - 附注：`package.json` 的 `devDependencies` 中声明了 `tldts`，但当前 `src/` 源码未引用它（域名校验实际使用 `node:url` 的 `domainToASCII` 与正则）。

---

## 三、核心执行时序图

> 以下四张时序图严格对应当前 `source-code/src/` 实现，标注了关键模块与函数名。

### 3.1 `all` 并发融合模式（`--provider all` 或 `--provider a,b`）

```mermaid
sequenceDiagram
    autonumber
    participant CLI as index.ts (main/parseWrapper)
    participant CFG as config.ts (loadConfig)
    participant RUN as search/run.ts (unified)
    participant OptsParser as search/options.ts (parseSearch)
    participant ADP as search/adapters.ts (prepare/run)
    participant PLN as search/plan.ts (plan/dates)
    participant UP as 上游 API (实际请求子集)
    participant RES as search/results.ts (collect/fuse)
    participant AI as ai/clean.ts (可选 --ai)

    CLI->>CLI: parseWrapper(argv) 识别 command='unified'
    CLI->>CFG: loadConfig(envPaths)
    CFG-->>CLI: getConfig
    CLI->>RUN: unified(providerArgs, getConfig, timeoutMs)
    RUN->>OptsParser: parseSearch(args, getConfig)
    OptsParser->>OptsParser: selection('all'|'a,b') -> mode='fusion', names=11家或指定子集
    OptsParser->>OptsParser: 校验交集字段、拒绝 extra、合并 DEFAULT_RRF_COEFFICIENTS + PLATYPUS_RRF_COEFFICIENTS
    OptsParser-->>RUN: Search 对象 (s)

    loop 遍历 s.names (候选数不等于实际请求数)
        RUN->>ADP: prepare(name, s, getConfig, timeout)
        ADP->>ADP: 读取 PLATYPUS_<NAME>_API_KEY (判断 configured)
        ADP->>PLN: plan(name, s)
        PLN-->>ADP: Plan 或日期越界(记 skipReason) 或抛错(记 plan_failed)
        ADP->>ADP: 若 !configured 则覆盖 skipReason='not_configured'
        ADP-->>RUN: { name, info, run }
    end

    par Promise.all 并发执行各 adapter.run()
        alt !p 或 skipReason != 'not_needed' (跳过不构包)
            ADP-->>RUN: AdapterResult { ok:false, skipped:ProviderSkip }
        else 进入执行
            ADP->>ADP: buildRequest(p.params, getConfig, signal)
            alt 构包抛错 (不发请求)
                ADP-->>RUN: AdapterResult { ok:false, fail:request_error }
            else 构包成功
                ADP->>UP: fetch(url, {redirect:'manual', signal:AbortSignal.timeout})
                alt 超时或网络错误
                    ADP-->>RUN: AdapterResult { ok:false, fail:timeout/network_error }
                else HTTP != 200 (重定向或脱敏处理)
                    ADP-->>RUN: AdapterResult { ok:false, fail:http_error }
                else JSON 解析失败
                    ADP-->>RUN: AdapterResult { ok:false, fail:invalid_json }
                else HTTP == 200 且 JSON 有效
                    ADP->>RES: collect(p, s, body, info)
                    alt collect 抛 ResponseError (业务错/结构错/全无效URL)
                        RES-->>ADP: throw ResponseError
                        ADP-->>RUN: AdapterResult { ok:false, fail:upstream_error/invalid_response }
                    else collect 正常返回 Vote[] (合法空榜或后筛全空也算成功)
                        RES-->>ADP: Vote[]
                        ADP-->>RUN: AdapterResult { ok:true, votes }
                    end
                end
            end
        end
    end

    RUN->>RUN: 汇总 successes / failures[] / skipped[] (同一渠道互斥)
    RUN->>RES: fuse(s, allVotes, providers)
    RES->>RES: 按规范 URL 聚票 -> RRF 算分 Σ(coeff/(60+rank)) -> 排序 -> max_per_host 限额 -> 截断至 limit
    RES-->>RUN: { results, unique_candidates }
    RUN-->>CLI: { ok: successes.length > 0, query, rawResponse: JSON }

    alt !ok (全部失败或跳过)
        CLI->>CLI: stdout 输出完整状态 JSON，exitCode = 1 (不调用 AI)
    else ok 且未启用 --ai
        CLI->>CLI: stdout 输出统一 JSON
    else ok 且启用 --ai
        CLI->>AI: cleanResponse(query, rawResponse, prompt, getConfig, aiTimeout)
        AI-->>CLI: 清洗后纯文本 (失败则 saveAIFailure 落盘 /tmp 并 exitCode = 1)
    end
```

### 3.2 优先级降级模式（省略 `--provider`，含失败降级）

```mermaid
sequenceDiagram
    autonumber
    participant CLI as index.ts (main)
    participant RUN as search/run.ts (unified)
    participant OptsParser as search/options.ts (parseSearch)
    participant ADP as search/adapters.ts (prepare/run)
    participant UP as 当前轮次候选上游 API
    participant RES as search/results.ts (collect/fuse)
    participant AI as ai/clean.ts (可选 --ai)

    CLI->>RUN: unified(providerArgs, getConfig, timeoutMs)
    RUN->>OptsParser: parseSearch(args, getConfig)
    OptsParser->>OptsParser: selection(undefined) -> 读 PLATYPUS_PRIORITY 合并 DEFAULT_PRIORITY_WEIGHTS
    OptsParser->>OptsParser: 按 weight 降序、同权 Math.random() 排序 -> mode='priority', names=[11家排序]
    OptsParser-->>RUN: Search 对象 (s)

    RUN->>ADP: 预先 prepare 全部 11 家 (各保留预判 skipReason: not_needed / not_configured / 日期越界 / plan_failed)

    loop 串行 for (adapter of adapters)，每轮仅尝试一家，任一成功即 break
        RUN->>ADP: await adapter.run()
        alt 预判跳过 (skipReason != 'not_needed'，不构包不发请求)
            ADP-->>RUN: { ok:false, skipped } (记录 skipped[]，继续下一家)
        else 尝试构包与请求
            ADP->>UP: buildRequest + fetch(redirect:'manual') (构包失败则不发请求)
            alt 构包/超时/网络/HTTP!=200/JSON/collect 抛错
                ADP-->>RUN: { ok:false, fail:ProviderFailure }
                RUN->>RUN: failures.push(fail) -> 触发降级，继续下一家
            else HTTP 200 且 collect 正常返回 Vote[] (合法空榜或后筛全空也算成功)
                ADP->>RES: collect(p, s, body, info)
                RES-->>ADP: Vote[]
                ADP-->>RUN: { ok:true, votes }
                RUN->>RUN: used_provider = adapter.name，立即 break 停止后续渠道
            end
        end
    end

    Note over RUN: 未执行的剩余渠道保留 prepare 预判原因(缺配置/日期越界/plan_failed)，其余为 not_needed
    RUN->>RES: fuse(s, votes, providers) (单家结果 score=null，仍执行 max_per_host 与 limit)
    RES-->>RUN: { results, unique_candidates }
    RUN-->>CLI: { ok: used_provider != null, query, rawResponse: JSON }

    alt 无任何渠道成功 (used_provider=null)
        CLI->>CLI: stdout 输出完整状态 JSON，exitCode = 1 (不调用 AI)
    else 任一渠道成功 (首家或降级后某家成功)
        CLI->>CLI: 未启用 --ai 则输出 JSON；启用 --ai 则交 ai/clean.ts 清洗
    end
```

### 3.3 单渠道模式（`--provider <single>`，交集字段 + 原生参数透传）

```mermaid
sequenceDiagram
    autonumber
    participant CLI as index.ts (main)
    participant RUN as search/run.ts (unified)
    participant OptsParser as search/options.ts (parseSearch)
    participant ARG as providers/arguments.ts (parseOptions)
    participant ADP as search/adapters.ts (prepare/run)
    participant PLN as search/plan.ts (plan)
    participant UP as 目标单渠道 API
    participant RES as search/results.ts (collect/fuse)

    CLI->>RUN: unified(providerArgs, getConfig, timeoutMs)
    RUN->>OptsParser: parseSearch(args, getConfig)
    OptsParser->>ARG: parseOptions(args, 'search', stringOptions)
    ARG-->>OptsParser: 分离交集字段与 ...extra (额外原生参数)
    OptsParser->>OptsParser: selection('<single>') -> mode='single', names=[single]
    OptsParser->>OptsParser: 放行 extra (仅 single 模式允许)，校验交集字段
    OptsParser-->>RUN: Search 对象 (含 extra)

    RUN->>ADP: prepare(single, s, getConfig, timeout)
    ADP->>ADP: 读取 PLATYPUS_<SINGLE>_API_KEY (判断 configured)
    ADP->>PLN: plan(single, s)
    PLN->>PLN: dates(single, s.dates) -> Brave/Linkup 越界在 single 模式下直接 throw 预检错误
    PLN->>PLN: 生成 defaults (中级努力/markdown/highlights) 与 params (交集映射)
    PLN->>PLN: 冲突校验：若 Object.hasOwn(params, extraKey) 则 throw 冲突错误
    PLN-->>ADP: Plan { params: { ...defaults, ...params, ...s.extra } }
    Note over PLN: extra 可覆盖 defaults，但不可覆盖交集生成的 params

    alt 预检/冲突抛错 (mode='single')
        ADP-->>CLI: 异常冒泡至 main().catch() -> stderr 输出错误，exitCode = 1 (不输出统一 JSON)
    else 预检通过
        ADP->>ADP: 若 !configured 则记 skipReason='not_configured'
        RUN->>ADP: Promise.all([adapter.run()])
        alt 缺配置跳过 (not_configured，不构包不发请求)
            ADP-->>RUN: AdapterResult { ok:false, skipped }
            RUN-->>CLI: { ok:false, rawResponse: JSON(含 skipped[]) } -> exitCode = 1 (不调 AI)
        else 构包/请求/HTTP/JSON/collect 失败
            ADP->>UP: buildRequest + fetch(redirect:'manual') (构包失败则不发请求)
            ADP-->>RUN: AdapterResult { ok:false, fail:ProviderFailure }
            RUN-->>CLI: { ok:false, rawResponse: JSON(含 failures[]) } -> exitCode = 1 (不调 AI)
        else HTTP 200 且 collect 正常返回 Vote[]
            ADP->>UP: buildRequest(p.params) + fetch(redirect:'manual')
            UP-->>ADP: HTTP 200 JSON (如 Brave 透传 result_filter='news' 时 rows() 读 news.results)
            ADP->>RES: collect(p, s, body, info) (核验域名/路径/标题/URL；摘录截断非拒收；本地日期仅 AnySearch/Parallel上界/You单边/Linkup同日)
            RES-->>ADP: Vote[]
            ADP-->>RUN: AdapterResult { ok:true, votes }
            RUN->>RES: fuse(s, votes, providers) (score=null)
            RES-->>RUN: { results, unique_candidates }
            RUN-->>CLI: { ok:true, rawResponse: JSON(used_provider=null, mode='single') } (启用 --ai 则清洗)
        end
    end
```

### 3.4 旧命令 `search <provider>` 原生模式

```mermaid
sequenceDiagram
    autonumber
    participant CLI as index.ts (main/parseWrapper/nativeSearch)
    participant CFG as config.ts (loadConfig)
    participant PRV as providers/<name>.ts (SearchProvider)
    participant ARG as providers/arguments.ts (parseOptions)
    participant HTTP as requestJson / fetchStrictJson / 自写 fetch
    participant UP as 上游 API
    participant AI as ai/clean.ts + client/openai.ts

    CLI->>CLI: parseWrapper(argv) 识别 command='native', provider='<name>'
    CLI->>CLI: 校验 providers[name] 存在 (含 zhihu/doubao/ollama，不含 jina)
    alt providerArgs == ['--help']
        CLI->>CLI: 直接输出 adapter.help 并退出 0
    end
    CLI->>CFG: loadConfig(envPaths)
    CFG-->>CLI: getConfig
    CLI->>CLI: nativeSearch() 创建 AbortController + setTimeout(providerTimeoutMs)
    CLI->>PRV: adapter.run(providerArgs, getConfig, controller.signal)
    PRV->>ARG: parseOptions(args, queryKey, stringOptions)
    PRV->>PRV: validateOptions() (若该渠道实现了参数白名单/范围校验)

    alt 旧 4 家 (exa/brave/tavily/perplexity) 及 zhihu/doubao/ollama
        PRV->>HTTP: requestJson(url, init)
        HTTP->>UP: fetch(url, init)
        UP-->>HTTP: HTTP 200 原文 (非 200 直接抛含错误正文的 Error；doubao 另校验返回业务结构)
    else 新 5 家 (epochal/parallel/you/tinyfish/linkup)
        PRV->>HTTP: fetchStrictJson(label, request, signal)
        HTTP->>UP: fetch(url, {redirect:'manual'})
        UP-->>HTTP: 仅 200 且合法 JSON 返回 { rawResponse, value, requestId }，非 200 丢弃正文
        PRV->>PRV: 各家独立校验契约 (epochal/tinyfish 验 results；parallel 另验 type==='error'；you 验 results.web；linkup 仅 searchResults 模式验 results 数组)
    else anysearch / keenable (独立实现)
        PRV->>UP: 自写 fetch；anysearch 验 code===0 且不吐正文；keenable 对 429/5xx 最多尝试 3 次 (首次+最多 2 次退避重试，402 立停)
        UP-->>PRV: 校验后的 rawResponse
    end

    PRV-->>CLI: ProviderResponse { query, rawResponse }
    CLI->>CLI: finally clearTimeout(timer)

    alt 未启用 --ai
        CLI->>CLI: stdout 原样输出上游 rawResponse
    else 启用 --ai
        CLI->>AI: cleanResponse(query, rawResponse, prompt, getConfig, aiTimeout)
        AI->>AI: 校验 PLATYPUS_AI_FORMAT=openai，创建独立 AI AbortController (默认 120s)
        AI->>AI: cleanWithOpenAI() -> POST /v1/chat/completions (408/409/429/5xx 最多重试 2 次；流式走 sse.ts)
        alt AI 成功
            AI-->>CLI: 清洗后纯文本 -> stdout
        else AI 失败
            CLI->>AI: saveAIFailure(provider, error, rawResponse) -> 写 /tmp/platypus-error-*.json (0600)
            CLI->>CLI: stdout 打印故障文件路径，exitCode = 1
        end
    end
```

---

## 四、架构优化方向（下一阶段重构蓝图）

> 本节仅作架构分析与重构设计，不改动现行代码。核心目标：**高内聚低耦合、保持并强化适配器模式、建立清晰的 DTO/VO 分层契约**，且所有重构均以不改变外部 CLI 参数与输出 JSON 行为为前提。

### 4.1 高内聚低耦合：当前耦合点清单

1. **渠道知识横向散落（霰弹式修改）**：
   - 新增或调整一个统一搜索渠道，必须同时修改 `index.ts`、`search/options.ts`、`search/plan.ts`、`search/adapters.ts`、`search/results.ts` 以及 `providers/<name>.ts` 共 6 个源码文件。
   - 渠道的默认权重、RRF 系数、脱敏策略、参数映射、响应提取路径、字段映射、本地日期兜底规则分散在 4 个统一层文件中，通过 `switch (name)` 和全局 `Set` 维系，缺少单一事实源（Single Source of Truth）。

2. **职责过重的核心文件**：
   - `src/search/results.ts`（368 行）：同时承担错误体提取（`extractErrorMessage`）、渠道原始响应校验与行抽取（`rows`）、11 家字段映射（`fields`）、日期解析（`utcDay`/`calendarDay`）、本地规则过滤（`reject`）、URL 规范化（`canonical`）、单渠道计票（`collect`）与跨渠道 RRF 融合排序（`fuse`）8 项职责。
   - `src/search/adapters.ts`（318 行）：同时承担请求注册表、脱敏规则（`sanitizeReason`、`REDACT_ERROR_BODY_PROVIDERS`）、网络错误码提取、HTTP 响应读取、执行生命周期管理、失败/跳过分类与统计对象拼装。
   - `src/search/plan.ts`（217 行）：11 家日期映射与 11 家请求参数/默认参数组装全挤在两个巨型 `switch` 中。
   - `src/index.ts`（222 行）：同时负责 CLI 参数解析、渠道注册表、环境变量名映射、超时控制、统一/原生路由及 AI 清洗错误处理。

3. **跨层与隐式耦合**：
   - `search/options.ts` 直接导入 `providers/arguments.ts` 的 `parseOptions`，导致统一层与原生层共用同一套数值隐式转换逻辑（引发 P2-4 单渠道透传纯数字字符串被转 `number` 的隐患）。
   - `search/results.ts` 与 `search/adapters.ts` 各自维护一套脱敏集合：`REDACT_UPSTREAM_ERROR_PROVIDERS`（5 家）与 `REDACT_ERROR_BODY_PROVIDERS`（6 家，多出 `keenable`），而 `anysearch` 又在两处单独写 `if (name === 'anysearch')`，容易出现策略漂移。
   - `adapters.ts` 创建的 `info` 对象被直接传给 `collect()` 与 `fuse()` 原地修改（例如 `fuse()` 在主机超限时直接 `count.accepted--` 并调用 `drop()`），状态变更路径隐蔽。
   - `search/options.ts`、`search/results.ts`、`providers/*.ts` 均从 `providers/safe-http.ts` 或各自模块零散引用工具函数，缺少独立的领域基础层（如 `shared/` 或 `core/`）。

4. **重复逻辑清单**：
   - **HTTP 执行与响应校验现状**：原生层存在 `requestJson()`、`fetchStrictJson()`、`anysearch.ts` 自写 `fetch`、`keenable.ts` 自写 `fetch` 四套传输实现。新 5 家（`epochal`/`parallel`/`you`/`tinyfish`/`linkup`）已共用 `fetchStrictJson()` 的传输与脱敏报错，但**各家响应契约不同，不能合并为统一的顶层 `results` 数组判定**：`epochal` 与 `tinyfish` 校验顶层 `results` 数组，`parallel` 额外识别 `type === 'error'`，`you` 校验 `results.web`，`linkup` 仅在 `searchResults` 模式要求 `results` 为数组；此外 `doubao` 调用旧版 `requestJson()` 后仍需校验业务结构。后续可复用传输与安全报错，但须保留各家独立的响应判定。
   - **分段等待可共享，但退避策略不可强行合并**：`providers/keenable.ts` 与 `ai/client/openai.ts` 均实现了含 `MAX_TIMER_MILLISECONDS` 的分段 `sleep` 等待工具，该底层等待可提取共享；但两套退避策略差异显著——`keenable.ts` 仅对 429/5xx 最多尝试 3 次（首次加最多 2 次重试，402 立停）且回退为 1 秒起指数延迟，`openai.ts` 另有毫秒响应头、重试指令、网络异常重试与随机抖动，须保留各自独立的退避策略、次数与总超时预算。
   - **错误脱敏与 request_id 处理分散**：`safe-http.ts`、`adapters.ts`、`anysearch.ts`、`keenable.ts` 各自格式化 HTTP 状态与 `request_id` 文案；`results.ts` 则主要负责上游业务错误摘要与标识提取（不负责统一拼接 HTTP 状态文案）。
   - **参数与域名/日期校验分散**：正整数校验、非空字符串校验、域名数组校验在 `index.ts`、`ai/clean.ts`、`search/options.ts` 及 **9 家**带 `validateOptions` 的 provider 文件（`anysearch`、`doubao`、`keenable`、`perplexity` 及新 5 家）中反复手写。

### 4.2 适配器模式强化：统一注册表与类型边界建议

保持并强化「原生层 + 统一层」适配器模式，核心改动是将**分散在 `switch` 中的渠道差异收回各渠道描述符模块**，以**全体已注册渠道名（14 家）**为基础建立统一 `ProviderRegistry`：描述符必含原生入口与配置元数据，统一搜索能力作为可选分支。

```ts
// 建议的声明式渠道描述符契约（示意，不改当前代码）
export type RegisteredProvider = UnifiedProvider | 'zhihu' | 'doubao' | 'ollama';

export interface UnifiedCapabilities {
  readonly defaultPriorityWeight: number;    // 默认优先级权重（2 / 1）
  readonly defaultRrfCoefficient: number;    // 默认 RRF 系数（1.5 / 1.0 / 0.8 / 0.5）
  readonly redactHttpErrorBody: boolean;     // 非 200 是否禁止读取错误正文
  readonly redactUpstreamError: boolean;     // HTTP 200 业务错误是否脱敏
  readonly alwaysIncludeRequestId?: boolean; // 如 anysearch 始终带 request_id
  readonly dateSupport: 'both' | 'after_only' | 'both_only' | 'local_only';
}

export interface UnifiedCapability<TPayload extends Record<string, unknown> = Record<string, unknown>> {
  readonly capabilities: UnifiedCapabilities;

  // 1. 规划：将标准化请求 DTO 翻译为该渠道的上游载荷与默认参数（可按渠道逐步收窄 TPayload）
  plan(req: UnifiedSearchRequestDTO): ProviderPlanSpec<TPayload>;

  // 2. 构包：基于渠道载荷构造 [url, RequestInit]（渐进替代宽泛的 Record<string, unknown>）
  buildRequest(params: TPayload, getConfig: GetConfig, signal: AbortSignal): [string, RequestInit];

  // 3. 解析与映射：extractRows 保留外部 unknown 边界；引擎层对每行做对象校验后再交 mapHit
  //    单行无效仅跳过/计入行级丢弃，不得把单行无效升级为整家失败
  extractRows(body: unknown, plan: ProviderPlanSpec<TPayload>): unknown[];
  mapHit(row: Record<string, unknown>, maxSnippetChars: number): NormalizedHitFields;

  // 4. 可选本地日期复核（仅 AnySearch/Parallel 上界/You 单边/Linkup 同日实现）
  checkLocalDate?(publishedAt: string | null, dates: DateWindowVO): 'unknown_date' | 'outside_dates' | undefined;
}

export interface ProviderDescriptor<TPayload extends Record<string, unknown> = Record<string, unknown>> {
  readonly name: RegisteredProvider;         // 覆盖全部 14 家原生已注册渠道（jina 仍未注册）
  readonly native: SearchProvider;           // 必含原生入口：{ help, run }，支撑 list/help/search <p>
  readonly requiredConfig: readonly string[];// 配置元数据（如 ['PLATYPUS_EXA_API_KEY']，供 list 与 precheck 复用）
  readonly unified?: UnifiedCapability<TPayload>; // 可选统一能力分支（zhihu/doubao/ollama 省略）
}
```

**边界与兼容性约束**：
- **两套顺序各自保持**：由具备 `unified` 分支的条目自动推导统一候选名单、默认权重与 RRF 系数，同时**分别保持原生 `list` 顺序与统一 `candidates` 顺序**，不因合并注册表改变现有 CLI 列表或候选遍历顺序。
- **单一注册点与开闭原则（OCP）**：新增渠道只需实现描述符模块并在 `registry.ts` 注册一次，`index.ts`（`list` / `help` / `native`）、`options.ts`、`plan.ts`、`adapters.ts`、`results.ts` 自动生效，消除 6 处手工同步与渠道 `switch`。
- **类型收窄与行校验边界**：外部 HTTP/JSON 输入保留 `unknown`；在 `extractRows(): unknown[]` 与 `mapHit(row: Record<string, unknown>)` 之间须由公共执行器做逐行对象校验，维持“单行无效不导致整家失败”的现行容错语义。`BuildRequest` 可通过泛型 `TPayload` 按渠道逐步收窄。
- **原生与统一参数校验隔离**：各渠道原生 `validateOptions` 针对原生 CLI 契约设计，**不得无条件套用于统一单渠道透传（`extra`）**，避免破坏交集字段映射或透传兼容性。
- **失败分类统一**：各渠道通过 `redactHttpErrorBody` / `redactUpstreamError` 声明脱敏策略，由统一执行器归类错误，避免策略散落与漏脱敏。

### 4.3 DTO / VO 设计建议（分层与校验点）

建议按数据流向划分四层显式只读类型，并在每一层边界完成校验，杜绝 `Record<string, unknown>` 穿透全链路：

| 分层 | 建议类型 | 职责与校验点 |
|---|---|---|
| **1. 请求 DTO** | `CliGlobalOptionsDTO`<br>`UnifiedSearchRequestDTO`<br>`DateWindowVO`<br>`DomainFilterVO` | 在统一搜索解析边界（`options.ts`）将 `mode` 收窄为 `'priority' \| 'fusion' \| 'single'`，把 `after/before` 封装为不可变 `DateWindowVO`（`{ start, end, lower, upper, today }`），把 `include/exclude/site` 封装为校验完互斥性的 `DomainFilterVO`。全局超时可抽取公共校验函数，但**必须保留原有调用时机**：原生 `--help` 先退出，`providerTimeout` 在 `main()` 校验，`aiTimeout` 仅在搜索成功且启用 `--ai` 后于 `cleanResponse()` 中校验（失败走保存原始响应的 `/tmp/platypus-error-*.json` 分支），不得前移改变是否发请求、错误优先级、输出流与落盘行为。 |
| **2. 渠道规划与原始响应 VO** | `ProviderPlanSpec`<br>`RawHttpResponseVO`<br>`RawUpstreamRowVO` | `ProviderPlanSpec` 明确区分 `defaults`、`mappedParams`、`extraParams` 与 `localDateCheck`，使冲突检查和 `time` 审计字段有据可依；`RawHttpResponseVO` 封装 `{ status, headers, headerRequestId, body }`，将网络/状态码/JSON 解析隔离在传输层。 |
| **3. 归一结果与融合 VO** | `NormalizedHitVO`<br>`VoteVO`<br>`FusedResultVO`<br>`UnifiedSearchResponseVO` | 为 `results[]` 元素（`FusedResultVO`）与顶层输出（`UnifiedSearchResponseVO`）建立显式 TypeScript 接口，与 `references/search.md` 契约一一对应；`collect()` 返回纯值 `{ votes, stats }`，`fuse()` 返回 `{ results, unique_candidates, hostDrops }` 避免跨函数原地修改 `info`。其中 `hostDrops` 须严格保持现行统计语义：**主机超限按组内每张票回写对应渠道，取满 `limit` 即停，不扣除仅因最终条数限制而未展示的票**。 |
| **4. 失败与跳过 VO** | `ProviderFailureVO`<br>`ProviderSkipVO`<br>`ProviderStatsVO` | 保持现有清晰的 `FailureKind` / `SkipReason` 联合类型；将 `info` 显式定义为 `ProviderStatsVO`，明确区分为规划期、执行期、融合期三个不可变或受控状态转换。 |

### 4.4 等价重构分步建议（小步可验证，外部行为不变）

以下 4 步均严格限定为**不改变外部行为的等价重构**。每一步完成后均以 `npm run typecheck && npm run lint && npm test && npm run build` 校验，并对照下方 CLI 验收清单比对：

1. **Step 1：提取显式 DTO/VO 类型定义（纯类型重构）**
   - 新增 `src/search/types.ts`，显式声明 `SearchMode`、`UnifiedSearchRequestDTO`、`ProviderPlanSpec`、`ProviderStatsVO`、`FusedResultVO`、`UnifiedSearchResponseVO` 等类型，替换 `ReturnType<typeof ...>` 隐式推导与匿名对象字面量。
2. **Step 2：抽取公共基础工具层（消除重复，保留策略与时机）**
   - 抽取 `src/shared/sleep.ts`（仅共享 `MAX_TIMER_MILLISECONDS` 分段等待工具；**保留** `keenable.ts` 与 `openai.ts` 各自独立的退避策略、重试次数与总超时预算）、`src/shared/validation.ts`（抽取正整数/字符串/日期校验函数，**保留**原生 `--help`、`providerTimeout`、`aiTimeout` 原有调用时机）与 `src/shared/http-error.ts`（统一 HTTP 状态脱敏与 `request_id` 格式化，不合并各渠道独立的业务响应契约判定，也不在此步引入 `tldts` 等新域名判定逻辑）。
3. **Step 3：拆分 `results.ts` 与 `adapters.ts` 的职责边界**
   - 将 `results.ts` 拆分为 `normalize.ts`（响应校验与字段提取）、`filter.ts`（本地规则过滤与 URL 规范化）与 `fuse.ts`（RRF 聚合排序与主机限额），消除 `fuse()` 对 `stats` 的隐式原地修改（主机超限按组内每张票回写对应渠道，取满 `limit` 即停，不扣除仅因条数限制未展示的票）。
4. **Step 4：收敛渠道适配器为声明式 `ProviderDescriptor` + 单一 `registry.ts`**
   - 逐批（先新 5 家，再存量 6 家，再补齐 `zhihu`/`doubao`/`ollama` 原生条目）将 `plan.ts`、`results.ts`、`adapters.ts` 中针对渠道的 `switch` 逻辑迁回各渠道模块，由 `registry.ts` 统一暴露给 `index.ts` 与 `search/`；分别保持原生 `list` 顺序与统一 `candidates` 顺序，维持单行无效容错与 `validateOptions` 隔离。

**CLI 对照验收清单（等价重构前后逐项比对）**：
- 在开始 Step 1 前先固化离线 CLI 对照用例集（覆盖 `list`、原生 `--help`、点名子集、全跳过、单家冲突、日期越界、融合/降级/单家成功与失败、AI 校验与故障路径），每步完成后核对：
  1. **请求次数与载荷**：跳过不构包、构包失败不发请求、实际发出的 URL/Header/Body 与默认参数完全一致。
  2. **退出码与输出流**：退出码（`0`/`1`）、`stdout` 与 `stderr` 分流及预检抛错路径一致。
  3. **AI 故障路径与校验时机**：原生 `--help` 先退出、搜索失败不调用 AI、AI 超时/配置错误仅在搜索成功且启用 `--ai` 后触发并正确落盘 `/tmp/platypus-error-*.json`。
  4. **JSON 契约与字段**：`mode`、`used_provider`、`providers`、`failures`、`skipped`、`results`、`shortfall` 字段名、值与互斥语义一致。
  5. **排序与统计**：RRF 分数、结果排序、`max_per_host` 限额及各渠道计数（`accepted`、`dropped` 等）一致；`elapsed_ms` 耗时与同权随机顺序按合理约束/集合比对。

### 4.5 独立决策事项（可能改变外部行为，不纳入等价重构）

以下事项均会改变对外 CLI 参数、调度行为或渠道支持范围，**不归入上述等价重构**，须待 Zen 单独拍板后再独立立项实现与验收：

- **日期边界开闭区间**：`--after` / `--before` 是否由严格开区间改为含当天闭区间。
- **日期区间简写 `--between`**：是否新增 `--between <start>,<end>` 语法糖。
- **优先级权重 `2/1` 调度语义**：维持当前严格分档（权重 2 全部先于权重 1，同权随机）还是改为加权随机抽签。
- **单渠道透传数字字符串（P2-4）**：是否调整 `parseOptions` 对纯数字字符串自动转 `number` 的行为。
- **参数下推与域名解析变更**：Keenable `site_path` 下推、是否引入 `tldts` 替代现行域名解析等。
- **旧渠道退出**：`ollama` 移除与 `jina` 源码清理评估。
