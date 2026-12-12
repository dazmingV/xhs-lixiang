import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { publicCreation, type CreationReference, type ImageRecord } from "./image-record.ts";
import { isUuid } from "./note-record.ts";
import { createLocalNote, NoteError, type LocalNote } from "./note-service.ts";
import { readVerifiedImageWork, ExportError } from "./note-export.ts";
import { inspectPng } from "./png.ts";

type Reference = Pick<CreationReference, "source" | "role"> & { file: string; label?: string };
type LocalImage = {
  id: string;
  file: string;
  source: "conversation";
  sourceWorkId?: string;
  tool: string;
  description: string;
  prompt: string;
  review?: string;
  quality?: string;
  references?: Reference[];
};

const hash = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const validText = (value: unknown, limit: number) =>
  typeof value === "string" && !!value.trim() && value.length <= limit;

async function readLocal(file: string, maxBytes: number) {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size > maxBytes) throw new NoteError("文件类型或大小不符合要求。");
  return readFile(file);
}

async function loadPng(folder: string, name: string, reference = false) {
  if (typeof name !== "string" || !name || /[/\\:]/.test(name) || name === "." || name === "..") {
    throw new NoteError("请将图片放在清单同一目录，仅填写文件名。");
  }
  try {
    const bytes = await readLocal(path.join(folder, name), (reference ? 16 : 30) * 1024 * 1024);
    const size = await inspectPng(bytes);
    if (reference && Math.max(size.width, size.height) > 1600) throw new Error();
    return { ...size, bytes, sha256: hash(bytes) };
  } catch {
    throw new NoteError("无法读取静态 PNG，请检查文件、大小与尺寸。参考快照长边最多 1600 像素。");
  }
}

async function importImage(folder: string, image: LocalImage) {
  const { id, description, prompt, tool, sourceWorkId } = image;
  const refs = image.references ?? [];
  if (!isUuid(id) || image.source !== "conversation" || !validText(description, 2000)
    || !validText(prompt, 6000) || !validText(tool, 120) || !Array.isArray(refs) || refs.length > 3
    || (image.review !== undefined && !validText(image.review, 2000))
    || (image.quality !== undefined && !validText(image.quality, 120))
    || (sourceWorkId !== undefined && (!isUuid(sourceWorkId) || sourceWorkId === id))) {
    throw new NoteError("图片编号、工具、描述、提示词或参考信息无效。");
  }
  if (sourceWorkId) await readVerifiedImageWork(sourceWorkId);
  const result = await loadPng(folder, image.file);
  const files = new Map([["image.png", result.bytes]]);
  const references: CreationReference[] = [];
  for (const [index, ref] of refs.entries()) {
    if (!ref || !["generated", "upload", "catalog", "web-search"].includes(ref.source)
      || !["subject", "interior-guide", "view-guide"].includes(ref.role)
      || (ref.label !== undefined && !validText(ref.label, 160))) throw new NoteError("参考图来源或角色无效。");
    const { bytes, ...meta } = await loadPng(folder, ref.file, true);
    const file = `reference-${index}.png`;
    files.set(file, bytes);
    references.push({ ...meta, file, source: ref.source, role: ref.role, view: "unknown",
      label: ref.label ?? `参考图 ${index + 1}`, notes: ref.source === "generated" ? "历史生成图，非车主实拍。" : "对话提供的参考快照。" });
  }
  const record: ImageRecord = {
    id, createdAt: new Date().toISOString(), source: "conversation", model: tool, prompt,
    sourceWorkId, review: image.review, width: result.width, height: result.height,
    parameters: { size: `${result.width}x${result.height}`, quality: image.quality ?? "未指定" },
    referenceImages: references.map(ref => ref.label),
    creation: { status: "SUCCEED", description, references, uploaded: references.some(r => r.source === "upload"),
      inputHash: hash(JSON.stringify([description, prompt, references.map(r => r.sha256)])) },
  };
  publicCreation(record.creation);
  const stage = path.join(process.cwd(), "data", "creation-staging", randomUUID());
  const destination = path.join(process.cwd(), "data", "works", id);
  const json = JSON.stringify(record, null, 2) + "\n";
  await mkdir(stage, { recursive: true });
  let moved = false;
  try {
    for (const [name, data] of files) await writeFile(path.join(stage, name), data, { flag: "wx" });
    await writeFile(path.join(stage, "record.json"), json, { flag: "wx" });
    await mkdir(path.dirname(destination), { recursive: true });
    try {
      await rename(stage, destination);
      moved = true;
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      const saved = await readVerifiedImageWork(id);
      const existing = JSON.parse(await readFile(path.join(destination, "record.json"), "utf8"));
      if (JSON.stringify({ ...existing, createdAt: record.createdAt }, null, 2) + "\n" !== json
        || !saved.imageBytes.equals(result.bytes)) throw new NoteError("图片编号已被其他内容占用。", 409);
      for (const ref of references) {
        if (hash(await readLocal(path.join(destination, ref.file), 16 * 1024 * 1024)) !== ref.sha256) {
          throw new NoteError("原参考快照不一致，未覆盖。", 409);
        }
      }
    }
  } finally {
    if (!moved) await rm(stage, { recursive: true, force: true });
  }
  return id;
}

export async function importWork(filename: string) {
  const saved: { operationId?: string; imageId?: string; noteId?: string } = {};
  try {
    const manifest = JSON.parse((await readLocal(filename, 256 * 1024)).toString("utf8")) as {
      operationId: string; image?: LocalImage; note?: LocalNote;
    };
    const { operationId, image, note } = manifest;
    if (!isUuid(operationId) || (!image && !note) || (note && !isUuid(note.id))
      || (image && note?.imageWorkId !== undefined && note.imageWorkId !== image.id)) {
      throw new NoteError("清单缺少有效编号、作品或图片关联冲突。");
    }
    saved.operationId = operationId;
    if (image) saved.imageId = await importImage(path.dirname(filename), image);
    if (note) {
      const imageWorkId = saved.imageId ?? note.imageWorkId;
      saved.noteId = (await createLocalNote({ ...note, imageWorkId }, "conversation")).id;
      saved.imageId = imageWorkId;
    }
    return { ok: true, ...saved };
  } catch (error) {
    const message = error instanceof NoteError || error instanceof ExportError ? error.message : "清单或作品文件无法读取或保存。";
    return { ok: false, ...saved, error: message };
  }
}
