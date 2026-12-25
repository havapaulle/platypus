# 豆包搜索 Global 版文搜图 API

接口约定依据用户提供的豆包搜索 Global 版文档. 固定端点为 `POST https://open.feedcoopapi.com/search_api/global_search`, 请求头 `Content-Type: application/json` 和 `Authorization: Bearer <PLATYPUS_DOUBAO_API_KEY>`. 鉴权只使用 API Key, API Key ID 不参与签名, 不需要组合存储.

## 请求边界

请求体固定包含 `Query` 和 `SearchType: "image"`. CLI 选项 `DocCount`, `EnableWaiting`, `MaxWaitTime` 原样透传; `ImageFilter.*` 选项组装为嵌套 `ImageFilter` 对象. 未指定的可选字段不补默认值, 由上游使用其文档默认值.

明确不支持的能力: 文搜文 (`SearchType=web`), 图搜图 (`SearchType=visual`, `ImageQuery`), ICP 备站过滤 (`Filter.IcpHostOnly`), `MaxSnippetLength`, `MaxImageCountPerDoc`. adapter 拒绝这些字段, 避免误用其他搜索类型.

`DocCount` 范围 1-20; `MaxWaitTime` 大于 0 且不超过 10000 毫秒; `ImageFilter` 数值传入小于或等于 0 时上游不生效, 下限大于上限时该筛选不生效, 均按上游文档行为透传, 不在客户端额外纠正.

## 响应与错误

成功响应的 `ResponseMetadata` 不含 `Error`, `Result.ErrorCode` 为 0. `Result.Documents` 为结果列表, `Snippet` 中 `Type=image` 的条目包含 `Image.ImageUrl`, `Image.Width`, `Image.Height`, 可选 `Image.Alt` 和各尺寸缩略图地址. `TotalDocCount` 是可返回总数, 不等于实际返回条数. adapter 保留原始 JSON, 不统一结果结构.

失败判定: `ResponseMetadata.Error` 存在, 或 `Result` 为空, 或 `Result.ErrorCode` 非 0. 此时抛出 Code, Message 和 RequestId; 该接口错误正文不含凭据, 可以输出这些字段辅助排查. HTTP 非 200 沿用公共请求处理, stderr 输出状态与上游响应.

上游限流为账号维度默认 10 QPS, Global 版与 Custom 版并发独立; 每月 500 次免费额度优先消耗. 超时沿用 provider 调度层, 默认 30 秒, 可由 `--provider-timeout` 覆盖, 不自动重试.

本轮真实凭据测试通过文搜图, 验证了 DocCount 和 ImageFilter 短边/宽高比筛选的实际生效; 参数校验另做本地检查, 未使用 Mock. 文搜文, 图搜图未接入, HTTP 错误与限流分支未实际触发, 不写成已经验证.
