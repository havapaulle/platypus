# Brave 常用参数（v2 统一入口）

`{skill_path}` 为 `SKILL.md` 所在目录。配置 `PLATYPUS_BRAVE_API_KEY`（可选 `PLATYPUS_BRAVE_BASE_URL`）。使用统一入口 `--provider brave --search "..."`，响应为统一 JSON v2（RRF 默认系数 1.0）。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider brave --search "Node.js release" --limit 5 \
  --brave.country US --brave.search_lang en
```

## 公共交集参数（替代原裸字段）

- `--search "关键词"`: 搜索词，映射为上游 `q`（原 `--query`）。
- `--limit 5`: 最终结果条数 1–50（替代原 `--count`；禁止传 `--brave.count`）。
- `--after` / `--before` / `--between`: 闭区间日期，映射为 `freshness=YYYY-MM-DDtoYYYY-MM-DD`（替代原 `--freshness`；禁止传 `--brave.freshness`）。
- `--include_domains`: 长度允许时下推为 `site:` 查询并本地复核。

## Brave 专属参数（`--brave.<字段>`）

- `--brave.country <2位国家代码>` [单家/多渠道]: 如 `US`、`CN`。
- `--brave.search_lang <语言代码>` [单家/多渠道]: 如 `en`、`zh-hans`（注意上游拒绝 `zh`/`zh-cn`）。
- `--brave.ui_lang <语言代码>` [单家/多渠道]: 界面语言代码。
- `--brave.safesearch <off|moderate|strict>` [单家/多渠道]: 安全搜索过滤。
- `--brave.result_filter <web|news>` [仅单家] 默认 `web`: 结果区块类型，单家可切换 `news`（暂不支持多类型逗号混写）。
- `--brave.offset <0-9>` [仅单家]: 分页偏移量。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider brave --help`。
