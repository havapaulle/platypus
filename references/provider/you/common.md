# You.com 常用参数（v2 统一入口）

`{skill_path}` 指 `SKILL.md` 所在目录。配置 `PLATYPUS_YOU_API_KEY`（`POST https://ydc-index.io/v1/search`）。低延迟兜底渠道（RRF 默认系数 0.8），新闻与双边日期区间表现好。

> 额度提示：注册/验证赠金为限时一次性额度，请留意有效期与账期上限。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider you --search "个人养老金税收政策" --limit 5 \
  --you.language ZH-HANS --you.extraction.extraction_mode highlights
```

## 公共交集参数（替代原裸字段）

- `--search "关键词"`: 必填非空搜索词（原 `--query`）。含汉字查询默认自动传 `language=ZH-HANS`。
- `--limit`: 最终结果条数 1–50（替代原 `--count`）。
- `--after` / `--before` / `--between`: 闭区间日期；双端存在时下推 `freshness=LtoU`，仅单边时本地按 `calendarDay` 复核。
- `--include_domains` / `--exclude_domains`: 两者上游互斥；同存时仅下推 `include_domains`，排除本地执行。

## You.com 专属参数（`--you.<字段>`）

- `--you.country <2位国家代码>` [单家/多渠道]: 如 `CN`、`US`。
- `--you.language <语言代码>` [单家/多渠道]: 简体中文可显式传 `ZH-HANS`。
- `--you.safesearch <off|moderate|strict>` [单家/多渠道]: 安全搜索过滤。
- `--you.extraction.extraction_mode <highlights|full>` [仅单家] 默认 `highlights`: 片段提取模式。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider you --help`。
