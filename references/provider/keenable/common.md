# Keenable 常用参数

`{skill_path}` 指 `SKILL.md` 所在目录. 使用 `PLATYPUS_KEENABLE_API_KEY` 配置鉴权, CLI 不读取 SDK 的 `KEENABLE_API_KEY`. 仅调用 `POST https://api.keenable.ai/v1/search`, 发送 `X-API-Key` 与 `X-Keenable-Title: Platypus`, 不自动切换匿名或付费钱包端点.

```bash
node {skill_path}/scripts/platypus.js --env {skill_path}/.env \
  search keenable --query "Node.js fetch documentation" \
  --site nodejs.org --mode pro --max_results 3 --snippet_max_length 500
```

- `--query`: 必填非空文本, 支持官方搜索运算符, 其余过滤字段使用原生 snake_case 名称.
- `--mode`: `pro` 或 `realtime`. 省略时使用上游默认模式, 通常为 pro.
- `--max_results`: 1-50 的整数, 上游默认 10.
- `--snippet_max_length`: 180-10000 的整数, 控制每条 snippet 的字符数.
- `--site`: 限定一个站点, 支持路径; 多站点可在 query 中使用 site: 与 OR.
- `--exclude_domains`: JSON 字符串数组或 null, 如 '["pinterest.com","quora.com"]'. 最多发送 2000 项, 上游清理后最多 1000 个不同项, 每项不超过 2048 字节. 完整域名清理、公共后缀和拒绝规则以官方接口定义为准.
- `--published_after` / `--published_before`: 发布时间过滤. 支持日期、ISO 8601 时间或相对值, 如 7d. 日期形式的 before 包含当天 UTC 全日.
- `--acquired_after` / `--acquired_before`: 索引时间过滤, 格式同上.
- `--query_time`: 指定过去时点的索引视图, 可能需要账号开通 Time Machine. 可传日期、时间戳、Unix 秒字符串或相对值, 不作为近期过滤.
- `--disable_cards`: true/false, 上游默认 false; true 时用普通网页替代 Keenable 卡片.
- `--safety_mode`: off/moderate/strict, 上游默认 off. moderate/strict 不可与 disable_cards=true 同用, URL 直接抓取或 Time Machine 等限制由上游校验.
- `--session_id`: 最多 128 字符, 用于分组追踪请求.
- `--objective`: 最多 5000 字符的搜索目标说明; 官方说明当前仅校验和记录, 不改变结果或价格. 不发送整段对话或敏感信息.

除 query 外其余字段均可省略, adapter 不补可选默认值. 日期格式、域名的语义规则交由上游校验, 不复制完整服务端 Schema.
