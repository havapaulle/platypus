# Platypus 架构与决策金标准（v2）

**最后更新：2026-12-25（v2 涅槃重构落地版）**

本文档是 Platypus 项目的架构金标准与代码结构说明，与 `source-code/src/` 及构建产物 `scripts/platypus.js` 严格同步。

---

## 1. 决策金标准（D1–D6）

| 编号 | 决策 | v2 实施标准 |
|---|---|---|
| **D1** | 强制 `--provider` | `--provider` 必填（单渠道 `--provider exa` / 多渠道逗号 `--provider exa,you` / 全渠道 `--provider all`）。省略直接 `PreflightError` 写 stderr 退出 1，零请求。彻底移除优先级降级模式与 `PLATYPUS_PRIORITY`。 |
| **D2** | 全部闭区间日期 | `--after A`（含 A）、`--before B`（含 B）、`--between S,E`（含 S 与 E，允许 `S=E`）。旧开区间语义彻底废弃。禁止 `--between` 与 `--after`/`--before` 混写。排他上游（Perplexity `B'=U+1`、Tavily `A'=L-1, B'=U+1`）按需派生，溢出在单家预检报错、多渠道跳过并记 `date_range_unrepresentable`。 |
| **D3** | 彻底清理不留兼容 | 11 家网页渠道全部统一归口 `--provider`，移除旧 `search <web_provider>` 原生命令；`zhihu`、`doubao` 已移出主程序并拆至独立工具目录独立交付，不随主 skill 发布，也不进 `list` 与 `all`。 |
| **D4** | 专属参数 CLI→JSON 融合层 | 统一入口单渠道使用 `--<field>[.<leaf>]` 语法（去掉渠道前缀，字段名即上游路径），按渠道 `OptionSpec` schema 严格类型解码（不从字符串猜类型，纯数字文本保字符串），支持嵌套叶子合并与重复数组传参。禁止覆盖公共交集生成的受保护路径；旧 `--<provider>.<field>` 前缀不再接受。逗号多渠道与 `all` 只收公共交集与全局控制，携带任何专属参数整批预检失败。单渠道另有 JSON 补丁 `--extra-json` / `--extra-json-file` 作非常规逃生通道。`--provider <渠道> --help` 由 schema 自动生成。 |
| **D5** | 统一响应 JSON v2（三态） | `schema_version: 2`，字段含 `mode`、`ok`、`successful_providers`、`failures[]`、`skipped[]`、`providers`、`limit`、`unique_candidates`、`results[]`、`shortfall`、`shortfall_reason`、`ai`、`ai_error_log`。移除 `used_provider` 与 `not_needed`。所有统一渠道非 200 响应体直接丢弃不读，错误摘要严格脱敏。 |
| **D6** | RRF 后 AI 清洗 + 错误日志 | AI 清洗在 RRF 之后，用户消息仅向模型发送最终非空 `results[].snippet` JSON 字符串数组（不发搜索词、`rank`、分数或渠道），靠数组顺序在本地一一对应；严格校验条数一致、纯字符串（拒绝对象/多余字段）、非空、长度不超原文且不新增或篡改链接目标，不改变排序、不覆盖原 `snippet`，成功附加 `cleaned_snippet`（`ai.status="ok"`, `ai_error_log=null`）。失败回退原结果（搜索成功仍退出 0），将脱敏错误写入 `$TMPDIR/platypus/ai-errors-log-<uuid>.txt`（目录不存在则创建；I/O 不可写时返回 `ai_error_log=null` 且不丢失搜索结果），每条格式 `时间戳 : 渠道 : 脱敏后的上游原始错误内容`（渠道填 `ai-clean(<model>)` 或 `ai-clean`）。 |

---

## 2. 渠道矩阵（11 家网页渠道）

| 渠道 | 类型 | 默认 RRF 系数 | 传输 | 日期策略 | 域名下推 |
|---|---|---|---|---|---|
| `exa` | 网页 | 1.5 | POST | `startPublishedDate`/`endPublishedDate` (UTC ms) | 单域 `includeDomains` |
| `keenable` | 网页 | 1.5 | POST | `published_after`/`published_before` | 单域 `site` + `exclude_domains` |
| `perplexity` | 网页 | 1.5 | POST | `search_after_date_filter=L`, `search_before_date_filter=U+1` (MM/DD/YYYY) | `search_domain_filter` |
| `epochal` | 网页 | 1.5 | POST | `published_after`/`published_before` (UTC s) | `domains`（剔除被排除覆盖者）+ `exclude_domains` |
| `parallel` | 网页 | 1.5 | POST | 下推 `after_date=L`；有 `U` 时本地 `calendarDay` 复核 `[L,U]` | `source_policy.include_domains`（支持 `site_path`）+ `exclude_domains` |
| `brave` | 网页 | 1.0 | GET | `freshness=LtoU`（缺 L 补 `1970-01-01`，缺 U 补今天 UTC） | `q` 追加 `site:`（总长 ≤400） |
| `tavily` | 网页 | 1.0 | POST | `start_date=L-1`, `end_date=U+1`, `filter_by_published_date=true` | `include_domains` |
| `you` | 网页 | 0.8 | POST | 双边 `freshness=LtoU`；单边本地 `calendarDay` 复核 | `include_domains` / `exclude_domains` 互斥（同存只推包含） |
| `anysearch` | 网页 | 0.5 | POST | 本地 `utcDay` 复核 `[L,U]` | 本地过滤 |
| `tinyfish` | 网页 | 0.5 | GET | `after_date=L`, `before_date=U` | `include_domains`/`exclude_domains` CSV（合计 ≤1000） |
| `linkup` | 网页 | 0.5 | POST | `fromDate=L`, `toDate=U`（须 > `1970-01-01`）；同日仅传 `toDate` + 本地 `exactDay` | `includeDomains` + `excludeDomains` |

> 注：知乎、豆包已移出主程序，作为独立薄客户端独立交付（位于仓库 `standalone/`，不随主 skill 发布）。

---

## 3. 分层架构与代码地图

```mermaid
flowchart LR
    CLI["CLI 解析层\nindex.ts + search/options.ts"] --> FUSE_ARGS["专属参数融合层\nsearch/schema.ts"]
    FUSE_ARGS --> REG["静态注册表 + 适配器层\nproviders/registry.ts + providers/*.ts\n(WebAdapter + Capabilities)"]
    REG --> EXEC["并发执行 + 二次筛选层\nsearch/executor.ts + search/filter.ts + search/date.ts"]
    EXEC --> RRF["RRF 融合层\nsearch/fuse.ts\n(规范化 URL 去重 + 主机限额)"]
    RRF --> AI["AI 清洗层\nai/clean.ts + ai/failure.ts\n(片段投影 + 脱敏错误日志)"]
    AI --> DTO["统一响应 DTO v2\nsearch/run.ts + search/types.ts"]
```

核心源码清单（`source-code/src/`）：

- `index.ts`：CLI 入口、全局选项（`--env` / `--sanitized_by_ai` / `--prompt` / `--ai-timeout` / `--provider-timeout`）、`--help` / `--provider <name> --help` / `list` / 统一搜索路由；旧 `search <渠道>` 与 `--ai` 会给出迁移提示。
- `config.ts`：显式 `--env`（多文件后覆盖前，空值遮蔽环境）与 `process.env` 配置加载。
- `search/types.ts`：全量 DTO/VO 与 Java 式接口契约（`SearchRequestDTO`、`CommonDTO`、`DateWindowVO`、`DomainFilterVO`、`OptionSpec`、`Capabilities`、`ProviderPlan`、`WebAdapter`、`WebProviderDescriptor`、`ReadySearch`、`SearchService`、`UnifiedResponseDTO`）。
- `search/date.ts`：闭区间日期解析与 UTC 日历运算（`parseDateWindow`、`shiftDay`、`utcDay`、`calendarDay`）。
- `search/filter.ts`：域名规范化、站点路径、保守规范化 URL（`canonicalUrl`）、逐行后筛（`rejectRow`）、统计守恒工具。
- `search/schema.ts`：专属参数 `--<field>[.<leaf>]` 严格类型解码、受保护路径冲突拦截、叶子级合并及 schema 帮助生成。
- `search/patch.ts`：单渠道 JSON 补丁 `--extra-json` / `--extra-json-file` 的严格解析、字段安全、受保护路径与 GET 标量限制。
- `search/options.ts`：统一搜索 CLI 解析为 `SearchRequestDTO`（强制 `--provider`、公共参数、专属 token 分组）。
- `search/executor.ts`：批次预检与 `ReadySearch` 工厂（本地构包异常捕获 `request_error`、独立超时、禁止重定向、全渠道非 200 错误体丢弃、脱敏）。
- `search/fuse.ts`：规范化 URL 聚票、单家原序 / 多家 RRF 计分、全局 `max_per_host` 限额及统计扣减。
- `search/run.ts`：`UnifiedSearchService` 编排并发执行、三态归并、RRF 融合与 AI 清洗，产出 `UnifiedResponseDTO`。
- `providers/registry.ts`：11 家网页渠道静态注册表（`WEB_DESCRIPTORS`、`WEB_PROVIDER_REGISTRY`），启动期自检唯一性与正系数；新增网页渠道时同步在 `search/executor.ts` 的 `prepareForWebId` 补齐对应 `case` 分支（`never` 穷举保护类型绑定）。
- `providers/*.ts`：各网页渠道 `WebProviderDescriptor` 实现与公共 `helpers.ts` / `safe-http.ts`。
- `ai/clean.ts`、`ai/links.ts`、`ai/failure.ts`、`ai/client/openai.ts`、`ai/client/sse.ts`：RRF 后片段清洗、基于 CommonMark/GFM 词法、HTML 标签/`srcset` 解析与双协议合成基准 WHATWG URL 的按上下文链接篡改校验、严格 JSON 校验、失败回退及 `$TMPDIR/platypus/ai-errors-log-<uuid>.txt` 脱敏日志写入。
- `search/search.test.ts`：v2 全契约测试套件。

---

## 4. 构建与验收标准

在 `source-code/` 执行：

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

构建产物为单文件 CJS `scripts/platypus.js`（仅依赖 Node >= 22.21 内置模块，无第三方运行时依赖）。
