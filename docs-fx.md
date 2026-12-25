# F1–F6 问题与解决说明

Platypus v2 涅槃重构验收（2026-12-25）共六类问题，F1/F2 阻断、F3/F4 必修、F5/F6 一般。经七轮修复与复验全部关闭。原始报告在仓库 `docs/research/`。

## F1 日志 I/O 失败抹掉搜索结果（阻断）
- 问题：AI 清洗失败写错误日志时，若日志目录/文件不可写（如 TMPDIR 指向普通文件），异常向上抛，整次搜索结果丢失、退出码非 0。
- 解决：`src/ai/failure.ts` 捕获日志 I/O 异常返回 null；搜索结果照常返回，`ai.status="failed"`、`ai_error_log=null`、退出 0。知乎/豆包特殊渠道同步降级。

## F2 错误出口凭据脱敏缺口（阻断）
- 问题：AI 错误日志与统一失败 DTO 两个出口可能带出凭据——上游错误正文、request_id、短凭据、内嵌 JSON（转义引号、多层 stringify）里的敏感字段、日志 channel 标签都曾漏脱敏。
- 解决：`src/providers/safe-http.ts` 统一脱敏：先结构化敏感字段脱敏、再替换全部已配置密钥值（去掉长度门槛、按长度降序单趟替换）、保护 `[REDACTED]` 占位符不被二次误伤；request_id 校验与脱敏；日志标签固定前缀不遮蔽、动态模型名与错误消息脱敏。非 200 错误体整包丢弃。

## F3 AI 清洗校验不完整（必修，最耗时）
- 问题：清洗模型输出校验不足——多余字段、新增/篡改链接、结构化 error 被吞、`--ai-timeout 0` 分类错误；链接防篡改校验与等价形态死磕七轮：逗号/分号参数、圆括号、引用式链接、撇号、换行、实体编码、相对路径等价、srcset、空目标、协议相对端口、GFM 全角括号、空白边界等，每轮复验挖出新反例（误放行与等价误拒绝）。
- 解决：严格字段校验、多余字段与新增链接整批回退 `ai_invalid_output`；HTTP 200 结构化 error 保留非敏感结构；`AIFailureError` 显式分类。链接校验从正则升级为 marked（CommonMark/GFM 词法）+ WHATWG URL 解析 + 严格实体解码，按渲染上下文（markdown/html-attr/autolink/bare）分别解析，双协议基准判等价；知乎/豆包只提取正文送清洗、剥离元数据。清洗只发 snippet 内容，不发 rank、不发搜索词，靠数组顺序本地对应，不改排序，失败回退原榜。
- 验证：2809 次等价矩阵、1000+ 属性测试、JSON/SSE 双协议端到端反例全拦截、等价全放行。

## F4 渠道手册旧命令残留（必修）
- 问题：11 家 references 手册仍写旧原生命令，删旧入口前能力覆盖未证实（如 Exa type deep/userLocation/category people 未在新语法出现）；发布白名单与死链。
- 解决：手册全改 v2 语法（`--provider` + `--渠道.字段`），补齐专属参数与能力边界（AnySearch/Linkup），install.md 白名单更新，旧文档残留零命中，白名单内相对链接零死链。

## F5 专属参数校验与失败分类（一般）
- 问题：Tavily 非 news 模式 days 参数未拦截、Perplexity 日期未验真实日历、非法 Base URL 分类不一致；Exa `type` 多渠道可付费升档。
- 解决：预检拦截、真实日历校验、构包阶段统一归 `request_error`（http_status=null）；`exa.type` 收紧为仅单渠道。

## F6 分层类型与不可变性弱于设计（一般）
- 问题：渠道 ID/载荷类型可跨渠道误传（同形 Tavily/Perplexity 尤甚）、Stats 可变、合并辅助函数类型缺口。
- 解决：注册表推导 `WebId/SpecialId`、品牌化 `ProviderExtra<Name,Fields>` 与 `ProviderPlan<Name,P>`、`mergeProviderParams` 用 `NoInfer` 阻断联合推断、穷举分发 `prepareForWebId`；Stats 冻结不可变快照、深度冻结 time。11×11 类型矩阵探针：同渠道全过、跨渠道 110/110 编译报错。
