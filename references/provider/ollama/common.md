# Ollama Web Search 常用参数

> 状态：未来将移除，不再适配（2026-12-25 Zen 决定：搜索能力弱）。不进抽象层，新功能不再考虑它；现有路由器命令暂时保留。

- `--query "关键词"`: 搜索词.
- `--max_results 5`: 结果数量, 上游默认 5, 最大 10.

调用使用 `node {skill_path}/scripts/platypus.js search ollama`, 后接上述参数. `{skill_path}` 是 `SKILL.md` 所在根目录.
