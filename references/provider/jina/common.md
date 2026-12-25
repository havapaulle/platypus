# Jina 常用参数

> 状态：beta，暂时关闭（2026-12-25 Zen 决定：无 key、未实测）。不在 index 注册表里，`search jina` 不可用；adapter 与本文档保留，拿到 key 实测后再恢复注册。

- `--query "关键词"`: 搜索词, 映射为上游 `q`.
- `--num 5`: 结果数量.
- `--type news`: 搜索类型, `web` (网页), `news` (新闻), `images` (图片).
- `--gl US`: 国家或地区, `US` (美国) 或 `CN` (中国).
- `--hl en`: 搜索语言参数.
- `--page 2`: 搜索页码.

调用使用 `node {skill_path}/scripts/platypus.js search jina`, 后接上述参数. `{skill_path}` 是 `SKILL.md` 所在根目录.
