# Exa 常用参数（v2 统一入口）

`{skill_path}` 为 `SKILL.md` 所在目录。配置 `PLATYPUS_EXA_API_KEY`（可选 `PLATYPUS_EXA_BASE_URL`）。使用统一入口 `--provider exa --search "..."`，响应为统一 JSON v2。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider exa --search "Node.js fetch" --limit 5 \
  --exa.type auto --exa.contents.highlights true
```

## 公共交集参数（替代原裸字段）

- `--search "关键词"`: 搜索词（原 `--query`）。
- `--limit 5`: 最终结果条数 1–50（替代原 `--numResults`；禁止传 `--exa.numResults`）。
- `--after` / `--before` / `--between`: 闭区间发布日期筛选（替代原 `--startPublishedDate` / `--endPublishedDate`）。
- `--include_domains` / `--exclude_domains`: 域名筛选（单域时下推 `includeDomains`，其余本地复核）。

## Exa 专属参数（`--exa.<字段>`）

- `--exa.type <auto|neural|keyword|fast|deep>` [仅单家] 默认 `auto`: 搜索模式（`deep` 费用较高，仅单家可用）。
- `--exa.category <company|research paper|news|pdf|github|tweet|personal site|linkedin profile|financial report|people>` [单家/多渠道]: 内容分类过滤（含空格值需加引号）。
- `--exa.userLocation <2位国家代码>` [单家/多渠道]: 用户所在国家代码，如 `US`、`CN`（非严格地区过滤）。
- `--exa.useAutoprompt <true|false>` [单家/多渠道]: 是否启用自动查询改写。
- `--exa.contents.highlights <true|false>` [仅单家] 默认 `true`: 是否返回高亮片段。
- `--exa.contents.text <true|false>` [仅单家]: 是否返回正文文本（可能增加费用）。
- `--exa.contents.summary <true|false>` [仅单家]: 是否返回摘要（可能增加费用）。
- `--exa.livecrawl <never|fallback|always|auto>` [仅单家]: 实时抓取策略。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider exa --help`。
