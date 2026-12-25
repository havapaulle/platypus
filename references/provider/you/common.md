# You.com 常用参数

`{skill_path}` 指 `SKILL.md` 所在目录. 使用 `PLATYPUS_YOU_API_KEY` 配置鉴权, 调用 `POST https://ydc-index.io/v1/search` (`X-API-Key` 头). 低延迟兜底渠道, 新闻与日期区间表现好.

> 额度提示: 注册/验证赠金为限时一次性额度 (非月度续赠, 按账户到期日核算), 请留意有效期与账期上限.

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  search you --query "个人养老金税收政策" \
  --count 5 --language ZH-HANS --extraction '{"extraction_mode":"highlights"}'
```

- `--query`: 必填非空字符串.
- `--count`: 1-100 的整数 (开启 highlights 时上限 50).
- `--language`: 语言代码, 简体中文建议显式传 `ZH-HANS` (统一模式检测含中文时自动传 `ZH-HANS`).
- `--country`: 国家代码 (如 `CN`, `US`).
- `--freshness`: 双边界日期区间 `YYYY-MM-DDtoYYYY-MM-DD` (支持同日) 或 `day`/`week`/`month`/`year`.
- `--include_domains` / `--exclude_domains`: JSON 字符串数组. **两者互斥, 不能同时传入** (统一模式同时指定时仅下推 `include_domains`, 排除本地执行).
- `--extraction`: JSON 对象, 如 `'{"extraction_mode":"highlights"}'`. 统一模式默认开启 `highlights` (Markdown 高亮摘录).

注意: 统一模式下单边 `--after` 或 `--before` 无原生开放区间, 走本地按 `page_age` 筛选 (部分 `page_age` 无时区, 按原日历日比较).
