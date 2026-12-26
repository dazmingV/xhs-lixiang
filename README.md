# 理想车主小红书写作助手

**无页面、不生图、不打压缩包。** 每篇笔记只交付一份 Markdown 文件。

## 两步拿到稿件

1. 在对话中说一个主题或贴一段原话。例如「雨后，停车场的水洼里倒映着一辆白色理想 L6。想写一篇手机拍车的小技巧」。
2. 打开返回的 `.md` 文件。挑一个标题，正文和话题可以一起复制到小红书。默认附 6 份取景不同的完整提示词，可分别复制到图片 AI。文末说明无需发布。

改稿会保留旧版。默认保存到 `data/exports/<slug>-YYYYMMDD.md`，同日重名依次追加 `-v2`、`-v3`。

## 本地校验与保存

对话中的 AI 负责写稿。[命令行工具](scripts/export-note.mjs)使用 Node.js 24 标准库处理已经写好的草稿，无需安装依赖或启动服务。

```bash
npm run export:note -- --input draft.json
npm run export:note -- --check path/to/note.md
npm run test:md
```

`--input` 读取[结构化 JSON 草稿](docs/architecture.md)，排版并校验，成功时末行 JSON 返回绝对路径、版本、提示词数量和 SHA-256。可用 `--out-dir` 指定目录，`--help` 查看全部参数。将第二条命令的路径替换为返回的实际路径。

`--check` 只读检查成稿。两种模式默认要求 6 份提示词，指定其他数量时两次都加同样的参数，如 `--prompts 3`。检查失败退出码为 `1`，按 `errors` 修正后重试。

项目只保留写稿与 Markdown 交付流程。详见[创作工作流](workflows/README.md)和[当前进度](ROADMAP.md)。
