# 知乎 API

官方文档: https://developer.zhihu.com/docs?key=zhida
平台入口: https://developer.zhihu.com/

## 请求约定

固定端点为 `POST https://developer.zhihu.com/v1/chat/completions`, 不提供知乎 BASE_URL 配置.

请求头:

- `Content-Type: application/json`.
- `Authorization: Bearer <PLATYPUS_ZHIHU_API_KEY>`, 变量值为知乎提供的 Access Secret.
- `X-Request-Timestamp: <秒级 Unix 时间戳>`, 使用当前 Unix 秒数, 不是毫秒.

上游接口支持 `model`, `messages` 和 `stream` 字段. 本 adapter 仅暴露 CLI `--query` 和 `--model`, 固定非流式单轮请求:

```json
{
  "model": "zhida-fast-1p5",
  "messages": [{ "role": "user", "content": "问题内容" }],
  "stream": false
}
```

`--query` 必填, 只生成一条用户消息. 不允许直接传 `--messages`, `--stream` 或其他参数, 不接入多轮上下文或上游流式能力.

`model` 支持 `zhida-fast-1p5`, `zhida-thinking-1p5` 和 `zhida-agent`, 实际可用性取决于租户授权. 选择顺序为 CLI `--model` > 非空 `PLATYPUS_ZHIHU_MODEL` > `zhida-fast-1p5`. 文件键优先, 空文件值遮蔽系统模型值后使用默认模型.

## 响应与错误

响应采用 Chat Completions JSON, `choices[].message` 可包含 `role`, `reasoning_content` 和 `content`. adapter 保留上游原始 JSON 文本, 不统一搜索结果结构. 全局 `--ai` 可在成功后用独立的 OpenAI 接口清洗, 不影响知乎上游固定的 `stream=false`.

错误响应可包含 `error.message`, `error.type`, `error.param` 和 `error.code`. HTTP 状态非 200 时沿用公共请求处理, stderr 输出状态与上游响应, 退出码为 1, 不调用 AI 清洗. 上游缺少模型可返回 `missing_required_parameter`; 无效或未授权模型应核对上游错误和租户配置, 不展示密钥或完整敏感诊断.

知乎属于搜索提供商, 其请求及响应正文读取受 `--provider-timeout` 控制, 默认 30 秒, 不自动重试. 深度思考模型耗时较长时可提高该 CLI 值. AI 清洗 timeout 与 AI 重试不适用于知乎上游请求.

调用统一使用 `node {skill_path}/scripts/platypus.js search zhihu --query "问题"`, `{skill_path}` 为 `SKILL.md` 所在根目录. 全局选项放在 `search` 前, 详见 `common.md`.
