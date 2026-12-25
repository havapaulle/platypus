# Epochal Live Search API

官方文档: https://docs.epochal.com/

- 端点: `POST https://api.epochal.com/v1/search`
- 鉴权: `x-api-key: <PLATYPUS_EPOCHAL_API_KEY>`
- 返回结构: `{ request_id, results: [{ title, url, snippet, published_at, domain, language, entity }], entities }`
- 错误处理: 非 200 时不读取或转发上游错误正文, 仅保留 HTTP 状态码与 `X-Request-Id`.
- 已知限制: 首次冷连接可能较慢; 极少数 PDF 标题可能取到页眉; 额度与超额计费以账户控制台为准.
