# Tavily 常用参数（v2 统一入口）

`{skill_path}` 为 `SKILL.md` 所在目录。配置 `PLATYPUS_TAVILY_API_KEY`（可选 `PLATYPUS_TAVILY_BASE_URL`）。使用统一入口 `--provider tavily --search "..."`，响应为统一 JSON v2（RRF 默认系数 1.0）。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider tavily --search "Node.js 22 LTS" --limit 5 \
  --tavily.topic news --tavily.days 7
```

## 公共交集参数（替代原裸字段）

- `--search "关键词"`: 搜索词（原 `--query`）。
- `--limit 5`: 最终结果条数 1–50（替代原 `--max_results`；禁止传 `--tavily.max_results`）。
- `--after` / `--before` / `--between`: 闭区间日期，自动派生排他 `start_date`/`end_date` 并开启 `filter_by_published_date=true`（替代原 `--start_date`/`--end_date`）。
- `--include_domains` / `--exclude_domains`: 域名筛选（包含域名下推 `include_domains`，排除本地复核）。

## Tavily 专属参数（`--tavily.<字段>`）

- `--tavily.topic <general|news|finance>` [单家/多渠道] 默认 `general`: 检索主题。
- `--tavily.country <文本>` [单家/多渠道]: 国家/地区优先（如 `"united states"`、`china`）。
- `--tavily.search_depth <basic|advanced>` [仅单家] 默认 `basic`: 检索深度（`advanced` 消耗双倍额度）。
- `--tavily.days <正整数>` [仅单家]: 最近天数，**仅在 `--tavily.topic news` 时有效**，且不能与公共日期参数混用。
- `--tavily.time_range <day|week|month|year|d|w|m|y>` [仅单家]: 相对时间范围，不能与公共日期参数混用。
- `--tavily.include_raw_content <true|false>` [仅单家]: 是否返回原始网页内容。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider tavily --help`。
