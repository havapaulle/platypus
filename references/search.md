# 统一网页搜索

以下命令在 skill 根目录运行。`--env .env` 可换成配置路径；只用系统环境变量时省略。先用 `list` 确认已配置项，不代表服务可用。

```bash
node scripts/platypus.js --env .env --search "Node.js fetch" --limit 3
node scripts/platypus.js --env .env --provider all --search "Python tutorial" --max_per_host 1
node scripts/platypus.js --env .env --provider exa,tavily --search "Artemis" --after 2024-12-31 --before 2026-01-01
node scripts/platypus.js --env .env --provider tavily --search "Artemis" --topic news
node scripts/platypus.js --env .env search exa --query "Python tutorial" --numResults 3
```

- **不指定渠道**：按 [优先级](config.md) 逐家尝试，默认第一梯队（Exa、Keenable、Perplexity、Epochal、Parallel）权重 2，其余 6 家权重 1；按权重降序、同权随机决定首选及降级顺序。适配器判定失败就换下一家，包括非 200、连接失败、超时、200 但业务报错、JSON 或响应结构无效。正常空榜或后筛全空仍算成功，不换家。
- **并发融合**：`--provider all` 选择全部 11 家网页渠道（Exa、Keenable、Perplexity、Epochal、Parallel、Brave、Tavily、AnySearch、You.com、TinyFish、Linkup，排除 Zhihu 与 Doubao），单家缺配置、规划或请求失败不影响其余渠道；也可用逗号列出不重复的子集。AnySearch 不拆票。默认主力档 RRF 系数 1.5、Brave/Tavily 1.0、You.com 0.8、AnySearch/TinyFish/Linkup 0.5，可通过 [渠道系数](config.md) 覆盖。优先级和并发都只接受公共字段。
- **显式单家**：`--provider tavily` 等只查这一家。公共字段翻译后合并额外的原生参数，Brave/TinyFish 发 URL 参数，其余发 JSON。不设专属参数白名单，不翻译专属字段，不保证上游接受；名称和限制先查 `provider/<渠道>/common.md` 和 `advanced.md`。布尔、十进制数、null、JSON 数组和对象按类型解析，无值开关为 true。公共字段及全局选项名保留，不能借同名参数绕过公共语义。重复参数和与生成字段同名的参数报错，例如 `--numResults` 与 Exa 的数量映射冲突，即使省略 `--limit` 也一样。仅默认选项（如 Brave `result_filter=web`、Exa `type=auto`/`contents={"highlights":true}`、Keenable `mode=pro`/`snippet_max_length`、Perplexity `search_type=web`、Tavily `search_depth=basic`、AnySearch `format=markdown`、Epochal `include_text=false`/`max_snippet_characters`、Parallel `mode=fast`、You.com `extraction`/`language`、Linkup `depth=standard`/`outputType=searchResults`）可由同名原生值替换，本地限长仍有效。
- **原生命令**（最后一例）保持旧校验、重试与原始输出。需要完整响应、特殊榜型、知乎、豆包或 Ollama 时用它。Jina 暂未注册。统一入口只解析网页结构，Brave 单选 `news` 时读新闻榜；改变返回结构的原生选项可能导致解析失败。

## 公共字段

|参数|规则|
|---|---|
|`--search`|必填非空查询，原样发给各家，不拼运算符。|
|`--limit`|1–50，默认 5，指最终总数而非每家配额。|
|`--include_domains` / `--exclude_domains`|各为 1–20 项主机名 JSON 数组，如 `'["nodejs.org","python.org"]'`。不含协议、端口、路径或通配符。小写、IDNA、去末点，含自身及子域。组内任一命中，排除优先，明显互斥报错。|
|`--snippet_max_chars`|正整数，默认 1000，按 Unicode 码点截断，不补齐。Keenable 在 180–10000 内同步请求该长度。|
|`--after` / `--before`|真实日期 `YYYY-MM-DD`，可单用或合成开区间；见下表。|
|`--title_contains`|非空连续字面串，标题和输入保留 `<T>`、`vector<int>` 等尖括号文本，解 HTML 实体、NFC、合并空白、忽略大小写。缺标题不匹配。|
|`--url_contains`|在有效 HTTP(S) URL 的序列化值中查非空字面串，含查询和片段。主机小写，路径和查询区分大小写，不展开百分号编码。|
|`--site_path`|如 `docs.python.org/3`。精确主机，不含子域。路径区分大小写，去输入末尾斜杠，匹配相等或下一段，不匹配 `/30`；`主机/` 匹配全站。拒绝协议、端口、查询、片段、通配符和点段。|
|`--max_per_host`|正整数，全榜按完整主机限额，不计端口；`www` 和其他子域分别计。|

多条件同时满足。域名和路径始终在本地核验，不追踪跳转。可先用主机缩小候选：单站用 Exa `includeDomains`、Keenable `site`，单站或多站用 Perplexity `search_domain_filter`、Tavily `include_domains`、Epochal `domains`、Parallel `advanced_settings.source_policy.include_domains`（支持 `site_path` 前缀）、You.com `include_domains`（与排除互斥，同存时只下推包含）、TinyFish `include_domains`（逗号串合计 ≤1000 字符）、Linkup `includeDomains`、Brave 自动向 `q` 追加 `site:` 语法（合并长度 ≤400 字符）；Keenable/Epochal/Parallel/TinyFish/Linkup 同时支持下推排除域。不能由输出反推上游只检索了这些站点。

### 时间映射

设 A、B 是用户的 after、before，L=A+1 天，U=B−1 天，D 为本次请求开始时的 UTC 日。溢出或 L>U 拒绝。只传有值的端点，Brave 例外。

|渠道|实际动作|
|---|---|
|Brave|`freshness=LtoU`，缺 L 补 1970-01-01，缺 U 补 D。单边不覆盖更早或未来日期；补后倒置，优先级和并发模式只跳过 Brave，单选 Brave 预检报错。双端不裁剪。|
|Epochal|`published_after` 为 L 的 `T00:00:00Z`，`published_before` 为 U 的 `T23:59:59Z`。|
|Exa|`startPublishedDate` 为 L 的 UTC 零点，`endPublishedDate` 为 U 的 UTC 23:59:59.999。|
|Keenable|`published_after=L`、`published_before=U`。|
|Linkup|`fromDate=L`、`toDate=U`（须晚于 1970-01-01，越界时并发/优先级记 `linkup_date_range` 跳过，单选报错）。同日窗口（L=U）只下推 `toDate=U` 并在本地按 `publishedAt` 精确留 L。|
|Parallel|`after` 下推 `advanced_settings.source_policy.after_date=L`；无原生上界，指定 `--before` 时在本地按 `publish_date` 过滤（缺日期或越界丢弃）。|
|Perplexity|`search_after_date_filter=L`、`search_before_date_filter=B`，转 MM/DD/YYYY。|
|Tavily|`start_date=A`、`end_date=B`，加 `filter_by_published_date=true`。|
|TinyFish|`after_date=L`、`before_date=U`。|
|You.com|双边下推 `freshness=LtoU`；单边（仅 `--after` 或仅 `--before`）无原生开放区间，在本地按 `page_age` 过滤（支持无时区日历日，缺日期或越界丢弃）。|
|AnySearch|仅本地：`published_at` 必须是带时区的有效绝对时间，按 UTC 日比较，缺失、相对时间或越界丢弃。|

原生双边下推的渠道不根据返回日期二次删项；需要本地补齐的渠道（AnySearch、Parallel 上界、You.com 单边、Linkup 同日）会严格本地验日并倍取候选。各家端点是否含当日、时区、发布或修改时间口径可能不同，不保证每篇都在区间内首次发表。

### 排名和输出

每家只请求一次，普通取 `min(limit,10)`，有本地淘汰条件（含主机限额或 AnySearch 的时间筛选）取 `min(2×limit,10)`。实际返回量可能不同。原榜从 1 编号，先验 URL 和逐条条件，再按规范 URL 每家留最靠前的合格票。去重时去普通锚点与明确追踪参数，保留 `#/`、`#!` 路由、疑似签名查询、其他查询顺序、路径大小写和非根尾斜杠，不合并 HTTP 与 HTTPS。展示使用最佳合格原位次的链接、标题和片段。

并发按 `Σ 渠道系数/(60+原位次)` 降序，同分先看最佳原位次，再看规范 URL 字典序。不使用上游分数，不重编号投票。合榜后超主机限额就跳过，取满或耗尽停止。不会追加付费请求。

- `results[]`：`rank`、`score`（单家及优先级为 null）、`url`、`title`、`snippet`、`truncated`、`published_at`（上游日期原值，可能是页面时间）、`providers`、`source_ranks`。缺文本或日期为 null。
- `failures[]`：本次查询中实际失败的渠道列表（无失败时为空数组 `[]`），在并发融合、优先级降级和显式单家三种模式下都会透传。每项含 `provider`（平台名）、`kind`（`http_error` / `timeout` / `network_error` / `invalid_json` / `upstream_error` / `invalid_response` / `request_error`）、`http_status`（无 HTTP 响应时为 null）和 `reason`（安全摘要，不含 API key、请求头或 AnySearch/Keenable 错误正文；AnySearch 仅保留 HTTP 状态/错误码与 `request_id`）。
- `skipped[]`：未发请求即跳过的渠道列表（无跳过时为空数组 `[]`），与 `failures[]` 互斥。每项含 `provider` 和 `reason`（`not_configured`、`not_needed`、`brave_date_range`、`linkup_date_range`、`plan_failed`）。
- `providers` 按渠道列 `status`（ok/failed/skipped）、`http_status`、安全 `reason`（与 `failures[]`/`skipped[]` 一致）、`elapsed_ms`、`time`（公共日期映射或 local）、`coefficient`、`requested`、`received`、`filtered`、`dropped_by_reason`、`duplicates` 和 `accepted`。每条只计首个拒因，主机超限按该 URL 各家票分别计；`accepted` 不扣最终 limit 截断。
- `mode`、优先级模式的 `used_provider`、`unique_candidates`（主机限额前）、`limit`、`shortfall`（缺几条）和 `shortfall_reason`。至少一家成功退出 0（并发部分失败或优先级降级成功时，`results` 正常返回，同时 `failures[]` 保留失败记录）；全部失败或跳过时输出完整状态 JSON 并以非零退出；预检错误写 stderr。`--provider-timeout` 每家独立，默认 30 秒。
- `--ai` 在最终 JSON 上清洗一次，成功输出纯文本，不再是 JSON；无成功渠道不调用 AI。原生命令仍清洗原始响应。配置见 [config.md](config.md)。
