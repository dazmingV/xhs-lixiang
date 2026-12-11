import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { ImageRecord } from "./image-record.ts";
import { publicCreation } from "./image-record.ts";
import { imageEditModel, modelscopeToken, visionJSON, submitImageEdit, backgroundStatus, downloadBackground, ModelScopeRejection } from "./modelscope.ts";
import { creationPrompt, planningInstruction, validateIntent } from "./vehicle-profile.ts";
import { selectReferences } from "./reference-search.ts";
import { normalizeSource } from "./subject-matting.ts";

const works = path.join(process.cwd(), "data/works");
const polling = new Map<string, Promise<ImageRecord>>();
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export class CreationError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
function directory(id: string) {
  if (!uuid.test(id)) throw new CreationError("图片任务编号无效。");
  return path.join(works, id);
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
  await writeFile(temporary, JSON.stringify(record, null, 2) + "\n", { flag: "wx" });
  await rename(temporary, path.join(directory(record.id), "record.json"));
}
export async function creationReady() {
  return { providerConfigured: await modelscopeToken().then(() => true).catch(() => false), model: imageEditModel };
}

export async function prepareCreation(id: string, description: string, upload?: { bytes: Buffer; name: string }) {
  directory(id);
  if (typeof description !== "string" || !description.trim() || description.length > 2000) throw new CreationError("请输入 1 至 2000 字的画面描述。");
  const hash = createHash("sha256").update(description).update(upload?.bytes ?? Buffer.alloc(0)).digest("hex");
  try {
    const existing = await read(id);
    if (existing.creation!.inputHash !== hash) throw new CreationError("该任务已有不同内容，请新建生成。", 409);
    return existing;
  } catch (error) { if (!(error instanceof CreationError) || error.status !== 404) throw error; }
  try { await modelscopeToken(); } catch { throw new CreationError("请先在服务端配置魔搭凭据。", 503); }
  let normalizedUpload;
  if (upload) {
    try { normalizedUpload = await normalizeSource(upload.bytes); }
    catch { throw new CreationError("请上传 12 MB 以内、宽高至少 256 像素的静态 PNG、JPEG 或 WebP。 "); }
  }
  const record: ImageRecord = { id, createdAt: new Date().toISOString(), model: imageEditModel, prompt: description,
    width: normalizedUpload?.info.width ?? 1, height: normalizedUpload?.info.height ?? 1,
    parameters: { size: "模型默认", quality: "默认，真实参考图编辑" }, referenceImages: [],
    creation: { status: "PREPARING", description: description.trim(), uploaded: !!upload, references: [], inputHash: hash } };
  const staging = path.join(process.cwd(), "data/creation-staging", randomUUID());
  await mkdir(staging, { recursive: true });
  await writeFile(path.join(staging, "record.json"), JSON.stringify(record, null, 2) + "\n");
  if (upload) await writeFile(path.join(staging, "upload.original"), upload.bytes);
  await mkdir(works, { recursive: true });
  try { await rename(staging, directory(id)); }
  catch {
    const existing = await read(id);
    if (existing.creation!.inputHash !== hash) throw new CreationError("该任务已有不同内容。", 409);
    return existing;
  }
  try {
    const thumbnail = normalizedUpload ? [await sharp(normalizedUpload.data).resize({ width: 768, height: 768, fit: "inside" }).png().toBuffer()] : [];
    const intent = validateIntent(await visionJSON(planningInstruction(description, !!upload), thumbnail));
    if (intent.clarification) throw new CreationError(intent.clarification, 422);
    const references = await selectReferences(intent, upload);
    await Promise.all(references.map((reference, index) => writeFile(path.join(directory(id), `reference-${index}.png`), reference.bytes, { flag: "wx" })));
    record.creation!.references = references.map((reference, index) => ({ file: `reference-${index}.png`, width: reference.width, height: reference.height, ...reference.source }));
    record.creation!.view = intent.view;
    record.referenceImages = references.map((reference) => reference.source.label);
    record.prompt = creationPrompt(record.creation!.description, !!upload, references.map((reference) => reference.source));
    record.width = references[0].width; record.height = references[0].height;
    record.creation!.status = "PREPARED";
  } catch (error) {
    record.creation!.status = "FAILED";
    record.creation!.error = error instanceof Error ? error.message : "参考准备未完成，请补充描述或上传对应图片。";
  }
  await save(record);
  return record;
}

export async function generateCreation(id: string) {
  const record = await read(id);
  if (record.creation!.status !== "PREPARED") return record;
  try { await modelscopeToken(); } catch { throw new CreationError("魔搭凭据无法读取，参考和提示词已保留。", 503); }
  // Validate saved reference bytes before acquiring the one-way submission lock.
  const references = await Promise.all(record.creation!.references.map(async (reference) => {
    const file = path.join(directory(id), reference.file), info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 16 * 1024 * 1024) throw new CreationError("参考文件无效，未提交生图。", 422);
    const bytes = await readFile(file);
    if (createHash("sha256").update(bytes).digest("hex") !== reference.sha256) throw new CreationError("参考文件已变化，未提交生图。", 422);
    return bytes;
  }));
  if (!references.length) throw new CreationError("缺少真实参考图，不能自由生成车辆。", 422);
  let lock;
  try { lock = await open(path.join(directory(id), "generation.lock"), "wx"); }
  catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") return read(id);
    throw error;
  }
  await lock.close();
  record.creation!.status = "SUBMITTING";
  record.creation!.submittedAt = new Date().toISOString();
  await save(record);
  try {
    record.creation!.taskId = await submitImageEdit(record.prompt, references);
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
      await writeFile(path.join(directory(id), "image.png"), image.data);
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
