# Parallel Search v1 API

官方文档:
- https://docs.parallel.ai/api-reference/search/web.md
- https://docs.parallel.ai/search/advanced-search-settings.md
- https://docs.parallel.ai/resources/source-policy.md

- 端点: `POST https://api.parallel.ai/v1/search`
- 鉴权: `x-api-key: <PLATYPUS_PARALLEL_API_KEY>`
- 返回结构: `{ search_id, results: [{ url, title, publish_date, excerpts[] }], warnings, usage }`
- 错误处理: 非 200 不读取错误正文; 200 且 `type: "error"` 判为 `upstream_error`.
- 计费风险: 绑卡账户超额直接扣费; 默认锁 `fast` 档控费，升级档位仅限单家模式显式指定。
