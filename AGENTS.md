# xhs-lixiang 项目规范

个人使用的小红书理想车主写作助手。**无页面、不生图、不打压缩包**。用户给出一个主题或一段话，对话中的 AI 写稿，每篇交付一份可复制的 Markdown 文件。

## 入口与目录

- 创作或改稿先读[创作工作流](workflows/README.md)和[内容规则](workflows/content-rules.md)。按需核对[车型资料](docs/product/li-l6-2025-max-reference.md)。
- [README](README.md) 说明用法，[架构](docs/architecture.md)定义输入和交付格式，[进度](ROADMAP.md)记录验证与待确认事项。
- `scripts/export-note.mjs` 是主入口，`scripts/lib/markdown-note.mjs` 负责排版、渲染、检查和保存。`tests/markdown-note.test.mjs` 在隔离目录验证两种命令模式。
- `data/exports/` 存私人稿件，`data/references/` 存静态参考。私人文件不入 Git。`.tmp/` 仅放临时工作产物，运行时无需该目录。

## 创作与交付

每篇依次写标题、正文与话题、配图提示词。默认 1 个推荐标题、2 个备选标题、1 篇正文、3 至 10 个话题和 6 份独立中文提示词。按用户指定数量调整。优先取景不同的外观全车照。假设和待确认事项放在文末单独一节。

不编造个人经历或未核实的车辆配置。只交付文字，不调用图片模型、不上传素材、不替用户发布。改稿保留用户已确认的内容，另存版本，禁止覆盖旧稿。落盘后执行 `--check`，回读全文再给可点击的绝对路径链接。

## 开发与验证

使用 Node.js 24 标准库和 npm。新工具零第三方依赖，禁止依赖旧代码、网络、凭据或私人素材。开发前读[架构](docs/architecture.md)，相关行为改动同步补充正常、无效输入和失败路径测试。测试输出显式指定隔离目录。

```bash
npm run export:note -- --input draft.json
npm run export:note -- --check path/to/note.md
npm run test:md
```

旧版计划和工作流存放在 `docs/archive/`。`workflows/development.md` 仅记录旧版验收方法。开发和交付按现行架构与[纯 Markdown 交付计划](docs/plans/2026-12-20-markdown-only-goal.md)执行。
