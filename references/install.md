# 运行环境, 安装与发布边界

## 发布用户

只需 Node.js >=22.21 和完整 skill 发布目录. 不需要 SDK, 第三方运行时依赖或 `node_modules`, 也不依赖全局 CLI.

发布目录结构:

```text
platypus/
├── SKILL.md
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

`scripts/platypus.js` 是单文件 CommonJS (CJS) 发布入口, 所需请求, 配置读取与 AI 聚合逻辑由入口自身和 Node 内置能力提供. 将发布目录放入 skill 目录即可, 无需安装依赖或注册全局命令.

`{skill_path}` 指 `SKILL.md` 所在根目录, 执行前替换为实际路径. 可以使用以下命令检查版本, 帮助和配置列表:

```bash
node --version
node {skill_path}/scripts/platypus.js --help
node {skill_path}/scripts/platypus.js list
```

若使用相对的 `scripts/platypus.js`, 必须先相对于 skill 根目录解析它, 不依赖调用时的工作目录. Node 版本不足时先升级 Node; 入口缺失时补齐 skill 发布包, 不从其他全局命令绕过缺失入口.

`list` 只检查配置是否非空, 不验证网络, 凭据权限或搜索结果. 未提供配置文件时使用系统环境变量. 仅在用户选择的文件存在时显式加 `--env <文件>`, 不自动读取 `.env`, 不要求 `.env.example`. 显式指定不存在的文件会报错. 详见 `config.md`.

## 本机源码维护

维护者在 skill 根目录的 `source-code/` 中保留和维护源码, 根据本机维护流程构建单文件 CJS 到 `scripts/platypus.js`. `source-code/` 仅用于本机开发维护, 不是发布用户的运行依赖. 不要求发布用户获取源码或自行构建.

维护者在 `source-code/` 内执行 `npm ci`, `npm run typecheck`, `npm run lint` 和 `npm run build`, 具体发布白名单与归档命令见本机 `source-code/README.md`. npm 仅用于维护构建, 发布用户无需安装依赖. 新入口已从没有源码与 `node_modules` 的临时目录、以其他工作目录运行验证; 本轮真实测试覆盖知乎快速模型和两种 OpenAI 清洗模式.

## 闭源发布清单

发布白名单只有:

- `SKILL.md`.
- `references/**`, 包含 anysearch/brave/doubao/exa/jina/keenable/ollama/perplexity/tavily/zhihu 的 common/advanced 文档.
- `scripts/platypus.js`.

不得发布:

- `source-code/**`, 包括开发配置, 源码与构建中间产物.
- `.env` 和其他含凭据的本机环境配置文件, 无论位于 skill 根目录还是源码目录.
- 任意 `node_modules/**` 或 SDK 安装目录.
- sourcemaps, 包括 `*.map` 和内嵌源码映射; 发布入口不应引用它们.
- 测试产物, 临时诊断文件或备份包.

无需提供 `.env.example`. 用户可直接使用系统环境变量, 配置变量清单以 `config.md` 为准. 构建时不要把任何凭据嵌入 JS. 闭源发布表示不附带维护源码与源码映射, 不表示可执行 JS 能安全保管秘密.
