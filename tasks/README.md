# Platypus 任务书归档索引

本目录归档了 Platypus 从交集模型设计、实现复核、渠道评估、新渠道接入、文档整理到 v2 涅槃重构全过程的全部 25 份任务书（均按 2026-12-25 演进顺序分组）。

> **报告链接说明**：本机产出报告统一存放于调研目录 `~/workspace/platypus-analysis/`，下表链接使用本机可达的相对路径 `../../platypus-analysis/<文件名>`。同步至公开镜像仓库（如 `docs/research/`）时，须在同步阶段将报告路径转换为镜像内目标路径（如 `../docs/research/<文件名>`）并复查链接可达性。

---

## 1. 交集模型设计

| 时间 | 任务书 | 目的 | 产出报告（本机 `../../platypus-analysis/`） |
|---|---|---|---|
| 2026-12-25 03:41 | [task-astra.md](task-astra.md) | 只读分析 Platypus 现有 10 家渠道的能力交集与「最小交集抽象模型」可行性。 | [report-astra.md](../../platypus-analysis/report-astra.md) |
| 2026-12-25 03:53 | [task-astra-2.md](task-astra-2.md) | 在引入适配器本地二次筛选扩展后，实测并分析 Platypus 的扩展交集能力与参数映射。 | [report-astra-2.md](../../platypus-analysis/report-astra-2.md) |
| 2026-12-25 10:01 | [task-agy-time.md](task-agy-time.md) | 按简化观点复查统一时间筛选（`--after`/`--before`）的设计边界（agy 视角）。 | 无独立成文（原任务书 `task-agy-time.md` 要求的报告文件未找到，仅存运行日志 `agy-time-run.log`，结论并入后续实现与复查） |
| 2026-12-25 10:45 | [task-astra-time.md](task-astra-time.md) | 按简化观点复查各家时间筛选语义与统一开区间映射策略（astra 视角）。 | [report-astra-time.md](../../platypus-analysis/report-astra-time.md) |
| 2026-12-25 10:57 | [task-astra-fields.md](task-astra-fields.md) | 分析除时间/查询/域名外的四项新增交集字段（`title_contains`、`url_contains`、`site_path`、`max_per_host`）抽象方案。 | [report-astra-fields.md](../../platypus-analysis/report-astra-fields.md) |

## 2. 实现与复核

| 时间 | 任务书 | 目的 | 产出报告（本机 `../../platypus-analysis/`） |
|---|---|---|---|
| 2026-12-25 11:19 | [task-astra-impl.md](task-astra-impl.md) | 实现 Platypus 统一搜索交集抽象层的三种调用模式（并发融合、优先级降级、单渠道透传）及四项新字段。 | [report-astra-impl.md](../../platypus-analysis/report-astra-impl.md) |
| 2026-12-25 11:28 | [task-agy-review.md](task-agy-review.md) | 独立复核统一搜索交集抽象层实现，按严重程度列出 P1/P2/P3 问题。 | [report-agy-review.md](../../platypus-analysis/report-agy-review.md) |
| 2026-12-25 11:55 | [task-astra-fix.md](task-astra-fix.md) | 修复首轮复核发现的 P1×2 与 P2-2/P2-3 问题。 | [report-astra-fix.md](../../platypus-analysis/report-astra-fix.md) |
| 2026-12-25 12:01 | [task-agy-review2.md](task-agy-review2.md) | 复核上述四处修复及回归情况（任务书明确排除 P2-1，报告中仍将其列为未修）。 | [report-agy-review2.md](../../platypus-analysis/report-agy-review2.md)（后续 P2-1 关联材料：[explain-p2-1.md](../../platypus-analysis/explain-p2-1.md)、[report-agy-fix-p21.md](../../platypus-analysis/report-agy-fix-p21.md)、[report-astra-accept-p21.md](../../platypus-analysis/report-astra-accept-p21.md)） |
| 2026-12-25 12:30 | [task-agy-fail.md](task-agy-fail.md) | 增强失败信息透传，在统一输出中新增结构化 `failures[]` 与 `skipped[]` 且严格脱敏。 | [report-agy-fail.md](../../platypus-analysis/report-agy-fail.md) / 验收：[report-astra-accept-fail.md](../../platypus-analysis/report-astra-accept-fail.md) |

## 3. 渠道调研

| 时间 | 任务书 | 目的 | 产出报告（本机 `../../platypus-analysis/`） |
|---|---|---|---|
| 2026-12-25 12:46 | [task-free-search-apis.md](task-free-search-apis.md) | 调研排除存量及废弃渠道后仍具免费额度的外部搜索 API 平台（不注册不绑卡）。 | [report-free-search-agy.md](../../platypus-analysis/report-free-search-agy.md)、[report-free-search-astra.md](../../platypus-analysis/report-free-search-astra.md)、[report-free-search-subagent.md](../../platypus-analysis/report-free-search-subagent.md) |

## 4. 质量评估

| 时间 | 任务书 | 目的 | 产出报告（本机 `../../platypus-analysis/`） |
|---|---|---|---|
| 2026-12-25 13:32 | [task-agy-quality.md](task-agy-quality.md) | 实测首批四家候选（TinyFish、Bright Data、LangSearch、Parallel）的搜索质量与接入价值。 | [report-agy-quality.md](../../platypus-analysis/report-agy-quality.md) |
| 2026-12-25 13:52 | [task-agy-quality-existing.md](task-agy-quality-existing.md) | 以相同口径实测已接入八家存量渠道的搜索质量，给出保留/降级/移除画像。 | [report-agy-quality-existing.md](../../platypus-analysis/report-agy-quality-existing.md) |
| 2026-12-25 14:08 | [task-agy-quality-3.md](task-agy-quality-3.md) | 实测第二批三家候选（Linkup、Firecrawl、You.com）的搜索质量与接入结论。 | [report-agy-quality-3.md](../../platypus-analysis/report-agy-quality-3.md) |
| 2026-12-25 14:38 | [task-agy-quality-2.md](task-agy-quality-2.md) | 实测最后两家候选（Valyu、Epochal）的搜索质量并给出接入结论。 | [report-agy-quality-2.md](../../platypus-analysis/report-agy-quality-2.md) |
| 2026-12-25 14:47 | [task-astra-consolidate.md](task-astra-consolidate.md) | 将全部 17 家渠道的调研、可行性与质量评估汇总为单篇决策报告。 | [report-consolidated.md](../../platypus-analysis/report-consolidated.md) |

## 5. 可行性

| 时间 | 任务书 | 目的 | 产出报告（本机 `../../platypus-analysis/`） |
|---|---|---|---|
| 2026-12-25 13:32 | [task-astra-feasibility.md](task-astra-feasibility.md) | 调查首批四家候选（TinyFish、Bright Data、LangSearch、Parallel）的接口、计费、许可与接入可行性。 | [report-astra-feasibility.md](../../platypus-analysis/report-astra-feasibility.md) |
| 2026-12-25 14:08 | [task-astra-feasibility-3.md](task-astra-feasibility-3.md) | 调查第二批三家候选（Linkup、Firecrawl、You.com）的接口、计费、许可与接入可行性。 | [report-astra-feasibility-3.md](../../platypus-analysis/report-astra-feasibility-3.md) |

## 6. 接入与修复

| 时间 | 任务书 | 目的 | 产出报告（本机 `../../platypus-analysis/`） |
|---|---|---|---|
| 2026-12-25 15:06 | [task-agy-integrate-5.md](task-agy-integrate-5.md) | 接入五家新渠道（Epochal、Parallel、You.com、TinyFish、Linkup），落地默认权重/RRF 系数与 Brave 域名下推修复。 | [report-agy-integrate-5.md](../../platypus-analysis/report-agy-integrate-5.md) |
| 2026-12-25 15:13 | [task-astra-review-integrate5.md](task-astra-review-integrate5.md) | 审查五家新渠道接入、权重系数落地与 Brave 修复实现，并实测验证。 | [report-astra-review-integrate5.md](../../platypus-analysis/report-astra-review-integrate5.md) |
| 2026-12-25 15:29 | [task-agy-fix-integrate5.md](task-agy-fix-integrate5.md) | 修复五家接入审查中的 P1 两项（业务错误脱敏、异常路径）与 P2-6。 | [report-agy-fix-integrate5.md](../../platypus-analysis/report-agy-fix-integrate5.md) |
| 2026-12-25 15:29 | [task-astra-rereview-integrate5.md](task-astra-rereview-integrate5.md) | 复审 P1 两项与 P2-6 的修复结果及回归测试。 | [report-astra-rereview-integrate5.md](../../platypus-analysis/report-astra-rereview-integrate5.md) |

## 7. 文档整理

| 时间 | 任务书 | 目的 | 产出报告（本机 `../../platypus-analysis/`） |
|---|---|---|---|
| 2026-12-25 15:46 | [task-agy-docs.md](task-agy-docs.md) | 归档历史任务书至 `tasks/`，编写项目级 `detail.md`（金标准、代码结构、时序图、架构优化方向）并同步文档入口。 | [report-agy-docs.md](../../platypus-analysis/report-agy-docs.md) |
| 2026-12-25 15:46 | [task-astra-review-docs.md](task-astra-review-docs.md) | 复核本轮文档整理产物（`tasks/`、`detail.md`、`SKILL.md` 与 `report-agy-docs.md`）的完整性与准确性。 | [report-astra-review-docs.md](../../platypus-analysis/report-astra-review-docs.md) |


## 8. v2 涅槃重构

| 时间 | 任务书 | 目的 | 产出报告（本机 `../../platypus-analysis/`） |
|---|---|---|---|
| 2026-12-25 18:40 | [task-agy-refactor.md](task-agy-refactor.md) | 按设计文档 `design.md` 与用户最终决策 D1–D6 实施 v2 涅槃重构（删 ollama/jina 与优先级、闭区间日期、强制 `--provider`、专属参数融合、v2 三态响应、RRF 后 AI 清洗与 `ai_error_log`）。 | [report-agy-refactor.md](../../platypus-analysis/report-agy-refactor.md) |
