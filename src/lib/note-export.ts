import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import type { ImageRecord } from "./image-record.ts";
import { inspectPng } from "./png.ts";
import { publicImageDetails, imageOrigin, publicCreation, publicRemix } from "./image-record.ts";
import { isUuid, type NoteRecord, type NoteVersion } from "./note-record.ts";
import { normalizeTopics } from "./note-typography.ts";
import { createZipBuffer } from "./zip.ts";

export class ExportError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const worksRoot = () => path.join(process.cwd(), "data", "works");

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

// Read and validate a completed image work without touching or modifying data/works/.
export async function readVerifiedImageWork(imageId: string): Promise<{ record: ImageRecord; imageBytes: Buffer }> {
  if (!isUuid(imageId)) throw new ExportError("图片记录编号无效。", 400);
  const folder = path.join(worksRoot(), imageId);
  let record: ImageRecord;
  try {
    const dirInfo = await lstat(folder);
    if (!dirInfo.isDirectory() || dirInfo.isSymbolicLink()) throw new ExportError("图片目录无效。", 500);
    const recordPath = path.join(folder, "record.json");
    const recordInfo = await lstat(recordPath);
    if (!recordInfo.isFile() || recordInfo.isSymbolicLink() || recordInfo.size > 256 * 1024) {
      throw new ExportError("图片记录文件无效。", 500);
    }
    const raw = JSON.parse(await readFile(recordPath, "utf8")) as Partial<ImageRecord>;
    if (
      raw.id !== imageId
      || typeof raw.createdAt !== "string" || !Number.isFinite(Date.parse(raw.createdAt))
      || typeof raw.model !== "string" || !raw.model.trim()
      || typeof raw.prompt !== "string" || !raw.prompt.trim()
      || typeof raw.width !== "number" || !Number.isInteger(raw.width) || raw.width <= 0
      || typeof raw.height !== "number" || !Number.isInteger(raw.height) || raw.height <= 0
      || typeof raw.parameters?.size !== "string" || typeof raw.parameters?.quality !== "string"
      || !Array.isArray(raw.referenceImages) || !raw.referenceImages.every(item => typeof item === "string")
      || (raw.reused !== undefined && (!isUuid(raw.reused?.sourceId) || typeof raw.reused.description !== "string"
        || !raw.reused.description.trim() || raw.reused.description.length > 2000))
    ) {
      throw new ExportError("图片记录元数据损坏。", 500);
    }
    record = {
      ...publicImageDetails(raw as ImageRecord),
      id: raw.id,
      createdAt: raw.createdAt,
      model: raw.model,
      prompt: raw.prompt,
      width: raw.width,
      height: raw.height,
      parameters: { size: raw.parameters.size, quality: raw.parameters.quality },
      referenceImages: raw.referenceImages,
      ...(raw.reused ? { reused: raw.reused } : {}),
      ...(raw.remix ? { remix: publicRemix(raw.remix) } : {}),
      ...(raw.creation ? { creation: publicCreation(raw.creation) } : {}),
    };
  } catch (error) {
    if (error instanceof ExportError) throw error;
    if (isMissing(error)) throw new ExportError("关联的图片记录不存在。", 404);
    throw new ExportError("关联的图片记录读取失败。", 500);
  }

  if ((record.creation && record.creation.status !== "SUCCEED") || (record.remix && record.remix.status !== "SUCCEED")) {
    throw new ExportError("只能关联或导出已完成生成的图片。", 409);
  }

  const imagePath = path.join(folder, "image.png");
  let imageBytes: Buffer;
  try {
    const imageInfo = await lstat(imagePath);
    if (!imageInfo.isFile() || imageInfo.isSymbolicLink() || imageInfo.size > 30 * 1024 * 1024) {
      throw new ExportError("图片文件无效或包含符号链接。", 500);
    }
    imageBytes = await readFile(imagePath);
  } catch (error) {
    if (error instanceof ExportError) throw error;
    if (isMissing(error)) throw new ExportError("关联的图片文件缺失，未导出。", 404);
    throw new ExportError("关联的图片文件读取失败。", 500);
  }

  const size = await inspectPng(imageBytes).catch(() => null);
  if (!size || size.width !== record.width || size.height !== record.height) {
    throw new ExportError("图片文件损坏或尺寸与记录不符，未导出。", 500);
  }

  return { record, imageBytes };
}

export function buildNoteMarkdown(version: NoteVersion): string {
  const title = version.titles[version.selectedTitleIndex] ?? version.titles[0] ?? "";
  const topics = normalizeTopics(version.topics).join(" ");
  const sections = [`# ${title.trim()}`, version.body.trim()];
  if (topics) sections.push(topics);
  return sections.join("\n\n") + "\n";
}

export function buildImagePromptMarkdown(image: ImageRecord): string {
  const lines: string[] = [
    "# 图片生成与参考信息",
    "",
    `- 图片编号：${image.id}`,
    `- 生成来源：${imageOrigin(image)}`,
    `- 生成模型：${image.model}`,
    `- 输出尺寸：${image.width} × ${image.height}`,
    `- 生成参数：尺寸 ${image.parameters.size}；质量 ${image.parameters.quality}`,
    `- 参考图片：${image.referenceImages.length ? image.referenceImages.join("、") : "无（文生图）"}`,
  ];

  if (image.sourceWorkId) lines.push(`- 原作品编号：${image.sourceWorkId}`);
  if (image.reused) {
    lines.push(`- 作品来源：沿用历史图片 ${image.reused.sourceId}`);
    lines.push(`- 作品说明：${image.reused.description}`);
  }
  if (image.creation?.description) {
    lines.push(`- 画面描述：${image.creation.description}`);
  }

  lines.push("", "## 实际提交的生图提示词", "", "```text", image.prompt, "```");

  if (image.creation?.references.length) {
    lines.push("", "## 所用参考图与来源", "");
    image.creation.references.forEach((ref, idx) => {
      lines.push(`### 参考图 ${idx + 1}：${ref.label}`);
      lines.push(`- 角色：${ref.role}`);
      lines.push(`- 来源类型：${ref.source}`);
      lines.push(`- 核对说明：${ref.notes}`);
      if (ref.sourcePage) lines.push(`- 来源页面：${ref.sourcePage}`);
      if (ref.originalUrl) lines.push(`- 原图链接：${ref.originalUrl}`);
      lines.push("");
    });
  }

  if (image.remix?.editPrompt) {
    lines.push("", "## 跨平台复刻指令（另行整理）", "", "```text", image.remix.editPrompt, "```");
  }

  return lines.join("\n").trimEnd() + "\n";
}

export async function buildNoteExportZip(
  note: NoteRecord,
  expectedVersionId?: string | null,
  expectedImageId?: string | null,
): Promise<{ filename: string; zip: Buffer; versionId: string; imageId: string }> {
  const versionId = expectedVersionId || note.adoptedVersionId;
  if (!isUuid(versionId)) throw new ExportError("指定的文案版本编号无效。", 400);
  const version = note.versions.find((item) => item.id === versionId);
  if (!version) throw new ExportError("指定的文案版本不存在，未导出其他版本。", 404);

  const imageId = note.imageWorkId;
  if (!imageId) throw new ExportError("这篇作品尚未关联图片，请先选择并保存一张已完成图片后再导出。", 409);
  if (expectedImageId !== undefined && expectedImageId !== null && expectedImageId !== "") {
    if (!isUuid(expectedImageId)) throw new ExportError("指定的图片编号无效。", 400);
    if (expectedImageId !== imageId) {
      throw new ExportError("作品关联的图片已发生变化，请刷新页面核对后再导出。", 409);
    }
  }

  const { record: imageRecord, imageBytes } = await readVerifiedImageWork(imageId);
  const noteMd = Buffer.from(buildNoteMarkdown(version), "utf8");
  const promptMd = Buffer.from(buildImagePromptMarkdown(imageRecord), "utf8");

  const zip = createZipBuffer([
    { name: "note.md", data: noteMd },
    { name: "image.png", data: imageBytes },
    { name: "image-prompt.md", data: promptMd },
  ]);

  return {
    filename: `xhs-note-${note.id.slice(0, 8)}.zip`,
    zip,
    versionId: version.id,
    imageId: imageRecord.id,
  };
}
