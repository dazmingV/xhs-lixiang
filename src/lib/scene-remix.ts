import { createHash, randomUUID } from "node:crypto";
import { access, lstat, mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ImageRecord } from "./image-record.ts";
import { normalizeSource, separateSubject, composeScene } from "./subject-matting.ts";
import type { SubjectBox } from "./subject-matting.ts";
import { validateScene, scenePrompts } from "./scene-options.ts";
import type { Scene } from "./scene-options.ts";
import { backgroundModel, modelscopeToken, submitBackground, backgroundStatus, downloadBackground } from "./modelscope.ts";

const works = path.join(process.cwd(), "data", "works");
const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const polling = new Map<string, Promise<ImageRecord>>();

export class RemixError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

function directory(id: string) {
  if (!validId.test(id)) throw new RemixError("图片记录编号无效。");
  return path.join(works, id);
}

async function read(id: string): Promise<ImageRecord> {
  try {
    const folder = directory(id);
    const info = await lstat(folder);
    const file = await lstat(path.join(folder, "record.json"));
    if (!info.isDirectory() || info.isSymbolicLink() || !file.isFile() || file.isSymbolicLink()) throw new Error();
    const record = JSON.parse(await readFile(path.join(folder, "record.json"), "utf8")) as ImageRecord;
    if (record.id !== id || !record.remix) throw new RemixError("这条记录不是换景任务。");
    return record;
  } catch (error) {
    if (error instanceof RemixError) throw error;
    throw new RemixError("换景记录不存在或无法读取。", 404);
  }
}

async function save(record: ImageRecord) {
  const temporary = path.join(directory(record.id), `record-${randomUUID()}.tmp`);
  await writeFile(temporary, JSON.stringify(record, null, 2) + "\n", { flag: "wx" });
  await rename(temporary, path.join(directory(record.id), "record.json"));
}

export async function readiness() {
  const [model, token] = await Promise.all([
    access(path.join(process.cwd(), "data/models/u2netp.onnx")).then(() => true).catch(() => false),
    modelscopeToken().then(() => true).catch(() => false),
  ]);
  return { modelReady: model, providerConfigured: token };
}

export async function prepareRemix(id: string, bytes: Buffer, name: string, scene: Scene, box?: SubjectBox) {
  directory(id);
  try { validateScene(scene); } catch (error) { throw new RemixError((error as Error).message); }
  if (box && (![box.left, box.top, box.width, box.height].every((value) => typeof value === "number" && Number.isFinite(value)) || box.left < 0 || box.top < 0
    || box.width < 0.05 || box.height < 0.05 || box.left + box.width > 1.00001 || box.top + box.height > 1.00001)) {
    throw new RemixError("主体框选范围无效。");
  }
  const inputHash = createHash("sha256").update(bytes).update(JSON.stringify(scene)).update(JSON.stringify(box ?? null)).digest("hex");
  try {
    const previous = await read(id);
    if (previous.remix?.inputHash !== inputHash) throw new RemixError("该编号已有不同内容，请新建换景任务。", 409);
    return previous;
  } catch (error) { if (!(error instanceof RemixError) || error.status !== 404) throw error; }
  let source;
  try { source = await normalizeSource(bytes); } catch { throw new RemixError("图片无法读取，请上传宽高至少 256 像素、12 MB 以内的静态 PNG、JPEG 或 WebP。 "); }
  const ready = await readiness();
  if (!ready.modelReady) throw new RemixError("本地抠图模型未安装，请运行 npm run setup:matting。", 503);
  let subject;
  try { subject = await separateSubject(source.data, box); }
  catch { throw new RemixError("未能可靠分离主体，请重新框选车辆；若模型缺失或校验失败，请运行 npm run setup:matting。", 422); }
  const prompts = scenePrompts(scene, source.info.width, source.info.height);
  const record: ImageRecord = {
    id, createdAt: new Date().toISOString(), model: backgroundModel, prompt: prompts.background,
    width: source.info.width, height: source.info.height,
    parameters: { size: "背景使用模型默认尺寸，再适配原图", quality: "模型默认；本地主体合成" },
    referenceImages: [path.basename(name).slice(0, 160) || "上传原图"],
    remix: { status: "PREPARED", scene, bounds: subject.bounds, editPrompt: prompts.edit, inputHash },
  };
  const stagingRoot = path.join(process.cwd(), "data", "remix-staging");
  await mkdir(stagingRoot, { recursive: true });
  const staging = path.join(stagingRoot, randomUUID());
  await mkdir(staging);
  await Promise.all([
    writeFile(path.join(staging, "source.png"), source.data),
    writeFile(path.join(staging, "upload.original"), bytes),
    writeFile(path.join(staging, "mask.png"), subject.mask),
    writeFile(path.join(staging, "foreground.png"), subject.foreground),
    writeFile(path.join(staging, "record.json"), JSON.stringify(record, null, 2) + "\n"),
  ]);
  await mkdir(works, { recursive: true });
  // Renaming the whole prepared directory keeps incomplete records out of the gallery.
  try { await rename(staging, directory(id)); }
  catch { throw new RemixError("该编号正在处理，请读取已有任务或新建任务。", 409); }
  return record;
}

export async function generateRemix(id: string) {
  const record = await read(id);
  if (record.remix!.status !== "PREPARED") return record;
  try { await modelscopeToken(); } catch { throw new RemixError("魔搭凭据未配置或无法读取，请检查服务端配置。", 503); }
  let lock;
  try { lock = await open(path.join(directory(id), "generation.lock"), "wx"); }
  catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") return read(id);
    throw error;
  }
  await lock.close();
  record.remix!.status = "SUBMITTING";
  await save(record);
  try {
    record.remix!.taskId = await submitBackground(record.prompt);
    record.remix!.status = "PENDING";
  } catch {
    record.remix!.status = "UNKNOWN";
    record.remix!.error = "提交失败或结果未确认，请在魔搭核对任务与凭据。系统不会自动重新提交。";
  }
  await save(record);
  return record;
}

async function poll(id: string) {
  const record = await read(id);
  if (record.remix!.status === "SUBMITTING") {
    const info = await lstat(path.join(directory(id), "record.json"));
    if (Date.now() - info.mtimeMs > 90000) {
      record.remix!.status = "UNKNOWN";
      record.remix!.error = "提交中断或结果未知，请到魔搭核对，不会自动重试。";
      await save(record);
    }
    return record;
  }
  if (record.remix!.status !== "PENDING" || !record.remix!.taskId) return record;
  try {
    const task = await backgroundStatus(record.remix!.taskId);
    if (task.task_status === "SUCCEED") {
      const url = task.output_images?.[0];
      if (typeof url !== "string") throw new Error();
      const background = await downloadBackground(url);
      const folder = directory(id);
      const [source, mask] = await Promise.all([readFile(path.join(folder, "source.png")), readFile(path.join(folder, "mask.png"))]);
      const composed = await composeScene(source, mask, background, record.remix!.scene.targetTime, record.remix!.bounds);
      await Promise.all([writeFile(path.join(folder, "background.png"), composed.background), writeFile(path.join(folder, "image.png"), composed.image)]);
      record.remix!.status = "SUCCEED";
      delete record.remix!.error;
    } else if (["FAILED", "CANCELED", "CANCELLED"].includes(task.task_status)) {
      record.remix!.status = "FAILED";
      record.remix!.error = "魔搭未能完成背景生成。原图、主体与提示词已保留，未自动重试。";
    }
  } catch {
    record.remix!.error = "查询或下载暂未完成，可继续查询同一任务，不会重新生成。";
  }
  await save(record);
  return record;
}

export async function pollRemix(id: string) {
  directory(id);
  const active = polling.get(id);
  if (active) return active;
  const promise = poll(id).finally(() => polling.delete(id));
  polling.set(id, promise);
  return promise;
}
