# AI 清洗与失败排查

仅在上游搜索成功后进入 AI 清洗. 调用入口为 `node {skill_path}/scripts/platypus.js`, `{skill_path}` 是 `SKILL.md` 所在根目录. 全局选项放在 `search` 前:

```bash
node {skill_path}/scripts/platypus.js --ai --prompt "保留与问题相关的事实和来源" search brave --query "Node.js 发布说明" --count 5
```

启用 `--ai` 需要 `PLATYPUS_AI_FORMAT=openai`, `PLATYPUS_AI_API_KEY` 和 `PLATYPUS_AI_MODEL`, 可选 `PLATYPUS_AI_BASE_URL`. 只支持 OpenAI 兼容 Chat Completions 接口, 使用 Node 内置 `fetch`, 不需要 SDK. `--prompt` 仅与 `--ai` 同用, 替换默认清洗要求; 未加 `--ai` 时输出上游原始 JSON.

## 输出与诊断文件

AI 成功后一次性向 stdout 输出纯文本. AI 失败以退出码 1 结束, stdout 提示 `/tmp/platypus-error-<provider>-<本地毫秒时间戳>.json` 路径. 文件包含 `provider`, `error` 和 `rawResponse`; `rawResponse` 是上游原始 JSON 文本字符串, 可能含敏感信息. 只在本机检查, 谨慎清理, 不向用户或公共日志粘贴完整文件, 不暴露凭据.

没有诊断路径但 stderr 报错时, 先检查上游搜索, 配置文件读取或诊断文件写入是否失败. CLI 不自动读取 `.env`; 使用环境变量时省略 `--env`, 使用文件时显式传入存在的路径. 显式路径不存在会报错. 文件空值会遮蔽同名系统配置, 不会回退.

## HTTP 错误与地址

- `404`: 检查 AI BASE_URL 与代理路由. 默认 API 根地址为 `https://api.openai.com/v1`, 最终请求为 `/v1/chat/completions`. 非空自定义 BASE_URL 会将最后一个非空路径段替换为 `v1`, 清除 query/hash, 再追加 `/chat/completions`. 没有路径时直接补 `/v1`. 例如 `https://host/proxy/v2` 最终请求 `https://host/proxy/v1/chat/completions`; 错把 `https://host/v1/chat/completions` 当作 BASE_URL, 则最终请求是 `https://host/v1/chat/v1/chat/completions`, 不是 `https://host/v1/chat/completions`. 完整规则见 `config.md`.
- `401/403`: 核对 AI key, Chat Completions 接口兼容性和模型权限. 不要把搜索提供商 key 与独立的 AI key 混为一谈.
- `429`: 检查配额与限流, 自动重试仍可能失败.
- `400` 或上下文超限: 检查模型和请求兼容性; 原始搜索响应过长时减少提供商结果数量或正文内容, 或选择更大输入上下文的模型.
- 输出为空或响应无效: 检查模型实际返回的回答正文, 以及代理是否保留预期 JSON/SSE 格式. 这些错误不能靠自动重试保证恢复.

## 非流式与流式聚合

默认使用 `fetch` 获取非流式 JSON. `PLATYPUS_AI_STREAMBLE` 保留这一原拼写, 只有字符串 `true` 才启用 `fetch` + SSE. 流式数据在内存中聚合, 全部完成后才一次性输出纯文本, 不向 stdout 输出中间片段或 SSE 帧. 看不到逐字输出是预期行为.

流式错误需检查代理是否正确转发 SSE, 是否提前关闭连接, 以及 AI 超时是否足够. 流式响应已经开始后不自动重试, 以免重复或混合部分回答. 缺少 `[DONE]`、`finish_reason` 或完整事件边界会报错, 消息角色必须为 `assistant`. 模型主动返回 `length` 等结束原因时仍保留原客户端的正文返回行为, 需要自行核对回答是否截断; 传输失败时只输出诊断提示, 不返回已接收的片段.

## 超时与重试边界

AI 对连接错误, HTTP 408/409/429/5xx 最多自动重试 2 次, 含初次请求最多 3 次尝试. 初次请求, 重试及等待共用一个 AI timeout, 默认 120 秒, 超时后不会给重试分配新预算. `--ai-timeout <秒>` 优先于文件或系统中的 `PLATYPUS_AI_TIMEOUT`, 必须为正整数, 不包含上游搜索耗时.

所有非 AI 搜索提供商仍不自动重试. `--provider-timeout <秒>` 默认 30 秒, 覆盖搜索请求与响应正文读取, 只通过 CLI 指定, 与 AI timeout 分别计时. 知乎等模型提供商的上游生成时间也计入 provider timeout, 不是 AI 清洗 timeout.

本轮使用已有真实 AI 配置通过 OpenAI 非流式和流式聚合清洗, 未使用 Mock. 真实服务未触发全部限流与重试分支, 不将这些分支写成已实际验证.

### 非流式, 流式与重试

非流式通过原生 `fetch` 请求 JSON 并提取回答正文. `PLATYPUS_AI_STREAMBLE=true` 时请求 SSE, 在内存中聚合内容, 全部完成后才一次性向 stdout 输出纯文本, 不输出 SSE 帧或增量片段. 两种模式均无需 SDK.

仅 AI 清洗对连接错误, HTTP 408/409/429/5xx 最多自动重试 2 次, 含初次请求最多 3 次尝试. 初次请求, 重试和等待共用 AI timeout, 不会为每次重试重新计时. 流式响应已开始后不自动重试, 以避免重复或部分回答混合. SSE 必须收到结束事件边界、`[DONE]` 和 `finish_reason`, 消息角色必须为 `assistant`; 提前结束会报错. 模型主动返回 `length` 等结束原因时仍保留原客户端的正文返回行为, 不保证模型未被截断. 其他 HTTP 错误, 无效响应或空输出不能靠自动重试保证恢复. 服务端 `x-should-retry` 可以覆盖 HTTP 状态的重试判定, 等待时间优先使用 `retry-after-ms` 或 `Retry-After`, 未指定时指数退避并加入抖动. 除 Keenable 的专属限流/服务端错误重试外, 上游搜索不重试.

此前版本已使用真实凭据验证知乎快速模型请求及两种 OpenAI 清洗模式. AnySearch 与 Keenable 的搜索及 OpenAI 清洗均使用真实凭据验证通过, 未使用 Mock; AnySearch 未验证全部垂直能力, Keenable 未触发 402/429/5xx 分支. 豆包文搜图已用真实凭据验证: DocCount 与 ImageFilter 短边/宽高比筛选实际生效, 未触发错误与限流分支. 本机 `.env` 由用户与维护会话共同维护, 用户维护的 `SKILL.md` 不修改; 旧的 Gemini 配置项不再读取, `PLATYPUS_AI_FORMAT` 的其他协议值会明确报错.
