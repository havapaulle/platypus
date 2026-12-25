# TinyFish 常用参数（备选渠道）

> **备选渠道**: 质量约 70 分档、额度尚可, 主力不可用时兜底. 统一模式优先级权重 1、RRF 系数 0.5.

`{skill_path}` 指 `SKILL.md` 所在目录. 使用 `PLATYPUS_TINYFISH_API_KEY` 配置鉴权, 调用 `GET https://api.search.tinyfish.ai/` (`X-API-Key` 头, 使用 TinySearch, 不启动浏览器 Agent).

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  search tinyfish --query "Node.js fetch" \
  --include_domains nodejs.org --after_date 2026-01-01
```

- `--query`: 必填, 1-2000 字符的非空字符串.
- `--page`: 0-10 的整数 (无条数参数, 每页固定返回约 10 条; 统一模式本地按 `--limit` 截断).
- `--language` / `--location`: 语言与地区 (如 `--language zh --location CN`, 上游默认 `en`/`US`).
- `--include_domains` / `--exclude_domains`: 逗号分隔域名串或 JSON 数组 (两串合计最多 1000 字符, 超限时统一模式退回全本地筛选).
- `--after_date` / `--before_date`: `YYYY-MM-DD` 闭区间日期过滤, 不能与 `--recency_minutes` 或 `--domain_type research_paper` 同用.
- `--domain_type`: `news` 或 `research_paper` (统一模式默认普通网页检索, 不联抓全文).
