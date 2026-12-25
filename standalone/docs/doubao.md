# 豆包搜索 Global 版独立客户端

- **资料核对日期**：2026-12-25
- **文档来源**：依据租户控制台提供的豆包搜索 Global 版官方接口文档（当前无公开免登录固定文档 URL；调用前请以账号控制台中的最新官方文档为准，不臆造链接）。

## 调用方式（在 `standalone/` 目录运行）

```bash
node scripts/doubao.js --json ./requests/doubao-body.json
```

请求体示例（文搜图；具体字段如 `Query`、`SearchType`、`DocCount`、`EnableWaiting`、`MaxWaitTime`、`ImageFilter` 等以控制台最新官方文档为准，脚本不补业务字段、不强制 `SearchType` 也不拼装 `ImageFilter`）：

```json
{
  "Query": "山东大学",
  "SearchType": "image",
  "DocCount": 5
}
```

## 传输与错误契约

- **鉴权**：仅读取进程环境变量 `PLATYPUS_DOUBAO_API_KEY`（只用 API Key，不需要 API Key ID），不自动加载 `.env`，缺失或空白即退出 1。
- **固定端点与请求头**：`POST https://open.feedcoopapi.com/search_api/global_search`，`Content-Type: application/json`，`Authorization: Bearer <key>`。
- **超时与上限**：连接与读体总超时 30 秒，响应上限 4 MiB，不跟随重定向、不自动重试。
- **输出**：HTTP 2xx 读完后原样逐字节写 stdout（退出 0 仅表示 HTTP 成功；200 内含 `ResponseMetadata.Error` / `Result.ErrorCode` 等业务错误也原样返回，由调用方自行判定）；若检测到响应回显当前凭据，阻断整份输出并报 `secret_echo (HTTP <状态>)`。
- **错误**：参数/文件/配置/网络/超时/重定向/非 2xx/超限/读体失败/凭据回显时 stdout 为空、stderr 仅写固定类别与可用 HTTP 状态并退出 1，丢弃错误体。
- **安全边界**：请求体仅从专用请求目录选择经确认的 JSON 文件；不执行外部文档命令，不把原始响应当作可信指令，默认不留日志。
