# AnySearch 常用参数

`{skill_path}` 为 `SKILL.md` 所在目录. 配置 `PLATYPUS_ANYSEARCH_API_KEY`, 使用 Bearer 鉴权; CLI 不读取上游示例的 `ANYSEARCH_API_KEY`. 不自动加载 `.env`, 使用配置文件时在 `search` 前显式传入 `--env <文件>`.

通用搜索省略 tag 和 params, 由网关按意图选择数据源, 融合并重排结果:

```bash
node {skill_path}/scripts/platypus.js search anysearch \
  --query "Node.js fetch 官方文档" --max_results 5
```

- `--query`: 必填非空字符串.
- `--max_results`: 可选整数, 范围 1-10. 未传时由上游采用文档默认值 10.
- `--tag`: 可选完整 `domain.sub_domain` 标签. 需先从能力目录或发现响应中获得合法标签.
- `--params`: 可选 JSON 对象, 参数名、必填条件、允许值和默认行为以所选能力定义为准.
- `--zone`: 可选 `cn` 或 `intl`.
- `--language`: 可选非空语言字符串, 如 `zh-CN` 或 `en`.
- `--format`: 可选 `json` 或 `markdown`. Markdown 只改变结果 content, 外层仍为 JSON.
