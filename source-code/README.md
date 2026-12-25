# Platypus 本机维护源码

本目录保存 TypeScript 源码和构建工具, 仅供本机维护, 不随闭源 skill 发布。运行环境要求 Node.js >=22.21, 使用内置 fetch、util.parseEnv、TextDecoder 和计时器, 无第三方运行时依赖。当前只保留 OpenAI Chat Completions 协议清洗; Gemini 搜索和 Gemini、Anthropic 清洗均已移除。

## 构建与检查

在本 README 所在目录执行:

```bash
npm ci
npm run typecheck
npm run lint
npm run build
```

构建使用 esbuild, 输出单文件 CommonJS ../scripts/platypus.js, 不生成 chunks 或 source maps。产物经过压缩, 构建脚本校验只存在 node: 内置模块导入。npm 和 node_modules 仅用于维护构建, 发布用户直接用 node 执行 JS, 无需安装依赖。

每次修改源码后都必须重新构建, 文档和 JS 一起更新. 本目录中的 src/providers/ 保存十个独立渠道, src/ai/client/openai.ts 实现非流式 JSON 和 SSE 聚合, src/config.ts 保留显式 --env 的文件优先规则. 具体用法和配置见 ../SKILL.md 与 ../references/config.md.

AnySearch adapter 调用固定 `/v1/search` 端点, 支持通用搜索与已发现能力的 tag/params. HTTP 错误不读取或打印正文, JSON 解析错误和 HTTP 200 业务错误也只输出状态与 request_id, 避免网关生成的凭据泄漏. 改动源码或 JS 时保持用户维护的 SKILL.md 不变. 本轮使用真实凭据验证通用搜索及 OpenAI 清洗, 不使用 Mock; 垂直能力和全部错误状态未实际验证.

## 发布范围

发布内容严格限定为 SKILL.md、references/ 和 scripts/platypus.js。本机 .env 必须保留在本机, 不发布 source-code/、node_modules、source maps、备份或错误响应文件, 不创建 .env.example。

可在 skill 根目录运行以下命令生成本地发布包, 不上传到任何平台:

```bash
tar -czf /tmp/platypus-skill.tgz -C .. \
  platypus/SKILL.md platypus/references platypus/scripts/platypus.js
tar -tzf /tmp/platypus-skill.tgz
```

检查归档文件列表后再发布。JS 可以被阅读和分析, 压缩不提供源码保密保证; 发布时不提供 TS 源码和 source maps。
