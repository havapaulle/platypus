# Perplexity Search 常用参数

`{skill_path}` 为 `SKILL.md` 所在目录. 配置 `PLATYPUS_PERPLEXITY_API_KEY`, 使用 Bearer 鉴权.

```bash
node {skill_path}/scripts/platypus.js search perplexity --query "latest AI developments" --max_results 3
```

- `--query`: 必填搜索词.
- `--max_results`: 可选整数, 1-50. `web`/`fast` 搜索上限 20, `people` 搜索上限 50; 大于 20 时必须同时指定 `--search_type people`, 否则客户端直接报错.
- `--search_type`: 可选 `web` (默认), `fast` (更低延迟和成本), `people` (人物搜索).
- `--country`: 可选 2 位 ISO 3166-1 国家代码, 如 `US`, `CN`.
- `--search_language_filter`: 可选 JSON 数组, 最多 20 项, 每项为 2 位 ISO 639-1 语言代码, 如 `["en"]`.
- `--search_domain_filter`: 可选 JSON 数组, 最多 20 个域名, 每个不超过 253 字符, 如 `["example.com"]`.
- `--search_recency_filter`: 可选 `hour`, `day`, `week`, `month`, `year`.
- `--search_after_date_filter` / `--search_before_date_filter`: 发布日期过滤, MM/DD/YYYY 格式.
- `--last_updated_after_filter` / `--last_updated_before_filter`: 更新日期过滤, MM/DD/YYYY 格式.
