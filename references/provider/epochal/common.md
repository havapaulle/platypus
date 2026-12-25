# Epochal 常用参数（v2 统一入口）

`{skill_path}` 指 `SKILL.md` 所在目录。配置 `PLATYPUS_EPOCHAL_API_KEY`（`POST https://api.epochal.com/v1/search`）。第一梯队主力渠道（RRF 默认系数 1.5），中文政策、官方一手来源与双边界时间筛选表现突出。

> 注意：额度与超额计费规则尚未公开确认，请关注控制台用量。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider epochal --search "Next.js App Router hydration" \
  --limit 5 --snippet_max_chars 1000 --epochal.include_text false
```

## 公共交集参数（替代原裸字段）

- `--search "关键词"`: 必填非空搜索词（原 `--query`；纯数字文本保持字符串）。
- `--limit`: 最终结果条数 1–50（替代原 `--num_results`）。
- `--snippet_max_chars`: 片段字符上限（1–10000 范围内自动同步下推 `max_snippet_characters`）。
- `--include_domains` / `--exclude_domains`: 下推 `domains`（剔除被排除覆盖者）与 `exclude_domains`。
- `--after` / `--before` / `--between`: 闭区间发布日期（下推 RFC 3339 `published_after` / `published_before`）。

## Epochal 专属参数（`--epochal.<字段>`）

- `--epochal.languages <语言代码>` [单家/多渠道，可重复传参最多 8 项]: 如 `--epochal.languages zh --epochal.languages en`。
- `--epochal.location <地区代码>` [单家/多渠道]: 如 `CN`、`US`。
- `--epochal.categories <news|finance|legal|publications|companies|people|maps>` [单家/多渠道，可重复传参]: 内容分类过滤。
- `--epochal.include_text <true|false>` [仅单家] 默认 `false`: 是否抓取全文。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider epochal --help`。
