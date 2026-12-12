import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { inspectPng } from "./png.ts";
import type { ImageRecord } from "./image-record.ts";
import { preparationVersion, publicCreation } from "./image-record.ts";
import { imageEditModel, modelscopeToken, visionJSON, submitImageEdit, backgroundStatus, downloadBackground, ModelScopeRejection } from "./modelscope.ts";
import { creationPrompt, planningInstruction, selectEditSize, validateIntent } from "./vehicle-profile.ts";
import { selectReferences } from "./reference-search.ts";
import { normalizeSource } from "./subject-matting.ts";

const polling = new Map<string, Promise<ImageRecord>>();
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export class CreationError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
const worksDir = () => path.join(process.cwd(), "data", "works");
function directory(id: string) {
  if (!uuid.test(id)) throw new CreationError("图片任务编号无效。");
  return path.join(worksDir(), id);
}
function hasCode(error: unknown, codes: string[]): boolean {
  return error instanceof Error && "code" in error && codes.includes(String(error.code));
}
async function read(id: string): Promise<ImageRecord> {
  const folder = directory(id);
  try {
    for (const [file, dir] of [[folder, true], [path.join(folder, "record.json"), false]] as const) {
      const info = await lstat(file);
      if (info.isSymbolicLink() || (dir ? !info.isDirectory() : !info.isFile() || info.size > 256 * 1024)) throw new Error();
    }
    const record = JSON.parse(await readFile(path.join(folder, "record.json"), "utf8")) as ImageRecord;
    if (record.id !== id || !publicCreation(record.creation)) throw new CreationError("这不是自然语言图片创作任务。");
    return record;
  } catch (error) {
    if (error instanceof CreationError) throw error;
    throw new CreationError("图片任务不存在或无法读取。", 404);
  }
}
async function save(record: ImageRecord) {
  const temporary = path.join(directory(record.id), `record-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(record, null, 2) + "\n", { flag: "wx" });
    await rename(temporary, path.join(directory(record.id), "record.json"));
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
async function readVerifiedReferences(id: string, record: ImageRecord): Promise<Buffer[]> {
  const refs = record.creation?.references ?? [];
  if (!refs.length) throw new CreationError("缺少真实参考图，不能自由生成车辆。", 422);
  return Promise.all(refs.map(async (reference) => {
    const file = path.join(directory(id), reference.file);
    let info;
    try { info = await lstat(file); } catch { throw new CreationError("参考文件缺失，未提交生图。", 422); }
    if (!info.isFile() || info.isSymbolicLink() || info.size > 16 * 1024 * 1024) throw new CreationError("参考文件无效，未提交生图。", 422);
    const bytes = await readFile(file);
    if (createHash("sha256").update(bytes).digest("hex") !== reference.sha256) throw new CreationError("参考文件已变化，未提交生图。", 422);
    return bytes;
  }));
}

export async function creationReady() {
  try {
    await modelscopeToken();
    return {
      providerConfigured: true,
      configStatus: "readable" as const,
      model: imageEditModel,
      note: "服务端已读取到魔搭凭据（不代表额度充足或本次调用一定成功）；提交新生成会将选定参考图与描述发送给魔搭。",
    };
  } catch {
    return {
      providerConfigured: false,
      configStatus: "missing" as const,
      model: imageEditModel,
      note: "未检测到服务端魔搭凭据，请在启动服务时配置 MODELSCOPE_TOKEN_FILE 或 MODELSCOPE_API_KEY。仍可查看历史并在历史中沿用已有图片另存。",
    };
  }
}

export async function prepareCreation(id: string, description: string, upload?: { bytes: Buffer; name: string }) {
  directory(id);
  const trimmed = typeof description === "string" ? description.trim() : "";
  if (!trimmed || trimmed.length > 2000) throw new CreationError("请输入 1 至 2000 字的画面描述。");
  const hash = createHash("sha256").update(trimmed).update(upload?.bytes ?? Buffer.alloc(0)).digest("hex");
  try {
    const existing = await read(id);
    if (existing.creation!.inputHash !== hash) throw new CreationError("该任务已有不同内容，请新建生成。", 409);
    return existing;
  } catch (error) { if (!(error instanceof CreationError) || error.status !== 404) throw error; }
  try { await modelscopeToken(); } catch { throw new CreationError("请先在服务端配置魔搭凭据。", 503); }
  let normalizedUpload;
  if (upload) {
    try { normalizedUpload = await normalizeSource(upload.bytes); }
    catch { throw new CreationError("请上传 12 MB 以内、宽高至少 256 像素的静态 PNG、JPEG 或 WebP。"); }
  }
  const record: ImageRecord = {
    id, createdAt: new Date().toISOString(), source: "modelscope", model: imageEditModel, prompt: trimmed,
    width: normalizedUpload?.info.width ?? 1, height: normalizedUpload?.info.height ?? 1,
    parameters: { size: "模型默认", quality: "默认，真实参考图编辑" }, referenceImages: [],
    creation: { status: "PREPARING", description: trimmed, uploaded: !!upload, references: [], inputHash: hash },
  };
  const staging = path.join(process.cwd(), "data", "creation-staging", randomUUID());
  let moved = false;
  try {
    await mkdir(staging, { recursive: true });
    await writeFile(path.join(staging, "record.json"), JSON.stringify(record, null, 2) + "\n", { flag: "wx" });
    if (upload) await writeFile(path.join(staging, "upload.original"), upload.bytes, { flag: "wx" });
    await mkdir(worksDir(), { recursive: true });
    try {
      await rename(staging, directory(id));
      moved = true;
    } catch (error) {
      if (!hasCode(error, ["EEXIST", "ENOTEMPTY"])) throw error;
      const existing = await read(id);
      if (existing.creation!.inputHash !== hash) throw new CreationError("该任务已有不同内容。", 409);
      return existing;
    }
  } finally {
    if (!moved) await rm(staging, { recursive: true, force: true });
  }
  try {
    const thumbnail = normalizedUpload ? [await sharp(normalizedUpload.data).resize({ width: 768, height: 768, fit: "inside" }).png().toBuffer()] : [];
    const intent = validateIntent(await visionJSON(planningInstruction(trimmed, !!upload), thumbnail));
    if (intent.clarification) throw new CreationError(intent.clarification, 422);
    const references = await selectReferences(intent, upload);
    await Promise.all(references.map((reference, index) => writeFile(path.join(directory(id), `reference-${index}.png`), reference.bytes, { flag: "wx" })));
    record.creation!.references = references.map((reference, index) => ({ file: `reference-${index}.png`, width: reference.width, height: reference.height, ...reference.source }));
    record.creation!.view = intent.view;
    record.referenceImages = references.map((reference) => reference.source.label);
    record.prompt = creationPrompt(record.creation!.description, !!upload, references.map((reference) => reference.source));
    record.width = references[0].width; record.height = references[0].height;
    record.parameters.size = selectEditSize(references[0].width, references[0].height);
    record.creation!.status = "PREPARED";
  } catch (error) {
    record.creation!.status = "FAILED";
    record.creation!.error = error instanceof Error ? error.message : "参考准备未完成，请补充描述或上传对应图片。";
  }
  await save(record);
  return record;
}

// Create a new version reusing the exact description, prompt, and saved reference snapshot without searching again.
export async function regenerateCreation(id: string, sourceId: string): Promise<{ record: ImageRecord; created: boolean }> {
  directory(id);
  directory(sourceId);
  if (id === sourceId) throw new CreationError("重新生成必须使用新的任务编号。", 400);
  const existingCheck = async () => {
    const existing = await read(id);
    if (existing.creation!.regeneratedFrom !== sourceId) throw new CreationError("该任务编号已用于其他内容，请新建生成。", 409);
    return { record: existing, created: false };
  };
  try { return await existingCheck(); }
  catch (error) { if (!(error instanceof CreationError) || error.status !== 404) throw error; }
  try { await modelscopeToken(); } catch { throw new CreationError("请先在服务端配置魔搭凭据。", 503); }
  const source = await read(sourceId);
  const sourceCreation = source.creation!;
  if (!sourceCreation.references.length || !source.prompt.trim()) {
    throw new CreationError("该记录缺少已保存的参考快照，无法直接重新生成。", 422);
  }
  const referenceBytes = await readVerifiedReferences(sourceId, source);
  const subjectIndex = sourceCreation.references.findIndex(ref => ref.role === "subject");
  if (subjectIndex < 0) throw new CreationError("缺少主体参考，请重新选择参考图。", 422);
  const subject = await inspectPng(referenceBytes[subjectIndex]).catch(() => {
    throw new CreationError("主体参考已损坏，请重新选择参考图。", 422);
  });
  let originalUpload: Buffer | undefined;
  const uploadPath = path.join(directory(sourceId), "upload.original");
  try {
    const info = await lstat(uploadPath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 12 * 1024 * 1024) {
      throw new CreationError("原始上传文件无效，未创建重新生成任务。", 422);
    }
    originalUpload = await readFile(uploadPath);
  } catch (error) {
    if (!hasCode(error, ["ENOENT"])) throw error;
  }
  const next: ImageRecord = {
    id,
    createdAt: new Date().toISOString(),
    model: imageEditModel,
    source: "modelscope",
    prompt: source.prompt,
    width: sourceCreation.references[0].width,
    height: sourceCreation.references[0].height,
    parameters: { size: selectEditSize(subject.width, subject.height), quality: "默认，真实参考图编辑" },
    referenceImages: [...source.referenceImages],
    creation: {
      status: "PREPARED",
      description: sourceCreation.description,
      uploaded: sourceCreation.uploaded,
      references: sourceCreation.references.map((item) => ({ ...item })),
      inputHash: sourceCreation.inputHash,
      ...(sourceCreation.view ? { view: sourceCreation.view } : {}),
      regeneratedFrom: sourceId,
    },
  };
  const staging = path.join(process.cwd(), "data", "creation-staging", randomUUID());
  let moved = false;
  try {
    await mkdir(staging, { recursive: true });
    await Promise.all(sourceCreation.references.map((reference, index) => writeFile(path.join(staging, reference.file), referenceBytes[index], { flag: "wx" })));
    if (originalUpload) await writeFile(path.join(staging, "upload.original"), originalUpload, { flag: "wx" });
    await writeFile(path.join(staging, "record.json"), JSON.stringify(next, null, 2) + "\n", { flag: "wx" });
    await mkdir(worksDir(), { recursive: true });
    try {
      await rename(staging, directory(id));
      moved = true;
    } catch (error) {
      if (!hasCode(error, ["EEXIST", "ENOTEMPTY"])) throw error;
      return await existingCheck();
    }
  } finally {
    if (!moved) await rm(staging, { recursive: true, force: true });
  }
  return { record: next, created: true };
}

export async function generateCreation(id: string, confirmation: { version: string; prompt: string }) {
  const record = await read(id);
  if (record.creation!.status !== "PREPARED") return record;
  if (!confirmation || confirmation.version !== preparationVersion(record) || record.model !== imageEditModel) {
    throw new CreationError("准备内容已变化，请刷新并重新核对。", 409);
  }
  if (typeof confirmation.prompt !== "string" || !confirmation.prompt.trim() || confirmation.prompt.length > 6000) {
    throw new CreationError("完整提示词须为 1 至 6000 字。");
  }
  record.prompt = confirmation.prompt;
  try { await modelscopeToken(); } catch { throw new CreationError("魔搭凭据无法读取，参考和提示词已保留。", 503); }
  // Validate saved reference bytes before acquiring the one-way submission lock.
  const references = await readVerifiedReferences(id, record);
  let lock;
  try { lock = await open(path.join(directory(id), "generation.lock"), "wx"); }
  catch (error) {
    if (hasCode(error, ["EEXIST"])) return read(id);
    throw error;
  }
  await lock.close();
  record.creation!.status = "SUBMITTING";
  record.creation!.submittedAt = new Date().toISOString();
  await save(record);
  try {
    const requestedSize = /^\d{3,4}x\d{3,4}$/.test(record.parameters.size)
      ? record.parameters.size
      : selectEditSize(record.creation!.references[0].width, record.creation!.references[0].height);
    record.parameters.size = requestedSize;
    record.creation!.taskId = await submitImageEdit(record.prompt, references, requestedSize);
    record.creation!.status = "PENDING";
  } catch (error) {
    record.creation!.status = error instanceof ModelScopeRejection ? "FAILED" : "UNKNOWN";
    record.creation!.error = error instanceof ModelScopeRejection ? error.message : "提交中断或结果未知，请在魔搭核对；未自动重新生成。";
  }
  await save(record);
  return record;
}

async function poll(id: string) {
  const record = await read(id), job = record.creation!;
  if (["PREPARING", "SUBMITTING"].includes(job.status)) {
    const info = await lstat(path.join(directory(id), "record.json"));
    if (Date.now() - info.mtimeMs > (job.status === "PREPARING" ? 300000 : 90000)) {
      job.status = job.status === "PREPARING" ? "FAILED" : "UNKNOWN";
      job.error = job.status === "FAILED" ? "参考准备已中断，请保留描述并新建任务。" : "提交结果未知，请到魔搭核对，未自动重发。";
      await save(record);
    }
  }
  if (job.status !== "PENDING" || !job.taskId) return record;
  try {
    const task = await backgroundStatus(job.taskId);
    if (task.task_status === "SUCCEED") {
      if (typeof task.output_images?.[0] !== "string") throw new Error();
      const bytes = await downloadBackground(task.output_images[0]);
      const image = await sharp(bytes, { limitInputPixels: 20_000_000 }).rotate().png().toBuffer({ resolveWithObject: true });
      const tempImage = path.join(directory(id), `image-${randomUUID()}.tmp`);
      try {
        await writeFile(tempImage, image.data, { flag: "wx" });
        await rename(tempImage, path.join(directory(id), "image.png"));
      } catch (writeError) {
        await rm(tempImage, { force: true });
        throw writeError;
      }
      record.width = image.info.width; record.height = image.info.height;
      job.status = "SUCCEED"; delete job.error;
    } else if (["FAILED", "CANCELED", "CANCELLED"].includes(task.task_status)) {
      job.status = "FAILED"; job.error = "魔搭未完成本次图片编辑，原图、参考和提示词均已保留。";
    }
  } catch { job.error = "查询或下载暂未完成，可以继续查询同一任务，不会重新生成。"; }
  await save(record);
  return record;
}
export async function pollCreation(id: string) {
  directory(id);
  const active = polling.get(id);
  if (active) return active;
  const pending = poll(id).finally(() => polling.delete(id));
  polling.set(id, pending);
  return pending;
}
