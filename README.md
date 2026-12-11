# xhs-lixiang

个人使用的小红书理想车主写作助手，目前以图片创作与本地图片记录为主。

## 当前可用状态

- 主工作台包含「图文作品与文案」和「图片创作与历史」两区，单机本地保存，图片不自动叠加水印。
- 文案与图文作品区（G02 + G03）：输入主题与真实感受，调用魔搭文本模型（默认 `Qwen/Qwen3.5-35B-A3B`，可用 `MODELSCOPE_TEXT_MODEL` 覆盖）生成 3 个标题候选、正文、话题与同主题配图方案；支持手动编辑、指定范围自然语言改稿、历史版本一键恢复、复制成稿（不含待确认事实项）、配图方案带入图片创作区（不自动生图）、关联本地已完成图片以及一键导出固定版本 ZIP 包（包含 `note.md`、`image.png`、`image-prompt.md`）。数据原子保存在 `data/notes/<id>/record.json`。
- 图片创作区（G01）：主界面为「画面描述 + 可选参考图 + 生成 1 张图片」，区分未配置与凭据可读取状态；支持精简编辑提示词、横竖画幅 `size` 自动适配（`1280x960` / `960x1280` / `1024x1024`）、在线实拍核对、任务恢复与显式重新生成（复用参考快照）；历史记录折叠区内支持「沿用历史图片另存为新作品」（不调用模型）。
- 工程与端到端验收：38 项隔离测试（含 `test:export`、`test:notes`、`test:creation`）、`typecheck`、`build`、真实 `Qwen/Qwen-Image-Edit`（1280 × 960 无黑边出图）与 `Qwen/Qwen3.5-35B-A3B` 写作／改稿实测、真实 ZIP 下载解包校验及桌面（1280 × 900）／手机（390 × 844）实际渲染截图全部通过（0 报错）。MVP 最终 3 篇用户真实素材样稿采纳判断待用户完成。

图片不自动叠加“AI 生成”文字、角标或水印。沿用历史样图不代表默认白色 L6 的真实编辑效果或发布验收通过。

## 快速开始

运行环境：Node.js 24 与 npm 11。依赖版本由 `package-lock.json` 固定。

```bash
npm ci
npm run setup:matting
npm run dev
```

打开 <http://127.0.0.1:3217>。服务默认只监听本机地址。

`setup:matting` 从 rembg 官方仓库的发布附件下载 U²-Net 小模型到 `data/models/u2netp.onnx` 并校验文件；推理使用本地单线程 WASM，不需要 Python、GPU 或全局依赖。首次安装需要联网。

查看历史和沿用旧图另存无需魔搭凭据，也无需安装抠图模型。只有旧主体分离接口需要 `setup:matting`。要生成新图片，启动时通过服务端环境变量指定现有凭据文件：

```bash
MODELSCOPE_TOKEN_FILE=/absolute/path/to/token.md npm run dev
```

文件须包含唯一的 `ms-` 格式 token；也支持服务端已有的 `MODELSCOPE_API_KEY` 或 `MODELSCOPE_TOKEN`。不要把真实凭据写进源码、命令文本、浏览器或作品记录。本项目未创建或修改 `.env`。

点击“生成 1 张图片”会准备参考并提交单张编辑，参考图片与描述会发送给魔搭，可能消耗额度；未上传时使用匹配的真实参考，找不到合格参考则停止。真实能力尚待验收。沿用历史图片只在本机保存，不发送照片；旧背景换景接口仍仅发送背景文字。不要把限额或免费额度视作固定承诺。

## 验证与生产预览

```bash
npm run typecheck
npm run test:export
npm run test:notes
npm run test:creation
npm run test:images
npm run test:remix
npm run test:reuse
npm run build
npm start
```

开发服务与生产预览默认使用相同端口；启动其中一个之前先停止另一个。

类型检查与构建验证工程状态；隔离测试中的模型响应为 Mock，不代替真实出图与看图验收。

## 数据与配置

每个任务独立保存在本地 `data/works/<id>/`：`record.json` 保存实际提示词、参数和状态，`image.png` 保存结果。换景任务另存 `upload.original`（原始上传字节）、`source.png`（标准化原图）、`mask.png`、`foreground.png` 与 `background.png`。沿用作品另存 PNG 与所需对比／参考图片，`reused.sourceId` 记录来源，`reused.description` 单独记录作品说明，不改写历史实际提示词。记录编号为 UUID；私人数据不入 Git。

照片限制为静态 PNG、JPEG、WebP，12 MB 以内，宽高至少 256 像素、总像素不超过 1600 万；工作图最长边缩至 1600 像素，原始上传字节仍保留。接口按固定文件种类读取，不放到公开静态目录。

当前适合单人、单机本地运行，没有用户认证。不要直接暴露到公网。

主体采用显著区域分离，多车、细天线、玻璃与复杂边缘可能需要重新框选。只保留原拍摄角度，做基础明暗调整和接地阴影，不重建另一视角、不重绘玻璃反射或实现完整物理补光。背景内容仍需人工检查。

`.gitignore` 排除依赖、构建产物、私人数据、临时产物和真实环境配置。当前未创建 `.env` 或模型配置文件。

## 相关文档

- [MVP 三阶段 Goal 开发计划](docs/plans/2026-12-11-mvp-goal-development.md)：G01 图片闭环、G02 文案生成、G03 图文关联与导出；已整理开发文档，未启动本计划后续开发。
- [G01：真实参考图与自然语言图片创作开发方案](docs/plans/2026-12-11-g01-image-creation.md)：已提交文档并继续开发；旧图流转已做本地接口验证，新模型与界面验收仍未完成。
- [2025 款 L6 Max 白色外观、棕色内饰参考资料](docs/product/li-l6-2025-max-reference.md)：已核对的车型信息、真实图片与来源，已进入新参考选择代码；真实生成约束效果尚未验收。
- [项目进度与验证](ROADMAP.md)
- [MVP 产品架构设计](docs/architecture.md)
- [项目协作规范](AGENTS.md)

技术初始化参考 [Next.js 官方安装文档](https://nextjs.org/docs/app/getting-started/installation)。
