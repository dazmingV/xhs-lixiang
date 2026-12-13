# xhs-lixiang 项目规范

## 项目定位

个人使用的小红书理想车主写作助手，支持文案生成、图片生成与图文作品保存、导出。使用 Next.js App Router、React、TypeScript 与 npm。

## 核心目录

- `src/app/`：页面、样式与服务端路由。
- `src/lib/`：图片记录、场景提示词、本地主体分离与合成、魔搭调用和任务存储。
- `scripts/`：本地作品导入、抠图模型安装与校验。
- `docs/`：现行产品与架构文档。
- `workflows/`：项目专属的创作流程、内容规则与开发验收约定。
- `data/`：私人作品目录；图片记录独立保存在 `data/works/<id>/`，不入 Git，不放入公开静态目录。
- `tests/`：使用隔离临时目录的定向接口测试。
- `.tmp/`：按需创建的临时验证产物，不入 Git，运行时不得依赖。

## 文档入口

- `README.md`：当前可用能力与运行方法。
- `ROADMAP.md`：当前进度、待确认事项与验证结果。
- `docs/architecture.md`：MVP 产品范围、技术方案与验收标准。

## 工作流入口

- 创作、改稿或制作图片前，读取 [创作工作流](workflows/README.md) 与 [内容规则](workflows/content-rules.md)。
- 理想汽车活动、实拍选片或优化时，读取[实拍选片、优化与交付工作流](workflows/activity-photos.md)，区分原件、非生成式调整与 AI 重绘。
- 保存或导出对话作品时，按[对话作品入库与交付工作流](workflows/conversation-library.md)准备清单、导入并回读。
- 开发、修复或验证功能前，读取 [开发与验收规则](workflows/development.md)，按需核对架构与当前进度。
- 文档约束当前对话中的 AI，不代表网页自动化、工具自动发现或真实业务验收已完成；不扩大当前任务授权。

## 工程约定

- 使用 npm 与 `package-lock.json`，沿用 App Router 和原生 CSS，按需添加依赖。
- 首版保持单人、单机、本地存储。文案、改稿和图片关联保存在 `data/notes/<id>/`，支持 ZIP 导出。图片创作使用描述与可选参考图，支持历史图片另存，保留旧换景接口与历史读取。
- 抠图模型通过 `npm run setup:matting` 安装至 `data/models/`；使用 `onnxruntime-web` 单线程 WASM，避免本机 x64 环境缺少原生推理二进制。旧背景接口只接收文字；整图编辑准备时向魔搭发送描述和可选上传图缩略图做分析，用户确认后才提交参考图和提示词生图，页面须分别说明。沿用旧图另存不调用模型。
- 背景实际提交提示词与跨平台复刻指令分别记录。生成锁避免重复提交；结果未知不自动重发，继续查询只针对原任务。
- 开发与生产预览默认监听 `127.0.0.1:3217`。
- 页面只呈现真实实现的状态；初始化页面不代表生成能力已经可用。
- `next.config.ts` 关闭框架自动追加 Agent 规则与升级指令，避免启动服务改写本文件。

## 项目红线

- 图片预览与导出不自动叠加“AI 生成”文字、角标或水印。
- 不编造个人用车经历；车辆参数与图片细节须按架构文档核对。
- 不把真实凭据、私人素材或作品写入 Git；模型凭据只由服务端使用。
- 未接入模型时，不以模拟文案、占位图片或接口成功冒充真实生成。

## 常用命令

```bash
npm ci
npm run setup:matting
npm run dev
npm run typecheck
npm run test:import
npm run test:images
npm run test:remix
npm run build
npm start
```

类型检查与构建只验证工程状态。生成能力接入后，必须另行验证真实模型调用、作品保存与导出；视觉变更须实际渲染并读取画面。
