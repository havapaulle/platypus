# Perplexity Search 常用参数（v2 统一入口）

`{skill_path}` 为 `SKILL.md` 所在目录。配置 `PLATYPUS_PERPLEXITY_API_KEY`（Bearer 鉴权）。使用统一入口 `--provider perplexity --search "..."`，响应为统一 JSON v2（RRF 默认系数 1.5）。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider perplexity --search "latest AI developments" --limit 3 \
  --perplexity.country US --perplexity.search_language_filter en
```

## 公共交集参数（替代原裸字段）

- `--search "关键词"`: 必填搜索词（原 `--query`）。
- `--limit`: 最终结果条数 1–50（替代原 `--max_results`）。
- `--include_domains` / `--exclude_domains`: 域名筛选（包含域名下推 `search_domain_filter`，排除本地复核）。
- `--after` / `--before` / `--between`: 闭区间发布日期（自动转换为 `MM/DD/YYYY` 下推 `search_after_date_filter` / `search_before_date_filter`）。

## Perplexity 专属参数（`--perplexity.<字段>`）

- `--perplexity.search_type <web|fast|people>` [仅单家] 默认 `web`: 搜索类型。
- `--perplexity.country <2位国家代码>` [单家/多渠道]: 2 位 ISO 3166-1 国家代码，如 `US`、`CN`。
- `--perplexity.search_language_filter <2位语言代码>` [单家/多渠道，可重复传参最多 20 项]: 如 `--perplexity.search_language_filter en --perplexity.search_language_filter zh`。
- `--perplexity.search_recency_filter <hour|day|week|month|year>` [仅单家]: 相对时间窗口（不能与公共日期参数混用）。
- `--perplexity.last_updated_after_filter <MM/DD/YYYY>` / `--perplexity.last_updated_before_filter <MM/DD/YYYY>` [仅单家]: 最后更新日期过滤（严格校验真实日历日期）。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider perplexity --help`。
