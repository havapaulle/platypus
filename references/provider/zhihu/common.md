# 知乎直答常用参数

`{skill_path}` 指 `SKILL.md` 所在的 skill 根目录:

```bash
node {skill_path}/scripts/platypus.js search zhihu --query "Node.js 有哪些特点?" --model zhida-fast-1p5
```

- `--query`: 必填问题内容, 映射为一条 `role=user` 消息.
- `--model`: 可选模型. 通常使用`zhida-agent` ；支持 `zhida-fast-1p5` (快速回答), `zhida-thinking-1p5` (深度思考) 和 `zhida-agent` (智能思考), 实际可用模型受租户授权限制.