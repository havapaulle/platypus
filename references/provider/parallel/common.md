# Parallel 常用参数

`{skill_path}` 指 `SKILL.md` 所在目录. 使用 `PLATYPUS_PARALLEL_API_KEY` 配置鉴权, 调用 `POST https://api.parallel.ai/v1/search` (`x-api-key` 头). 第一梯队主力级渠道.

> 费用风险提示: Parallel 为绑卡按量计费账号 (Build 含 $5/月, 超额自动扣费, 不设硬停). 省略 `--mode` 时 CLI 默认锁定 `fast` 档 ($1/千次) 以控费; 切到 `basic` / `advanced` 单价为 $5/千次 (5 倍).

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  search parallel --query "Node.js fetch" \
  --mode fast --advanced_settings '{"max_results":5}'
```

- `--query`: 必填非空字符串, adapter 自动转换为 v1 要求的 `search_queries: [query]`.
- `--mode`: `fast` (默认锁定), `turbo`, `basic`, `advanced`.
- `--objective`: 可选搜索目标说明.
- `--max_chars_total`: 可选正整数, 控制整次响应摘录总字符上限.
- `--advanced_settings`: JSON 对象, 支持 `max_results` (1-20) 与 `source_policy` (`include_domains` 支持域名及路径前缀, `exclude_domains`, `after_date` YYYY-MM-DD).

注意: Parallel 原生仅支持发布日期下界 (`after_date`), 无原生发布日期上界; 统一模式下 `--before` 会通过本地筛选 `publish_date` 实现 (缺失日期项会被过滤).
