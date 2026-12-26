# Goal 执行方案：纯 Markdown 交付重构（无页面、不生图、不打压缩包）

**日期**：2026-12-20
**状态**：Checkpoint 1 至 3 已执行。用户已选择 A，私人文件摘要及用户真实体验未验证。
**代码基线**：`8b6e608`（注意：当前工作区包含未提交的 G06-A 至 G06-E 改动，执行清理前必须遵守强制确认红线）

## 核心定位变更

新产品定位：**无页面、不生图、不打压缩包**的极简小红书理想车主写作助手。

唯一主流程：`用户给出一个主题或一段话 -> AI 生成标题、正文（含话题）与配图提示词 -> 落盘为单份 UTF-8 Markdown 文件（data/exports/<slug>-YYYYMMDD.md，同名自动递增 -v2 / -v3）并交付文件路径`。

停用范围：

- 不再需要 Next.js 网页工作台与本地 HTTP 服务（`127.0.0.1:3217`）。
- 不再需要程序调用图片生成模型（含魔搭生图、网页上传编辑与默认自动生图）。
- 不再需要本地抠图（U²-Net / `onnxruntime-web`）与本地修图流水线（Sharp）。
- 不再需要 ZIP 压缩包导出，也不再需要 `data/notes/`、`data/works/`、`data/photos/`、`data/deliveries/`、`data/publications/` 工作台入库流程。

保留参考：

- 保留 `docs/product/li-l6-2025-max-reference.md` 与 `data/references/` 作为核对车型细节的静态依据。
- 保留 `data/` 下全部已有私人文件，严禁删改任何既有用户产出。

## 核心产物契约：单份 Markdown 规范

文件命名与路径：

- 落盘路径：`data/exports/<slug>-YYYYMMDD.md`（UTF-8 编码，无 BOM，LF 换行）。
- `<slug>` 仅允许小写英文字母、数字和连字符（`/^[a-z0-9]+(?:-[a-z0-9]+)*$/`），最长 80 字符。
- 同日同名已存在时，自动依次追加 `-v2`、`-v3`……绝不覆盖旧稿。

固定三节结构（外加文末可选隔离说明）：

~~~~markdown
# <简短文档标题>

## 标题

- **推荐标题**：<自然、克制的推荐标题>
- **备选标题**：<备选标题 1>
- **备选标题**：<备选标题 2>

## 正文与话题

<可直接复制的小红书正文分段，严守用户真实经历，不编造温度数字、里程、能耗、费用、行程或未提及配置。>

#话题1 #话题2 #话题3

## 配图提示词

### 图 1（封面 · <机位与景别>）

```text
<独立、完整的中文提示词：写全主体车型、外观／内饰细节、场景、构图、光线、风格、保留项、避免项与参考图约束意图。不写「同上」，不写比例数字（如 3:4）或百分比，不写本机绝对路径。>
```

- **建议参数**：比例 `3:4` 竖幅｜风格：真实车主手机随拍、自然曝光
- **建议手动上传参考图**：<参考图文件名与用途，如有；无参考时写「纯文字创作，无参考图」>

---

## 说明与假设

<可选：车型默认假设、待确认项或使用提醒，绝不混入可复制正文。>
~~~~

写作与配图提示词约束：

- 默认 3 个标题（1 推荐 + 2 备选；允许 1 至 5 个）、1 篇正文与 3 至 10 个话题、6 份彼此独立且取景不同的完整中文配图提示词（用户指定数量时按本次数量）。
- 配图优先安排外观全车照，让车辆在缩略图里清晰醒目；用户指定内饰或主题确需展示车内时，安排能看清主体的中近景。
- 中文排版要求：全角中文标点、中英文与数字之间加半角空格、破折号统一使用半角双连字符 `--`（不得出现全角破折号 `U+2014` 双连字符），代码块与 `#话题` 内部保持原样。

---

## 一、目标（3 个串行检查点）

### Checkpoint 1（G-MD-01）：零依赖纯 Node Markdown 校验与落盘工具

仅使用 Node.js 24 标准库（`node:fs/promises`、`node:path`、`node:crypto`），不引入任何第三方依赖，不依赖 Next.js / React / Sharp / ONNX。

1. 新建 `scripts/lib/markdown-note.mjs`：
   - 移植并增强 `src/lib/note-typography.ts` 的确定性中文排版函数：`normalizeNoteMarkdown(markdown)` 与 `normalizeTextTypography(text)`。必须跳过 fenced 代码块（` ``` ` 内原文不动）、跳过行内代码与 `#话题` 内部空格、将全角破折号（两个 `U+2014`）统一替换为 ` -- `。
   - 实现 `renderNoteMarkdown(draft)`：接收结构化 JSON 草稿（`slug`、`date?`、`docTitle`、`titles`、`selectedTitleIndex?`、`body`、`topics`、`prompts`、`assumptions?`），渲染为符合「核心产物契约」的 UTF-8 Markdown。
   - 实现 `validateNoteMarkdown(markdown, { expectedPrompts = 6 })`：返回 `{ ok: boolean, errors: string[], warnings: string[], stats: { titleCount, bodyChars, topicCount, promptCount } }`，严格校验：
     - 依次包含 `## 标题`、`## 正文与话题`、`## 配图提示词` 三节；
     - `## 标题` 含 1 至 5 条非空标题；
     - `## 正文与话题` 正文非空、不含全角破折号（两个 `U+2014`）、无 `CLARIFICATION` / `说明与假设` 混入正文；
     - `## 配图提示词` 下的独立 `text`（或无语言标签）fenced 代码块数量等于 `expectedPrompts`（允许用户通过参数覆盖为 1 至 12）；
     - 每个提示词代码块内非空，且**禁止**包含：`同上`、`见图`（如引用上一张生成结果）、比例数字（正则 `/\b\d+:\d+\b/` 如 `3:4`）、百分比（正则 `/\d+(?:\.\d+)?%/` 如 `80%`）、本机绝对路径（如 `/Users/`、`C:\\`、`file://`）。
   - 实现 `saveNoteMarkdown({ slug, date, markdown, exportsDir })`：
     - 校验 `slug` 合法（防路径穿越、拒绝中文/大写/斜杠/`..`）；
     - 校验 `exportsDir` 与其父级非软链接（`lstat`）；
     - 生成 `YYYYMMDD`（未传则取本机当天），若 `<slug>-YYYYMMDD.md` 已存在则依次尝试 `-v2`、`-v3`……，绝不覆盖旧文件；
     - 先写同目录唯一临时文件 `.tmp-<random>.md`（`flag: "wx"`），fsync/写入完成后 `rename` 至目标文件（若并发冲突自动顺延下一版本号），最后回读核对字节与 SHA-256 完全一致。
2. 新建 `scripts/export-note.mjs` CLI（两种模式）：
   - `--input <draft.json> [--out-dir data/exports] [--prompts 6]`：读取 JSON 草稿，渲染并做排版兜底，执行合规校验（校验失败时不落盘、非零退出并输出错误详情 JSON），校验通过后原子落盘，末行输出 JSON：`{ "ok": true, "path": "<abs>", "version": 1, "promptCount": 6, "sha256": "<hex>" }`。
   - `--check <path/to/note.md> [--prompts 6]`：校验对话直接生成的任意 `.md` 成稿，末行输出 JSON 检查报告；若 `ok: false` 则以退出码 `1` 退出并指出具体问题与行号／段落。
3. 在 `package.json` 保留现有脚本不破坏的前提下，新增：
   - `"export:note": "node scripts/export-note.mjs"`
   - `"test:md": "node --test tests/markdown-note.test.mjs"`

### Checkpoint 2（G-MD-02）：项目规范与工作流文档全面收口

重写或同步以下现行真源文档，完全围绕「主题或一段话 -> 单份含标题、正文与配图提示词的 `.md` 文档」，清除对网页页面、生图调用、ZIP 导出与工作台入库的现行依赖：

- `AGENTS.md`：更新项目定位、核心目录、工程约定、红线与常用命令（主入口变为 `npm run export:note` 与 `npm run test:md`），明确「无页面、不生图、不打压缩包」。
- `README.md`：简洁说明 2 步用法（给主题/一段话 -> 得到 `.md` 文档）与 CLI `--input` / `--check` 校验用法。
- `docs/architecture.md`：收口为 V2 无页面极简架构（输入 -> 生成 -> 校验 -> 落盘 `.md` -> 用户自行复制到图片 AI 与小红书）。
- `workflows/README.md`：精简为「接收主题或一段话 -> 生成标题/正文/话题/6 份独立提示词 -> 落盘并跑 `--check` 校验 -> 回读并交付 `.md` 文件链接」。明确不再默认或提示网页魔搭生图与入库工作台。
- `workflows/content-rules.md`：保留真实性红线、车型核对规则、提示词独立完整规则与中文排版规则，移除旧「主体换景／网页生成记录／魔搭请求」约束。
- `ROADMAP.md`：如实记录产品方向切换为纯 Markdown 交付，保留旧历史简要结论并指向新 Goal。

严禁修改 `docs/product/li-l6-2025-max-reference.md` 与 `data/` 下任何文件。

### Checkpoint 3（G-MD-03）：旧 Web / 生图 / ZIP 代码与旧计划的清理／归档（强制确认门禁）

**强制红线暂停点**：当前工作区有未提交的 G06 代码改动，且删除文件／目录属于强制确认红线。Codex 完成 Checkpoint 1 和 2 并通过 `npm run test:md` 后，**必须停下**，向用户汇报以下三类清单并等待用户明确选择「执行清理」或「暂保留旧代码仅停用」，未经单独确认不得删除或移动任何已有文件：

- **建议删除（仅在用户确认后执行）**：
  - `src/app/`（所有页面、样式与 API 路由）
  - `src/lib/`（旧 Web / 魔搭 / 抠图 / 修图 / ZIP / 发布登记服务；排版逻辑已移植到 `scripts/lib/markdown-note.mjs`）
  - `next.config.ts`、`tsconfig.json`、`scripts/setup-matting.mjs`、`scripts/import-work.mjs`
  - 旧 Web / 图片 / 工作台测试：`tests/image-creation.test.mjs`、`tests/image-records.test.mjs`、`tests/image-reuse.test.mjs`、`tests/import-work.test.mjs`、`tests/note-export.test.mjs`、`tests/notes.test.mjs`、`tests/note-delivery.test.mjs`、`tests/activity-preflight.test.mjs`、`tests/publications.test.mjs`、`tests/photos.test.mjs`、`tests/photo-review.test.mjs`、`tests/photo-scenes.mjs`、`tests/photo-versions.test.mjs`、`tests/prompt-set.test.mjs`、`tests/scene-remix.test.mjs`
  - 精简 `package.json`（移除 `next`、`react`、`react-dom`、`sharp`、`onnxruntime-web`、`typescript` 与 `@types/*`，仅留 `"export:note"` 与 `"test:md"`，回归零第三方运行时依赖的纯 Node 仓库）并同步更新 `package-lock.json`
- **建议归档至 `docs/archive/`（仅在用户确认后移动）**：
  - 旧阶段计划：`docs/plans/2026-12-11-*.md` 至 `docs/plans/2026-12-20-g06-d-to-f-design.md`
  - 旧工作流：`workflows/conversation-library.md`、`workflows/activity-photos.md`
- **严禁删除（永久保留）**：
  - `data/` 全部私人目录（`data/exports/`、`data/references/`、`data/works/`、`data/notes/`、`data/photos/` 等）
  - `docs/product/li-l6-2025-max-reference.md`
  - `scripts/export-note.mjs`、`scripts/lib/markdown-note.mjs`、`tests/markdown-note.test.mjs`
  - Checkpoint 2 更新后的现行真源文档与本 Goal 文件

如用户选择「暂保留旧代码」，则跳过本步文件删除／归档，仅确保 `AGENTS.md` / `README.md` 清楚标注旧代码已停用、主入口为 `scripts/export-note.mjs`。

---

## 二、边界与红线

- 不新建或修改任何网页页面、API 路由或本地 HTTP 服务。
- 不调用任何图片生成模型、付费文本模型或外部网络接口；`tests/markdown-note.test.mjs` 外部请求为 `0`。
- 不实现或新增任何 ZIP 压缩包功能。
- 未获用户单独确认前，绝不删除任何现有文件、目录或修改 `package-lock.json` 中的既有依赖。
- 严禁读取修改凭据、`.env` 或删改 `data/` 下任何用户数据。
- 未获明确指令不得执行 `git commit`、`push` 或部署。
- Goal 启动前，按项目习惯在 `.tmp/goals/YYYYMMDD-HHMM-markdown-only-pivot.md` 创建五层施工清单，每过一个检查点即时回写进度；完成后仅清理本次新建的一次性任务临时目录，不得清空整个 `.tmp/`。
- 同一阻塞连续 2 至 3 次无实质进展即停转记录并汇报。

---

## 三、测试设计（`tests/markdown-note.test.mjs`）

全部使用 `os.tmpdir()` 或 `.tmp/<task-slug>/` 隔离临时目录运行，零外部依赖与零网络请求：

1. **正常路径**：传入含标题、正文、话题、6 份完整提示词与可选 `assumptions` 的 JSON 草稿，调用 `export-note.mjs --input`，校验输出文件名为 `<slug>-YYYYMMDD.md`、末行 JSON `ok: true`、回读字节与预期一致、`--check` 返回 `ok: true`。
2. **版本递增防覆盖**：同日同 `slug` 连续落盘 3 次，生成 `<slug>-YYYYMMDD.md`、`-v2.md`、`-v3.md`，断言第 1、2 份文件字节完全未变。
3. **确定性中文排版**：正文自动补齐中英文／数字半角空格、统一全角破折号（两个 `U+2014`）为 ` -- `、不破坏 `#话题` 内部与 fenced 代码块内部原样。
4. **合规校验 `--check` 拦截所有违规样本**（每类断言非零退出且 `errors` 准确命中）：
   - 缺少 `## 标题`、`## 正文与话题` 或 `## 配图提示词` 任一节；
   - 标题为空或超过 5 条；
   - 正文为空或含全角破折号（两个 `U+2014`）；
   - 提示词代码块数量与 `--prompts` 不符（如默认 6 份只给了 5 份）；
   - 代码块内出现 `同上`、`3:4`、`80%`、`/Users/xxx`、`file://`；
   - `--prompts 3` 自定义数量场景下 3 份通过、6 份报错。
5. **路径安全与原子写入**：拒绝含 `../`、绝对路径、大写或中文的 `slug`；拒绝目标目录为软链接；校验失败时不创建任何文件也不留 `.tmp-*.md` 残留。
6. **并发安全**：同日同 `slug` 并发调用两次 `--input`，各自落盘到不同版本文件（如无后缀与 `-v2`），无相互覆盖或报错损坏。

---

## 四、验收标准（初始均为 `NOT_RUN`）

- [x] `G-MD-AC01`：零第三方依赖纯 Node CLI（`npm run export:note -- --input`）可正确渲染、原子落盘至 `<slug>-YYYYMMDD.md`，同日同名自动递增 `-v2` / `-v3` 且绝不覆盖旧稿。
- [x] `G-MD-AC02`：确定性中文排版函数正确规范正文空格与破折号，同时严格保留 `#话题` 与提示词代码块原文不被改写。
- [x] `G-MD-AC03`：`npm run export:note -- --check` 准确放行合规成稿，准确拦截缺节、数量不符、禁用词（`同上`）、比例/百分比数字、本机路径与全角破折号。
- [x] `G-MD-AC04`：非法 `slug`、路径穿越与软链接目标均安全拒绝，失败时零残留临时文件。
- [x] `G-MD-AC05`：`AGENTS.md`、`README.md`、`docs/architecture.md`、`workflows/README.md`、`workflows/content-rules.md`、`ROADMAP.md` 已全面收口至无页面纯 Markdown 流程，文档内所有相对链接均真实可达且无全角破折号（两个 `U+2014`）。
- [x] `G-MD-AC06`：以 1 篇隔离测试样稿（或对现有 `data/exports/rainy-morning-warm-cabin-20261220.md` 只读执行 `--check`）完整验证「主题或一段话 -> 生成 `.md` -> `--check` 通过 -> 回读内容可复制」（如现有样稿含 `## 配图方案` 节，需如实记录差异而不擅自改写用户旧稿）。
- [ ] `G-MD-AC07`：到达 Checkpoint 3 时正确暂停并列出三类清单，等待用户确认；无论用户选择清理还是保留，`data/` 全部既有文件摘要完好无损。
- [x] `G-MD-AC08`：若用户确认清理，完成删除／归档与依赖精简后，`npm run test:md` 通过且零无关残留；若用户选择暂保留，则文档明确标注旧代码停用状态并完成收尾汇报。

---

## 五、交付结果与回写规范

每完成一个检查点，按以下格式回写本文件与 `.tmp/goals/` 清单：

```text
AC 编号｜代码基线｜输入范围｜执行方式｜预期和实际｜状态｜证据与限制
```

最终汇报必须包含：

- 新增／修改的核心文件路径与职责概括；
- `npm run test:md` 与 `--check` 的真实执行输出摘要（以及外部请求 `0` 说明）；
- 哪些 AC 已 `PASS`、哪些仍为 `NOT_RUN` 或等待用户确认（特别是 Checkpoint 3 清理确认与用户真实样稿体验）；
- 未改动 `data/`、未提交／推送 Git 的核对结果。

---

## 交给 Codex 的启动指令（直接复制）

> 请先阅读 `AGENTS.md` 与 `docs/plans/2026-12-20-markdown-only-goal.md`。按 Goal 文档串行执行 **Checkpoint 1（零依赖纯 Node Markdown 校验与落盘工具 + `tests/markdown-note.test.mjs`）** 和 **Checkpoint 2（收口项目规范与工作流文档为「无页面、不生图、不打压缩包」）**。跑通 `npm run test:md` 并对 `docs/` 链接与排版自检后，**在 Checkpoint 3 前停下**，列出待删除旧代码与待归档旧文档的精确清单等我确认，未经我确认不得删除任何现有文件、不得修改 `package-lock.json`、不得触碰 `data/`、不得提交或推送 Git。

## Checkpoint 1 执行记录（2026-12-21 00:01）

新增 `scripts/lib/markdown-note.mjs`、`scripts/export-note.mjs` 和 `tests/markdown-note.test.mjs`。`package.json` 仅增加两个脚本。Node.js 24.15.0 下执行 `npm run test:md`，11 项通过、0 项失败。离线运行期间用临时探针检查 Node 的 TCP 连接、UDP 发送和 fetch，累计 83 个进程退出记录，调用 0 次。未读取私人目录。

- G-MD-AC01｜8b6e608｜隔离草稿｜CLI 导出、连续三次及双进程并发｜版本递增，旧稿字节不变，回读与 SHA-256 一致｜PASS｜实现差异为使用同目录独占临时文件、同步、关闭、硬链接发布、清理临时名。Node 的 rename 可能覆盖同名目标，link 遇到 EEXIST 才递增，文件系统须支持硬链接。
- G-MD-AC02｜8b6e608｜中文、数字、话题及代码｜排版两次对比｜间距和双连字符规范，保护内容未变｜PASS｜仅规范正文等普通文本。
- G-MD-AC03｜8b6e608｜正反样稿｜子进程 --check｜合规返回 0，缺节、空值、数量、禁词、路径和编码异常返回 1｜PASS｜含 1、3、6、12 份提示词，不判断语义。
- G-MD-AC04｜8b6e608｜非法名称、无效日期、软链接与普通文件阻挡｜隔离目录检查｜失败不写出，已有目标不覆盖，未遗留临时文件｜PASS｜未在私人目录试写。
- G-MD-AC06｜8b6e608｜雨后水洼里的白车倒影｜对话构思、--input、--check、全文回读与版本比对｜3 个标题、100 个正文非空白字符、4 个话题、6 份提示词，错误和警告均为 0｜PASS｜隔离样稿 SHA-256 为 `de5739b0f249df21b6cf8d1810020bea1143072c5da4a0e4e623365715c1e5f1`，用户真实体验未验。

## Checkpoint 2 执行记录（2026-12-21 00:05）

现行入口为 `AGENTS.md`、`README.md`、`ROADMAP.md`、`docs/architecture.md`、`workflows/README.md` 和 `workflows/content-rules.md`。旧版流程仅作历史参考。原有两份根文档的未提交差异已单独留存。修正本计划内嵌 Markdown 示例的外层围栏，避免内部代码块截断示例。

- G-MD-AC05｜8b6e608｜6 份现行文档及其余 8 份项目文档｜相对链接、代码围栏、换行、行尾空白、全角双破折号和中英文间距自检｜现行 24 个、合计 55 个可检查的相对链接均可达，未发现排版错误，架构示例以 1 份提示词隔离导出复查通过｜PASS｜跳过车型资料的 3 个私人图片目标和 16 个外部链接，未访问目标。
- G-MD-AC07｜8b6e608｜清理候选和保留范围｜逐文件比对与状态核对｜列明拟删除 74 个文件，拟归档 8 个文件及保留项，在 Checkpoint 3 前暂停｜等待确认｜未访问私人目录，其摘要核对为 NOT_RUN。锁文件与车型资料摘要未变。另有未列入原计划的 `next-env.d.ts` 及 `workflows/development.md` 保持原状。
- G-MD-AC08｜8b6e608｜后续选择｜未执行｜待用户选择执行清理或暂保留旧代码仅停用｜NOT_RUN｜未移动、删除现有文件，未变更依赖，未提交或推送。

## Checkpoint 3 执行记录（2026-12-21 00:18）

用户选择 A，授权按核准清单执行清理、归档和依赖精简。执行前已备份 74 个删除候选、8 个归档候选和 9 个配置与文档文件，全部逐一核对字节和 SHA-256，保留未跟踪文件和未提交修改的原始内容。

- G-MD-AC07｜8b6e608｜逐项清单与用户确认｜先暂停，收到 A 后核对路径、状态与备份｜确认流程通过｜私人文件摘要 NOT_RUN｜遵守禁止访问私人目录的边界，未做私人文件内容比对。
- G-MD-AC08｜8b6e608｜74 个旧文件、8 份归档、两份包清单及关联文档｜检查旧路径、归档内容、依赖、测试和链接｜删除及归档范围与清单一致，清单和锁文件均无第三方依赖｜PASS｜仅保留 export:note 和 test:md 两个 npm 脚本。保留 next-env.d.ts 原状，旧版开发文档留在原位，仅更新 5 个相对链接。原有本机依赖目录和框架缓存未列入清理范围。

使用 Node.js 24.15.0 和 npm 11.12.1，在隔离目录离线生成并验证锁文件。执行 `npm run test:md`，11 项通过、0 项失败。架构示例隔离导出并以 `--prompts 1` 复查、回读通过，3 个标题、44 个正文非空白字符、3 个话题、1 份提示词。网络探针未记录连接或发送请求。核对 17 份文档，71 个可检查的相对链接与排版通过。跳过 3 个私人图片目标与 16 个外部链接。车型资料和 Markdown 工具及测试摘要未变。用户真实样稿体验仍为 NOT_RUN，未提交或推送。
