# Linkup 常用参数（备选渠道）

> **备选渠道**: 质量约 70 分档、额度尚可, 主力不可用时兜底. 统一模式优先级权重 1、RRF 系数 0.5.

`{skill_path}` 指 `SKILL.md` 所在目录. 使用 `PLATYPUS_LINKUP_API_KEY` 配置鉴权, 调用 `POST https://api.linkup.so/v1/search` (`Authorization: Bearer` 头).

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  search linkup --query "Node.js fetch" \
  --depth standard --outputType searchResults --maxResults 5
```

- `--query`: 必填非空字符串, adapter 自动映射为上游 `q`.
- `--depth`: `flash`, `fast`, `standard` (默认, 中级努力), `deep` (10 倍单价, 慎用).
- `--outputType`: `searchResults` (默认), `sourcedAnswer`, `structured`. 统一模式固定使用 `searchResults`.
- `--maxResults`: 1-20 的整数.
- `--includeDomains` / `--excludeDomains`: JSON 字符串数组 (统一模式会同时做本地域名核验, 防上游漏出).
- `--fromDate` / `--toDate`: `YYYY-MM-DD`, 必须晚于 `1970-01-01`, 且 `fromDate` 必须严格早于 `toDate` (同日会报 HTTP 400; 统一模式遇到同日窗口时只下推 `toDate` 并在本地按 `publishedAt` 精确筛选).
