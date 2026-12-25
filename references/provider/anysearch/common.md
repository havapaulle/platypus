# AnySearch 常用参数（v2 统一入口）

`{skill_path}` 为 `SKILL.md` 所在目录。配置 `PLATYPUS_ANYSEARCH_API_KEY`（Bearer 鉴权）。使用统一入口 `--provider anysearch --search "..."`，响应为统一 JSON v2（RRF 默认系数 0.5）。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider anysearch --search "Node.js fetch 官方文档" --limit 5 \
  --anysearch.zone intl --anysearch.language en
```

## 公共交集参数（替代原裸字段）

- `--search "关键词"`: 必填非空搜索词（原 `--query`）。
- `--limit 5`: 最终结果条数 1–50（替代原 `--max_results`；禁止传 `--anysearch.max_results`）。
- `--after` / `--before` / `--between`、`--include_domains` / `--exclude_domains`: 由本地按 `utcDay` 与域名规则筛选。

## AnySearch 专属参数（`--anysearch.<字段>`）

- `--anysearch.zone <cn|intl>` [单家/多渠道]: 检索区域。
- `--anysearch.language <语言代码>` [单家/多渠道]: 如 `zh-CN`、`en-US`。
- `--anysearch.format <json|markdown>` [仅单家] 默认 `markdown`: 返回正文格式。
- `--anysearch.tag <domain.sub_domain>` [仅单家]: 垂直搜索标签（须为合法两段标签）。

## 能力边界说明

- 原 `--params` 任意动态 JSON 对象在 v2 CLI 中**已明确舍弃**（不开放无 schema 的任意 JSON 透传）；仅支持上述已声明的专属字段。
- 所有非 200 响应体直接丢弃不读，请求标识经脱敏后输出。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider anysearch --help`。
