# Epochal 常用参数

`{skill_path}` 指 `SKILL.md` 所在目录. 使用 `PLATYPUS_EPOCHAL_API_KEY` 配置鉴权, 调用 `POST https://api.epochal.com/v1/search` (`x-api-key` 头). 第一梯队主力渠道, 中文政策、官方一手来源与双边界时间筛选表现突出.

> 注意: 额度与超额计费规则尚未公开确认, 请关注控制台用量.

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  search epochal --query "Next.js App Router hydration" \
  --num_results 5 --max_snippet_characters 1000 --include_text false
```

- `--query`: 必填, 1-1000 字符的非空字符串.
- `--num_results`: 1-20 的整数, 默认 10.
- `--domains`: JSON 字符串数组, 限定搜索域名 (与 `--exclude_domains` 合计不超过 200 项).
- `--exclude_domains`: JSON 字符串数组, 排除域名.
- `--languages`: JSON 字符串数组, 最多 8 项 ISO 语言码 (如 `'["zh"]'`).
- `--location`: 国家/地区代码 (如 `CN`, `US`).
- `--published_after` / `--published_before`: RFC 3339 时间戳 (如 `2026-01-01T00:00:00Z`), 双边界原生过滤.
- `--categories`: JSON 字符串数组, 支持 `news`, `finance`, `legal`, `publications`, `companies`, `people`, `maps`.
- `--max_snippet_characters`: 1-10000 的整数, 控制每条 Markdown 摘录字符上限.
- `--include_text`: `true` / `false`, 默认不抓取整页原文.

Epochal 服务端严格校验字段名, 未知字段会直接返回 HTTP 400. 统一模式下默认 `include_text=false` 并按 `--snippet_max_chars` 设置 `max_snippet_characters`.
