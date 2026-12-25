# AI 清洗与失败排查（v2）

仅在搜索成功且结果存在非空 `snippet` 时进入 AI 清洗。全局选项置于命令前：

```bash
node {skill_path}/scripts/platypus.js --env .env --ai --prompt "保留关键事实" --provider exa,tavily --search "Node.js 22" --limit 5
```

启用 `--ai` 需要配置 `PLATYPUS_AI_FORMAT=openai`、`PLATYPUS_AI_API_KEY`、`PLATYPUS_AI_MODEL`，可选 `PLATYPUS_AI_BASE_URL`、`PLATYPUS_AI_TIMEOUT`、`PLATYPUS_AI_STREAMBLE`。

## 输出与错误日志（D6）

- **统一网页搜索**：AI 清洗在 RRF 之后执行，仅将最终榜单的非空 `snippet` 内容数组发给模型（不发 `rank`、分数或渠道，靠数组顺序本地一一对应），不改变排序，也不覆盖原 `snippet`。
  - 成功：`results[].cleaned_snippet` 写入清洗文本，`ai: { status: "ok", reason: null }`，`ai_error_log: null`。
  - 跳过（未启用 / 无成功渠道 / 空榜 / 无片段 / 输入超 64 KiB）：`ai.status` 为 `"disabled"` 或 `"skipped"`，`ai_error_log: null`。
  - 失败（配置错误、超时、HTTP 错误、输出结构不合法等）：**回退原始结果**（不改变搜索退出码 0），`ai: { status: "failed", reason: "<分类>" }`，并将脱敏错误写入 `$TMPDIR/platypus/ai-errors-log-<uuid>.txt`（目录不存在自动创建），`ai_error_log` 字段返回该日志路径；若日志目录不可写则 `ai_error_log` 为 `null`，仍完整返回原始搜索结果。
- **日志行格式**：
  ```text
  <ISO时间戳> : ai-clean(<模型名>) : <脱敏后的上游原始错误内容>
  ```
  日志写入前会对 API Key、Bearer Token 及常见凭据前缀执行 `[REDACTED]` 脱敏，绝不写入真实密钥。
- **特殊显式渠道（`zhihu`/`doubao`）**：失败时同样写入 `$TMPDIR/platypus/ai-errors-log-<uuid>.txt`，stderr 提示路径，stdout 回退原始响应。

## 常见错误排查

- `ai_config_error`：核对 `PLATYPUS_AI_FORMAT=openai`、`PLATYPUS_AI_API_KEY`、`PLATYPUS_AI_MODEL` 及 `PLATYPUS_AI_TIMEOUT`。
- `ai_upstream_http_error`：检查 `ai_error_log` 中的 HTTP 状态（404 核对 `PLATYPUS_AI_BASE_URL` 路径改写规则；401/403 核对独立 AI Key；429 检查限流）。
- `ai_timeout`：适当增大 `--ai-timeout` 或 `PLATYPUS_AI_TIMEOUT`（默认 120 秒，含最多 2 次自动重试等待）。
- `ai_invalid_output`：模型未返回严格 JSON 字符串数组、条数不匹配、含对象/多余字段、空文本、输出长度超过原片段或新增了原片段中不存在的链接。
- `ai_failed`：网络连接失败等通用错误，详见 `ai_error_log`。
