# Parallel 常用参数（v2 统一入口）

`{skill_path}` 指 `SKILL.md` 所在目录。配置 `PLATYPUS_PARALLEL_API_KEY`（`POST https://api.parallel.ai/v1/search`）。第一梯队主力级渠道（RRF 默认系数 1.5）。

> 费用风险提示：Parallel 为绑卡按量计费账号（超额自动扣费，不设硬停）。省略 `--parallel.mode` 时 CLI 默认锁定 `fast` 档控费；升级 `basic` / `advanced` 仅限单家模式。

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  --provider parallel --search "Node.js fetch" --limit 5 --parallel.mode fast
```

## 公共交集参数（替代原裸字段）

- `--search "关键词"`: 必填非空搜索词（原 `--query`，自动转为 `search_queries: [query]`）。
- `--limit`: 最终结果条数 1–50（自动写入 `advanced_settings.max_results`；禁止传 `--parallel.advanced_settings`）。
- `--include_domains` / `--exclude_domains` / `--site_path`: 自动写入 `advanced_settings.source_policy`（原生支持路径前缀）。
- `--after` / `--before` / `--between`: 闭区间发布日期；下界下推 `source_policy.after_date`，有上界时本地按 `calendarDay` 复核。

## Parallel 专属参数（`--parallel.<字段>`）

- `--parallel.mode <fast|turbo|basic|advanced>` [仅单家] 默认 `fast`: 计费档位。
- `--parallel.objective <文本>` [单家/多渠道]: 检索目标描述。
- `--parallel.max_chars_total <正整数>` [仅单家]: 总摘要字符数上限。

查看实时帮助：`node {skill_path}/scripts/platypus.js --provider parallel --help`。
