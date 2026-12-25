# 运行环境、安装与发布边界

## 发布用户

只需 Node.js >=22.21 和完整 skill 发布目录，无需 SDK、第三方运行时依赖或 `node_modules`。

发布目录结构：

```text
platypus/
├── SKILL.md
├── detail.md
├── references/
│   ├── config.md
│   ├── search.md
│   ├── install.md
│   ├── ai-troubleshooting.md
│   └── provider/
│       └── <provider>/
│           ├── common.md
│           └── advanced.md
└── scripts/
    └── platypus.js
```

`scripts/platypus.js` 是单文件 CommonJS (CJS) 发布入口，使用 Node 内置能力。检查命令：

```bash
node --version
node {skill_path}/scripts/platypus.js --help
node {skill_path}/scripts/platypus.js list
```

## 本机源码维护

维护者在 `source-code/` 中维护 TypeScript 源码，执行：

```bash
cd source-code
npm run typecheck && npm run lint && npm test && npm run build
```

新渠道接入步骤：
1. 在 `source-code/src/providers/<name>.ts` 实现 `WebProviderDescriptor`（或 `SpecialProviderDescriptor`）；
2. 在 `source-code/src/providers/registry.ts` 登记（网页渠道加入 `WEB_DESCRIPTORS` 与 `WEB_PROVIDER_REGISTRY`，特殊渠道加入 `SPECIAL_DESCRIPTORS`）；
3. 若为网页渠道，在 `source-code/src/search/executor.ts` 的 `prepareForWebId` 补齐对应 `case` 分支（编译期 `never` 穷举检查确保 `Name/E/P` 类型绑定；其余 CLI、list、帮助、RRF 默认系数自动由注册表推导）；
4. 补充 `source-code/src/search/search.test.ts` 契约测试与 `references/provider/<name>/{common,advanced}.md`；
5. 重建 `scripts/platypus.js`。

## 闭源发布清单

发布白名单：
- `SKILL.md`
- `detail.md`
- `references/**`（含 13 家渠道：`anysearch`、`brave`、`doubao`、`epochal`、`exa`、`keenable`、`linkup`、`parallel`、`perplexity`、`tavily`、`tinyfish`、`you`、`zhihu`）
- `scripts/platypus.js`

不得发布：`source-code/**`、`tasks/**`、`.env`、`node_modules/**`、`*.map`、测试产物及临时日志文件。
