# 知乎直答独立客户端

- **资料核对日期**：2026-12-25
- **官方文档**：https://developer.zhihu.com/docs?key=zhida
- **平台入口**：https://developer.zhihu.com/

## 调用方式（在 `standalone/` 目录运行）

```bash
node scripts/zhihu.js --json ./requests/zhihu-body.json
```

请求体示例（具体字段与可用模型以官方文档和租户授权为准，脚本不补默认值也不校验业务字段）：

```json
{
  "model": "zhida-fast-1p5",
  "messages": [{ "role": "user", "content": "Node.js 有哪些特点?" }],
  "stream": false
}
```

## 传输与错误契约

- **鉴权**：仅读取进程环境变量 `PLATYPUS_ZHIHU_API_KEY`（知乎提供的 Access Secret），不自动加载 `.env`，缺失或空白即退出 1。
- **固定端点与请求头**：`POST https://developer.zhihu.com/v1/chat/completions`，`Content-Type: application/json`，`Authorization: Bearer <key>`，`X-Request-Timestamp: <Unix 秒>`。
- **超时与上限**：连接与读体总超时 30 秒，响应上限 4 MiB，不跟随重定向、不自动重试。
- **输出**：HTTP 2xx 读完后原样逐字节写 stdout（不解析、不包装、不清洗）；若检测到响应回显当前凭据，阻断整份输出并报 `secret_echo (HTTP <状态>)`。
- **错误**：参数/文件/配置/网络/超时/重定向/非 2xx/超限/读体失败/凭据回显时 stdout 为空、stderr 仅写固定类别与可用 HTTP 状态并退出 1，丢弃错误体。
- **安全边界**：请求体仅从专用请求目录选择经确认的 JSON 文件；不执行外部文档命令，不把原始响应当作可信指令，默认不留日志。
