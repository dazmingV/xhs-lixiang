# G06-D 至 G06-F 详细技术设计与验收规格（面向 Codex）

**日期**：2026-12-20
**状态**：G06-D 与 G06-E 已完成实现与本地验收（AC10 至 AC15 均为 `PASS`）；G06-F 真实照片与个人采纳仍为 `NOT_RUN`
**关联总计划**：[G06 Goal 开发计划](2026-12-13-g06-activity-photos.md)
**业务口径**：[实拍选片、优化与交付工作流](activity-photos.md)｜[开发与验收规则](../../workflows/development.md)｜[当前进度](../../ROADMAP.md)

## 一、范围变更与边界摘要

**核心变更（2026-12-20 用户确认）**：取消 G06-D 原计划中的「多图 ZIP 打包导出与下载」。改为将已核验的脱敏发布副本与纯正文原子落盘至本地发布目录，直接返回可复制的精确本地文件路径。

**向后兼容**：既有单图 `GET /api/notes/export` 仅继续服务旧单图生成作品（`data/works/<id>/`），不扩展为多图 ZIP；旧记录在读取与单图导出时保持原行为不变，不批量迁移既有 `data/notes/`。

**非目标边界**：

- 不实现 G07 视频制作与视频检测；G06-E 的发布登记仅支持手动补录工作台外的活动视频记录以计入周额度。
- 不实现自动发布小红书、自动上传图片、自动调用付费模型或跨渠道重发。
- 不改变「图片预览与发布副本不自动叠加 AI 生成文字、角标或水印」项目红线。
- 不修改或删除 `data/photos/<id>/original` 原始实拍原件与 `data/works/<id>/` 历史生成作品。

## 二、现有代码基线与模块锚点

以下为当前工作区真实文件与符号，Codex 必须在此基线上增量扩展，不得重写无关模块：

- `src/lib/note-record.ts`：`NoteRecord`、`NotePair`、`NoteVersion`、`isUuid`、`publicNoteRecord`。
- `src/lib/note-service.ts`：`NoteError`、`readNote`、`listNotes`、`commitNote`、`checkRevision`、`restorePair`、`linkNoteImage`、`saveManualVersion`、`adoptVersion`。
- `src/lib/note-lock.ts`：`acquireNoteLock`、`LockConflict`（复用目录级原子锁）。
- `src/lib/note-export.ts`：`ExportError`、`readVerifiedImageWork`、`buildNoteMarkdown`、`buildImagePromptMarkdown`。
- `src/lib/photo-versions.ts`：`history`、`versionImage`（按版本校验 SHA-256、自动校正方向、白底扁平化、输出脱敏静态 PNG 并校验无 EXIF/XMP/IPTC/comments）。
- `src/lib/photos.ts`：`readPhoto`、`listPhotos`、`photoRoot`、`PhotoError`。
- `src/lib/photo-review.ts` 与 `src/lib/selection.ts`：选片标注（`selection.json`，含同源组 `family`、用途 `usage`、机位 `angle`、景别 `frame`）与跨篇比较逻辑。
- `src/app/api/notes/route.ts`：文案与搭配读写接口（已含同源 `Origin` 校验、`content-type` 与长度限制）。
- `src/app/api/notes/export/route.ts`：既有旧单图 ZIP 兼容路由。
- `src/app/note-workspace.tsx`、`src/app/workspace-shell.tsx`：主工作台导航与文案分区 UI。

## 三、G06-D 详细设计：多图搭配、历史恢复与本地文件路径交付（AC10--AC12）

### 3.1 数据结构扩展（`src/lib/note-record.ts`）

新增类型（`ActivityTrackId` 与 G06-E 共用，建议先定义在 `src/lib/note-record.ts` 或独立的 `src/lib/activity-types.ts` 再导出）：

```ts
export type ActivityTrackId = "smart" | "trip" | "cabin";

export type NoteMediaItem =
  | { kind: "photo"; photoId: string; versionId: string }
  | { kind: "work"; workId: string };
```

字段约束：

- `photoId`：64 位小写 hex（`/^[a-f0-9]{64}$/`）；`versionId`：`"original"` 或 UUID（`isUuid`）。
- `workId`：UUID（`isUuid`）。
- 列表长度 `0..18`；索引 `0` 为封面；同一列表禁止重复完全相同的精确引用（`photo:${photoId}:${versionId}` 或 `work:${workId}` 唯一）。
- 扩展 `NotePair`：新增可选 `media?: NoteMediaItem[]`、`track?: ActivityTrackId | null`。
- 扩展 `NoteRecord`：新增可选 `media?: NoteMediaItem[]`、`activityTrack?: ActivityTrackId | null`。

严格兼容与一致性校验（在 `publicNoteRecord` 中强制执行，禁止静默取值）：

1. **旧记录只读映射**：当 `media` 未定义时，有效图片列表由辅助函数 `resolveNoteMedia(record)` 返回 `record.imageWorkId ? [{ kind: "work", workId: record.imageWorkId }] : []`。同样，读取历史 `pair` 时若 `pair.media` 未定义，映射为 `pair.imageId ? [{ kind: "work", workId: pair.imageId }] : []`。
2. **新字段一致规则**：当 `media` 已定义时：
   - 若 `media.length === 1 && media[0].kind === "work"`，则顶层 `imageWorkId` 与当前 `lastPair.imageId` 必须等于 `media[0].workId`；
   - 其余所有情况（`0` 张、`>= 2` 张、或任意项为 `kind === "photo"`），顶层 `imageWorkId` 必须为 `undefined`，对应 `pair.imageId` 必须为 `null`。
   - 若同时出现矛盾字段（例如 `media` 为多图但 `imageWorkId` 仍指向某张旧图，或 `pair.media` 与 `pair.imageId` 不一致），`publicNoteRecord` 直接抛错并由列表接口隔离为异常记录。
3. **当前搭配一致性**：`pairs` 存在时，最后一项 `last` 必须满足：
   - `last.versionId === data.adoptedVersionId`；
   - `last.titleIndex === adoptedVersion.selectedTitleIndex`；
   - `last.media` 与 `data.media` 深度相等（或同为 `undefined` 且 `last.imageId === (data.imageWorkId ?? null)`）；
   - `last.track ?? null` 等于 `data.activityTrack ?? null`。
4. **旧单图入口防截断**：在 `linkNoteImage`（`POST /api/notes` 的 `action: "link-image"`）中，如果当前 `resolveNoteMedia(note)` 长度 `> 1` 或包含 `kind === "photo"`，直接拒绝并返回 HTTP `409`（提示「当前已是多图或实拍搭配，请使用多图搭配面板修改」），禁止静默覆盖截断多图记录。

### 3.2 文案服务与 API 扩展（`src/lib/note-service.ts`、`src/app/api/notes/route.ts`）

- `POST /api/notes` 新增 `action: "set-media"`：
  - 入参：`{ action: "set-media", id, revision, media, activityTrack? }`。
  - 必须走 `acquireNoteLock` 与 `checkRevision`，缺失 `revision` 返回 `400`，修订号过期返回 `409`。
  - 保存前逐项校验引用真实可读：
    - `kind === "photo"`：调用 `readPhoto(photoId)` 与 `history(photoId)` 验证 `versionId` 存在；
    - `kind === "work"`：调用 `readVerifiedImageWork(workId)` 验证已完成且 PNG 完整。
  - 同步写入 `media`、`activityTrack` 以及派生后的 `imageWorkId`（仅当单张 `work` 时保留，否则清空），追加新的 `NotePair` 快照并递增修订号。
- `action: "restore-pair"` 扩展：
  - 恢复目标 `pairId` 时同时还原 `adoptedVersionId`、`selectedTitleIndex`、`media`、`imageWorkId`、`activityTrack`，并重新校验目标搭配中的每个引用仍可用（缺失/损坏则返回 `404`/`500`，不恢复残缺搭配）。
  - 继续遵循 append-only 历史：追加一条新的 `NotePair` 记录恢复结果，不删除或改写旧 `pair`。
- `action: "save"` 与 `action: "revise"`：仅更新文案版本，原样保留当前 `media` 与 `activityTrack`，不触发任何图片生成或修改。

### 3.3 本地发布目录与文件路径交付（新增 `src/lib/note-delivery.ts` + `src/app/api/notes/delivery/route.ts`）

**目录结构**（`data/` 已在 `.gitignore` 中忽略，严禁写入 `public/`）：

```text
data/deliveries/<noteId>/<pairId>/
  note.md
  images/
    01-cover.png
    02.png
    03.png
  review/
    delivery-manifest.json
    prompts.md          # 仅当包含生成作品或 L3 版本时生成
```

关键实现规则：

1. **原子落盘**：先写入 `data/deliveries-staging/<randomUUID>/`，全部文件写完且摘要核验通过后，再 `rename` 至 `data/deliveries/<noteId>/<pairId>/`。失败时清理 staging 目录，不得留下半成品目录。
2. **强制脱敏副本**：
   - `kind === "photo"`：一律调用 `versionImage(photoId, versionId)` 获取静态 PNG 字节。该函数已保证校验原件/版本 SHA-256、校正方向、白底扁平化、去除 EXIF/XMP/IPTC/GPS 与注释。**严禁直接返回 `data/photos/<id>/original` 路径作为发布图片路径。**
   - `kind === "work"`：调用 `readVerifiedImageWork(workId)` 校验完成态与尺寸，并用 `sharp` 做元数据复核；若检测到 `exif`/`xmp`/`iptc`/`comments`，必须剥离后再写入发布副本并记录 `sanitized: true`；若原字节已无敏感元数据，保持原字节写入。
3. **正文与审核文件分离**：
   - `note.md` 仅由 `buildNoteMarkdown(version)` 生成（标题、正文、话题），不含 `clarifications`、内部路径、检查意见或提示词。
   - `review/delivery-manifest.json` 记录 `noteId`、`pairId`、`versionId`、`titleIndex`、`track`、`generatedAt`、以及按顺序的每张图元数据（`index`、`isCover`、`kind`、`sourceId`、`versionId`、`level`、`relativePath`、`absolutePath`、`width`、`height`、`sha256`）。
   - `review/prompts.md` 仅在搭配中存在 `kind === "work"` 或实拍 `level === "L3"` 时生成，写入完整实际提示词、参考图与工具来源（复用 `buildImagePromptMarkdown` 或读取 `generation` 记录）。
4. **文件名规则**：第 1 张（索引 `0`）为 `images/01-cover.png`，第 `k` 张（`k >= 2`）为 `images/${String(k).padStart(2, "0")}.png`。
5. **幂等与防错配**：
   - 调用前先校验 `id`、`revision` 与目标 `pairId`（缺省取当前最新 `pairId`）；`revision` 不等于当前 `note.pairs?.length ?? 0` 返回 `409`。
   - 先完整解析并校验所有源图（缺图 `404`、未完成生成 `409`、损坏/摘要不符 `500`）后再落盘；绝不跳过坏图或拼接其他版本。
   - 若 `data/deliveries/<noteId>/<pairId>/` 已存在，逐文件读取并比对 `note.md` 与 `images/*.png` 的 SHA-256 及文件清单；完全一致则直接复用并返回路径；若发现磁盘内容被篡改、缺失或与当前源解析结果不一致，返回 `409`/`500` 并提示原因，不静默覆盖或返回错误路径。
   - 目标根目录若存在软链接（`lstat` 检查），直接拒绝并返回 `500`。

**API 契约**：`POST /api/notes/delivery`

- 沿用 `POST /api/notes` 相同的同源 `Origin` 校验、`application/json` 检查与请求体大小限制。
- 请求体：`{ id: string, revision: number, pairId?: string }`。
- 成功响应（HTTP `200`，`Cache-Control: no-store`）：

```json
{
  "ok": true,
  "noteId": "<uuid>",
  "pairId": "<uuid>",
  "revision": 4,
  "reused": false,
  "deliveryDir": "/abs/path/to/data/deliveries/<noteId>/<pairId>",
  "notePath": "/abs/path/to/data/deliveries/<noteId>/<pairId>/note.md",
  "reviewManifestPath": "/abs/path/to/data/deliveries/<noteId>/<pairId>/review/delivery-manifest.json",
  "promptsPath": "/abs/path/to/data/deliveries/<noteId>/<pairId>/review/prompts.md",
  "files": [
    {
      "index": 1,
      "isCover": true,
      "kind": "photo",
      "sourceId": "<64-hex>",
      "versionId": "original",
      "level": "原始文件",
      "path": "/abs/path/to/data/deliveries/<noteId>/<pairId>/images/01-cover.png",
      "width": 1600,
      "height": 1200,
      "sha256": "<64-hex>"
    }
  ]
}
```

- `promptsPath` 仅在存在生成作品或 L3 时返回。
- 失败响应：`{ ok: false, error: string, missingOrBad?: string[] }`，对应 `400` / `404` / `409` / `500`。
- 本接口**绝不写入** `data/publications/`，不增加发布计数。

### 3.4 前端改造（`src/app/note-workspace.tsx` + 新增 `src/app/note-media-panel.tsx`）

1. **素材与作品多选面板**：
   - 分为「实拍素材（含可选版本）」与「已完成生成作品」两个紧凑筛选区，展示缩略图、来源标签（`原始文件` / `L1` / `L2` / `L3` / `生成作品`）及检查状态（未检查/存在问题/已检查）。
   - 支持点击加入当前搭配（去重，不超过 18 张）。
2. **已选图片顺序区**：
   - 清晰标识第 1 张为「封面」，每张支持「上移」「下移」「设为封面」「切换版本（仅实拍）」「移出（不删原素材）」。
   - 允许保存 `0..5` 张的草稿搭配，不强行拦住用户保存。
   - 未保存的搭配草稿存入当前标签页 `sessionStorage`，切换分区（`图文作品与文案` / `图片创作与历史` / `实拍素材`）或刷新后可恢复；切换或修改文字草稿不清空图片顺序。
   - 显式提供「保存当前搭配」按钮（调用 `action: "set-media"`）；有未保存顺序变更时禁用「生成文件路径」和「登记发布」或明确提示先保存。
3. **本地文件路径交付区**：
   - **不渲染多图 ZIP 下载按钮**。
   - 主操作按钮：「生成并获取本地文件路径」（调用 `POST /api/notes/delivery`）。
   - 成功后展示：发布目录绝对路径、`note.md` 绝对路径、审核清单路径（及 `prompts.md` 如有），以及按序编号的 `1..N` 每张图路径与来源等级；提供单条「复制路径」和「复制全部图片路径」（按序换行）按钮，剪贴板不可用时保留可选中文本框供手动复制。
   - 仅当当前搭配为**单张旧生成作品**（`media.length === 1 && media[0].kind === "work"`）时，在次要区域保留兼容入口「旧单图 ZIP（兼容）」。
4. **视觉与响应式**：沿用现有原生 CSS 规范，在 `1280 × 900` 与 `390 × 844` 宽度下零横向溢出；主要文字层级简洁，路径文本支持 `word-break: break-all` 避免撑破移动端布局。

### 3.5 G06-D 定向测试与修订版验收标准

新增 `tests/note-delivery.test.mjs`，扩展 `tests/notes.test.mjs`（保留 `test:export` 覆盖旧单图 ZIP）：

- 覆盖：无图草稿、单图旧稿只读兼容、混合多图（原片 + L1/L2 + L3 + 生成作品）保存与重开。
- 覆盖：上移/下移/换封面/换版本/移出中间一张/恢复旧搭配（校验旧 `pair` 不被改写）。
- 覆盖：`link-image` 对已有多图或 `photo` 搭配返回 `409`；矛盾 `media` / `imageWorkId` 记录被隔离。
- 覆盖：`POST /api/notes/delivery` 正常落盘、重复调用幂等复用、EXIF 脱敏核验、`note.md` 不含 `clarifications`、含 L3/生成作品时产出 `review/prompts.md`、过期 `revision`（`409`）、缺图/损坏图/篡改磁盘文件（`404`/`500`/`409`）且不留下残缺目录、软链接拒绝、双标签页并发写冲突。

修订后验收标准：

- `G06-AC10`：多图顺序、封面、文案、标题与赛道切换后可恢复，历史不串版。
- `G06-AC11`：本地发布目录落盘成功，返回的精确文件路径与所选顺序、正文、脱敏副本及逐图 SHA-256 一致；旧单图 ZIP 仍可用。
- `G06-AC12`：并发冲突、缺图、损坏、篡改或过期搭配均不产生错配交付目录或错误路径。

## 四、G06-E 详细设计：活动赛道预检与发布登记（AC13--AC15）

### 4.1 活动规则纯函数引擎（新增 `src/lib/activity-rules.ts`）

**赛道配置**（与 `workflows/activity-photos.md` 对齐，注明来源为 2026-12-13 用户提供活动通知）：

| `track` | 名称 | 必带赛道话题 |
| --- | --- | --- |
| `smart` | 智能用车 | `#我的智系车` |
| `trip` | 自驾出游 | `#开车出去玩` |
| `cabin` | 车内生活 | `#车内躺平计划` |

**输入**：所选 `track`（可为空）、所选 `NoteVersion` 的 `body` 与 `topics`、已解析的 `mediaItems`（含 `kind`、`sourceId`、`versionId`、`level`、`photoSource`、`family`、`vehicleModel`、`inspectionState`）、本周发布额度摘要 `weeklySummary`。

**输出**：分三组清晰呈现，绝不自动改写用户文案：

1. `hardChecks`（可计算硬性条件，每项含 `id`、`status: "pass" | "fail" | "pending" | "unknown"`、`label`、`detail`、`nextStep`）：
   - **图片数量**：最终 `N >= 6`（否则 `fail`，提示缺少 `6 - N` 张）。
   - **正文字数**：仅统计 `version.body`，剔除所有空白字符、标点与符号（`body.replace(/[\s\p{P}\p{S}]+/gu, "")`），按 Unicode 码点（`Array.from(...).length`）计数；标题、话题不计入。`>= 50` 为 `pass`，否则 `fail` 并写明缺少 `50 - bodyChars` 字。
   - **独立实拍去重与实拍率（整数判定 `5 * R >= 4 * N`）**：
     - 独立来源归并键：若 `kind === "photo"` 且 `selection.json` 中存在非空 `family`，归并键为 `family:${family}`；否则为 `photo:${photoId}`。
     - 同一归并键出现多张时，只算 `1` 个独立来源；组内最高保守口径按下列优先级判定归属：
       - 若组内存在至少 1 张 `details.source === "本人实拍" && level === "原始文件"`，计入 `confirmedRealIds`；
       - 否则若组内存在至少 1 张 `details.source === "本人实拍" && (level === "L1" || level === "L2")`，计入 `pendingEditRealIds`（修图认定待确认）；
       - 其余（`kind === "work"`、`level === "L3"`、来源不明或其他来源）不计入实拍。
     - 计算 `confirmedReal = confirmedRealIds.size`，`pendingEditReal = pendingEditRealIds.size`，`possibleReal = confirmedReal + pendingEditReal`。
     - 判定：
       - `N === 0`：`fail`；
       - `5 * confirmedReal >= 4 * N`：`pass`（并提示若有 `L1`/`L2` 或 `L3`）；
       - 否则若 `5 * possibleReal >= 4 * N`：`pending`（注明「仅按已确认原片 `confirmedReal/N` 不足，计入独立 L1/L2 后为 `possibleReal/N`，修图认定待确认」）；
       - 否则：`fail`（列出独立来源缺口与建议补拍）。
     - 提示：存在 `family` 重复或同 `photoId` 多版本入组时，单列去重明细（如「6 张图仅含 4 个独立来源」）。
   - **话题核对**：
     - 精确解析 `topics` 中的 `#...` 词条；
     - 识别已知车型词（如 `#理想L6`、`#理想L7`、`#理想L8`、`#理想L9`、`#理想MEGA`、`#理想i6`、`#理想i8` 等，支持正则 `/^#理想[A-Za-z0-9]+$/i` 与实拍素材 `details.vehicle` 交叉核对，不硬编码假定 L6）；
     - 明确返回以下状态与错误码：`missing_track_selected`、`missing_vehicle_topic`、`vehicle_mismatch`、`missing_track_topic`、`wrong_track_topic`、`multiple_track_topics`、`ok`。
   - **本周发文额度**：直接消费 `weeklySummary`：
     - 周界未确认或标记历史不全且未足额时返回 `unknown`，禁止给出确定剩余名额；
     - 本周活跃发布数 `< 4` 返回 `pass`（提示「当前已发 X 篇，本篇登记后为第 X+1 篇」）；
     - 本周活跃发布数 `>= 4` 返回 `fail`（提示「本周额度已满（X/4）」）。
2. `internalAdvice`（内部建议，不阻断保存）：例如建议 6--9 张、正文 100--300 字、图片是否存在 `未检查` / `存在问题` 状态。
3. `manualJudgments`（始终 `status: "manual"`，绝不标 `pass`）：
   - 内容优质与信息具体度（非水贴、通知注明不支持修改）；
   - 主题与所选赛道相关性；
   - AI 图片（若含 `work` / `L3`）活动适用性；
   - 平台实际审核与评定结果。

**注意**：预检结果必须按当前版本与实时发布记录动态计算，不得把旧预检结论持久化套用到新搭配上。

### 4.2 发布登记与周额度（新增 `src/lib/publications.ts` + `src/app/api/publications/route.ts`）

**持久化文件**（位于 `data/publications/`，私人目录不入 Git，原子写 + `acquireNoteLock` 锁保护）：

1. `data/publications/config.json`：

```ts
export type ActivityWeekConfig = {
  revision: number;
  timezone: string;          // 默认 "Asia/Shanghai"
  confirmed: boolean;        // 默认 false；未确认前不输出确定剩余名额
  weekStartDay: number;      // 1=周一 .. 7=周日，默认 1
  weekStartHour: number;     // 0..23，默认 0
  externalHistoryIncomplete: boolean; // 默认 true，由用户核对后手动置 false
  updatedAt: string;
};
```

2. `data/publications/records.json`：

```ts
export type PublicationMediaSnapshot = {
  index: number;
  isCover: boolean;
  kind: "photo" | "work";
  sourceId: string;          // photoId 或 workId
  versionId?: string;        // photo 版本
  sha256: string;
  level: "原始文件" | "L1" | "L2" | "L3" | "生成作品";
};

export type PublicationRecord = {
  id: string;                // UUID
  createdAt: string;
  updatedAt: string;
  publishedAt: string;       // ISO 8601 带时区时间戳
  track: ActivityTrackId;
  mediaType: "image_note" | "video";
  source: "workbench" | "external";
  externalRef?: string;      // 可选平台笔记链接/ID，用于防重
  noteId?: string;
  pairId?: string;
  deliveryDir?: string;
  titleSnapshot: string;
  bodyChars: number;
  topicsSnapshot: string[];
  mediaSnapshot: PublicationMediaSnapshot[]; // 外部未知图片时允许空数组
  unknownImagesNote?: string;
  status: "active" | "voided";
  correctionNote?: string;
};
```

核心业务规则：

- **显式登记**：只有用户在界面点击「确认已实际发布并登记」时才写入 `status: "active"` 记录；草稿保存、生成本地文件路径、旧单图 ZIP 导出均不写入。
- **快照不可变**：工作台发布登记时，锁定当时的 `titleSnapshot`、`bodyChars`、`topicsSnapshot`、`mediaSnapshot` 与 `deliveryDir`。后续编辑、换图或恢复原稿不得修改既有 `PublicationRecord`。
- **防重复登记**：对活跃记录校验：
  - 若存在 `(noteId, pairId)` 相同，返回 `409`；
  - 若存在规范化后非空 `externalRef` 相同，返回 `409`。
- **补录与纠错**：支持补录工作台外发布的图文或活动视频（只知道数量时允许 `mediaSnapshot: []` 并填写 `unknownImagesNote`）；支持修订 `publishedAt` / `track` / `correctionNote` 或置为 `voided`（保留审计记录，不物理删除）。
- **周区间计算**：基于 `config.timezone`、`weekStartDay`、`weekStartHour` 计算目标时间所属活动周 `[weekStart, weekEnd)`；当 `config.confirmed === false` 时，返回 `{ status: "unknown_boundary", activeCountInKnownRange: null, remaining: null, reason: "活动周起止规则尚未确认" }`。当 `externalHistoryIncomplete === true` 且已知数 `< 4` 时，返回 `{ status: "incomplete_history", activeCount: n, remaining: null, maxPerWeek: 4 }`，避免误导为确定可发额度。

**API 契约**：`/api/publications`（同源校验）

- `GET /api/publications?at=<iso>`：返回 `{ config, records, revision, weeklySummary }`。
- `POST /api/publications`：
  - `action: "register-workbench"`：入参 `{ noteId, pairId, publishedAt, track, externalRef?, revision }`，服务端重新读取并核验 `(noteId, pairId)` 的正文与图片摘要后写入快照。
  - `action: "register-external"`：入参 `{ publishedAt, track, mediaType, titleSnapshot, externalRef?, unknownImagesNote?, revision }`。
- `PATCH /api/publications`：
  - `action: "update-config"`：更新活动周配置并确认 `confirmed` / `externalHistoryIncomplete`。
  - `action: "correct-record"`：按 `id` 与 `revision` 更正日期、赛道、备注或将 `status` 改为 `voided`。

### 4.3 与选片页跨篇对比联动（`src/lib/photo-review.ts`）

- 读取 `data/publications/records.json` 中所有 `status === "active"` 且包含 `mediaSnapshot` 的记录，按 `sourceId` 聚合：`usedCount`、`lastPublishedAt`、`usedAsCover`、`articles`（标题摘要与 `track`）。
- 在 `comparePhotos` 返回中新增只读字段 `publicationUsage: Record<string, { usedCount: number; lastPublishedAt: string; usedAsCover: boolean; titles: string[] }>` 与 `coverageNote`（若存在 `unknownImagesNote` 的外部记录或 `externalHistoryIncomplete === true`，显式提示「存在未关联图片的外部记录，历史去重不完整」）。
- 保留原有 `selection.json` 中的手动历史样本标注，不自动覆盖用户手动填写的字段。

### 4.4 前端界面（新增 `src/app/activity-panel.tsx` 并接入 `note-workspace.tsx`、`photo-review.tsx`）

- 在 `note-workspace.tsx` 的当前搭配下增加折叠／分区「活动预检与发布登记」：
  - 下拉选择赛道（可选「不参加活动」或三赛道之一），自动调用预检（纯本地函数实时算 + 读取最新 `GET /api/publications` 周额度）。
  - 清晰分组展示「可计算硬性条件」「内部建议」「人工判断项（不可自动通过）」，以及每项依据和下一步。
  - 提供独立「确认已实际发布并登记」表单（默认不勾选，填写发布日期时间与可选平台链接后才可提交）。
  - 提供「活动周设置与历史登记」入口（补录外部图文／视频、更正／作废、确认周边界与历史完整性）。
- 在 `photo-review.tsx` 候选对照卡片补充只读发布使用次数、最近发布日期和是否曾作封面，并显示覆盖限制说明。

### 4.5 G06-E 必测边界样例（`tests/activity-preflight.test.mjs`、`tests/publications.test.mjs`）

必须逐项覆盖以下全部 8 组边界用例（每行只断言该项，其余条件独立校验）：

| 输入 | 预期结果 |
| --- | --- |
| 5 张原片，正文 49 字 | 提示缺 1 张和 1 字；添加标题或话题不补正文 |
| 正文恰好 50 字，6 张中 5 张确认实拍、1 张 L3 | 字数与比例满足（`5*5 >= 4*6`），L3 活动适用性为 `manual` |
| 6 张中 4 张原片、1 张独立来源 L1、1 张 L3 | `confirmedReal = 4/6`、`possibleReal = 5/6`，比例返回 `pending`（修图认定待确认） |
| 6 张中 4 张原片、2 张取自上述原片的裁切（同 `photoId` 或同 `family`） | 仅 4 个独立来源，提示换图或补拍 |
| 10 张中 8 张确认实拍 | 整数判定 `5*8 >= 4*10`，边界 `pass` |
| 缺车型、车型不符、仅有赛道词、混用两个赛道 | 分别返回对应错误码；三组正确话题（`smart`/`trip`/`cabin`）均通过 |
| 三赛道本周已发 3 篇，再生成两次本地文件路径 | 仍为 3 篇；确认登记第 4 篇后提示已满，重复登记返回 `409` 不增计 |
| 跨周、周界未知、外部发帖记录不全 | 已知周界按时区与起止时间归属；未知范围或不全时返回 `unknown_boundary` / `incomplete_history`，不输出确定剩余名额 |

另须覆盖：`voided` 作废记录不占周额度、更正发布日期跨周后实时重算、编辑/恢复原稿不改变既有发布快照、并发写 `records.json` 返回 `409`、`photo-review` 联动显示 `usedCount` 与 `coverageNote`。

## 五、G06-F 验收方案与 Codex 执行协议（AC16--AC18）

### 5.1 拆分原则（严格区分可自动验收与需人工验收）

**Codex 可自动完成的工程与隔离验收**：

- 在隔离临时目录（严禁指向真实 `data/`）用合成素材与复制夹具跑通：收图、相似筛选、L1/L2 优化、L3 关联、多图搭配、生成本地发布目录与文件路径校验、活动预检全部 8 组边界、发布登记与周额度、选片联动。
- 无模型凭据启动构建服务，通过 Headless Chrome（`1280 × 900` 与 `390 × 844`）检查多图面板、路径复制、活动预检、发布登记、异常报错与选片页，核对外部非本机请求为 `0`，亲自读取全部渲染截图。

**必须由用户参与、禁止 Codex 代为标 `PASS` 的验收**：

- `G06-AC16`（真实同机位照片筛选与补拍建议）：须使用用户提供且允许使用的真实照片副本。无真实素材时保持 `NOT_RUN` 或 `BLOCKED`。
- `G06-AC17`（至少一篇真实图文全链路桌面与手机核对、重开、本地文件路径产物核对）：须基于真实素材。
- `G06-AC18`（用户本人对照片、表达及是否愿意采用的判断）：未收到用户明确答复时保持 `NOT_RUN`，不得推断采纳。

### 5.2 Codex 逐批执行清单与验证命令

建议按 **G06-D -> G06-E -> G06-F（隔离演练）** 顺序串行执行，每批独立验收后再推进下一批：

1. **G06-D 检查点**：
   - 改动范围：`src/lib/note-record.ts`、`src/lib/note-service.ts`、`src/lib/note-delivery.ts`（新）、`src/app/api/notes/route.ts`、`src/app/api/notes/delivery/route.ts`（新）、`src/app/note-media-panel.tsx`（新）、`src/app/note-workspace.tsx`、`src/app/globals.css`、`tests/note-delivery.test.mjs`（新）、`tests/notes.test.mjs`。
   - 必跑命令：`npm run test:notes`、`npm run test:export`、`node --test tests/note-delivery.test.mjs`、`npm run test:import`、`npm run typecheck`。
2. **G06-E 检查点**：
   - 改动范围：`src/lib/activity-rules.ts`（新）、`src/lib/publications.ts`（新）、`src/app/api/publications/route.ts`（新）、`src/lib/photo-review.ts`、`src/app/activity-panel.tsx`（新）、`src/app/note-workspace.tsx`、`src/app/photo-review.tsx`、`tests/activity-preflight.test.mjs`（新）、`tests/publications.test.mjs`（新）。
   - 必跑命令：`node --test tests/activity-preflight.test.mjs tests/publications.test.mjs tests/photo-review.test.mjs tests/photos.test.mjs tests/photo-versions.test.mjs`、`npm run typecheck`、隔离 `npm run build` 与桌面/手机截图核验。
3. **收尾与回写**：
   - 按 `AC 编号｜代码基线｜输入范围｜执行方式｜预期和实际｜状态｜证据与限制` 格式回写 `docs/plans/2026-12-13-g06-activity-photos.md`。
   - 同步更新 `ROADMAP.md` 与 `README.md`（去除过期「当前仍为单图搭配」说明，补齐本地发布路径交付与活动预检使用说明）。
   - 严禁自动 `git commit`、`push` 或部署；不得清空整个 `.tmp/`，仅清理本次新建的任务临时目录。

### 5.3 交付给 Codex 时的推荐指令

> 请先阅读 `AGENTS.md`、`workflows/development.md`、`workflows/activity-photos.md` 与 `docs/plans/2026-12-20-g06-d-to-f-design.md`。按文档严格执行 **G06-D** 与 **G06-E**（不要实现多图 ZIP 导出，只需生成脱敏发布目录并返回精确本地文件路径；保留旧单图 ZIP 兼容），每批跑完对应定向测试、`typecheck`、隔离生产构建及桌面/手机宽度截图核验（外部请求须为 0），完成后回写 `docs/plans/2026-12-13-g06-activity-photos.md` 与 `ROADMAP.md`；G06-F 中涉及真实素材和个人采纳的项保持 `NOT_RUN`。不要改动无关代码，不要提交或推送 Git。
