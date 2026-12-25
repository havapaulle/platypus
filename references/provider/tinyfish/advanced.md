# TinyFish TinySearch API

官方文档:
- https://docs.tinyfish.ai/tinysearch/api/search.md
- https://docs.tinyfish.ai/tinysearch/how-to/date-window.md

- 端点: `GET https://api.search.tinyfish.ai/` (不追加 `/search`)
- 鉴权: `X-API-Key: <PLATYPUS_TINYFISH_API_KEY>`
- 返回结构: `{ query, total_results, page, results: [{ position, site_name, title, url, snippet, date }] }`
- 错误处理: 非 200 不读取错误正文; 仅保留 HTTP 状态码与 `X-Request-Id`.
- 备选定位与限制: 摘要较短, 延迟偏高; 无原生条数参数; 条款含竞品用途限制, 勿送敏感查询.
