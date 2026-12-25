# 豆包搜索文搜图常用参数

`{skill_path}` 为 `SKILL.md` 所在目录. 配置 `PLATYPUS_DOUBAO_API_KEY`, 使用 Bearer 鉴权; 该接口只需要 API Key, 不需要 API Key ID, 因此变量只存 key 本身.

```bash
node {skill_path}/scripts/platypus.js search doubao --query "山东大学" --DocCount 5
```

- `--query`: 必填, 1-100 字符, 超长由上游截断, 不支持多词搜索.
- `--DocCount`: 可选整数, 1-20, 控制返回结果数量.
- `--EnableWaiting`: 可选布尔值, 开启队列模式; 未开启时受账号 QPS 限制.
- `--MaxWaitTime`: 可选毫秒数, 大于 0 且不超过 10000, 队列模式下的最大等待时间.
- `--ImageFilter.ShortEdgePixelMin` / `--ImageFilter.ShortEdgePixelMax`: 可选数字, 图片短边下限和上限; 传入小于或等于 0 时上游不生效.
- `--ImageFilter.AspectRatioMin` / `--ImageFilter.AspectRatioMax`: 可选数字, 宽高比 (height / width) 下限和上限; 传入小于或等于 0 时上游不生效.

带图片筛选的示例:

```bash
node {skill_path}/scripts/platypus.js search doubao \
  --query "山东大学" --DocCount 20 \
  --ImageFilter.ShortEdgePixelMin 512 --ImageFilter.ShortEdgePixelMax 2048 \
  --ImageFilter.AspectRatioMin 1.2 --ImageFilter.AspectRatioMax 2.0
```

当前只接入 Global 版文搜图, `SearchType` 固定为 `image`; 不支持文搜文, 图搜图, ICP 备站过滤, `ImageQuery` 或 `MaxSnippetLength` 等其他字段. 成功时保留上游原始 JSON, 图片结果位于 `Result.Documents[].Snippet` 中 `Type=image` 的条目, 含 `ImageUrl`, 宽高和缩略图地址. 可用全局 `--ai` 清洗.

上游按账号限流, 默认 10 QPS; 每月有 500 次免费额度, 与 Custom 版共用. 错误处理见 `advanced.md`.

本次接入依据用户提供的豆包搜索 Global 版文档. 已用真实凭据验证文搜图: 查询 "山东大学", `DocCount=5`, 短边下限 512 和宽高比 1.2-2.0 均被上游正确执行, 返回 5 条含 `ImageUrl` 的图片结果. 未使用 Mock; 文搜文, 图搜图和错误状态未接入或未实际触发.
