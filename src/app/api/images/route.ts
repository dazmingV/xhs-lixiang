import { lstat, readFile, readdir, mkdir, writeFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ImageRecord } from "@/lib/image-record";
import { inspectPng } from "../../../lib/png.ts";
import { publicImageDetails, publicRemix, publicCreation } from "../../../lib/image-record.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const root = path.join(process.cwd(), "data", "works");
const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const privateHeaders = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function missing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function isRecord(value: unknown, id: string): value is ImageRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<ImageRecord>;
  return record.id === id
    && typeof record.createdAt === "string" && Number.isFinite(Date.parse(record.createdAt))
    && typeof record.model === "string" && record.model.length > 0
    && typeof record.prompt === "string" && record.prompt.trim().length > 0
    && typeof record.width === "number" && Number.isInteger(record.width) && record.width > 0
    && typeof record.height === "number" && Number.isInteger(record.height) && record.height > 0
    && typeof record.parameters?.size === "string"
    && typeof record.parameters?.quality === "string"
    && Array.isArray(record.referenceImages)
    && record.referenceImages.every((name) => typeof name === "string");
}

async function readRecord(id: string): Promise<ImageRecord> {
  const directory = path.join(root, id);
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Invalid record directory");
  const recordPath = path.join(directory, "record.json");
  const recordInfo = await lstat(recordPath);
  if (!recordInfo.isFile() || recordInfo.isSymbolicLink() || recordInfo.size > 256 * 1024) {
    throw new Error("Invalid record file");
  }
  const record: unknown = JSON.parse(await readFile(recordPath, "utf8"));
  if (!isRecord(record, id)) throw new Error("Invalid image record");
  if (record.reused && (!validId.test(record.reused.sourceId) || typeof record.reused.description !== "string"
    || !record.reused.description.trim() || record.reused.description.length > 2000)) throw new Error("Invalid reuse metadata");
  // Return only public record fields, never arbitrary metadata or credentials.
  return {
    ...publicImageDetails(record),
    id: record.id,
    createdAt: record.createdAt,
    model: record.model,
    prompt: record.prompt,
    width: record.width,
    height: record.height,
    parameters: { size: record.parameters.size, quality: record.parameters.quality },
    referenceImages: record.referenceImages,
    ...(record.reused ? { reused: { sourceId: record.reused.sourceId, description: record.reused.description } } : {}),
    ...(record.remix ? { remix: publicRemix(record.remix) } : {}),
    ...(record.creation ? { creation: publicCreation(record.creation) } : {}),
  };
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: privateHeaders });
}

export async function GET(request: Request): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const id = query.get("id");
  const wantsFile = query.get("file") === "1";
  const variant = query.get("variant") ?? "result";
  const referenceIndex = query.get("reference");
  if (referenceIndex !== null && (!/^[0-2]$/.test(referenceIndex) || !id || !wantsFile)) return json({ error: "参考图片编号无效。" }, 400);
  const files: Record<string, string> = { result: "image.png", source: "source.png", foreground: "foreground.png", mask: "mask.png", background: "background.png" };
  if (!Object.hasOwn(files, variant)) return json({ error: "图片类型无效。" }, 400);
  if ((id !== null && !validId.test(id)) || (wantsFile && !id)) {
    return json({ error: "图片记录编号无效。" }, 400);
  }

  try {
    if (id) {
      const record = await readRecord(id);
      if (!wantsFile) return json({ record });
      const reference = referenceIndex !== null ? record.creation?.references[Number(referenceIndex)] : undefined;
      if (referenceIndex !== null && !reference) return json({ error: "参考图片不存在。" }, 404);
      const imagePath = path.join(root, id, reference?.file ?? files[variant]);
      const info = await lstat(imagePath);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 30 * 1024 * 1024) {
        throw new Error("Invalid image file");
      }
      const bytes = await readFile(imagePath);
      const { width, height } = await inspectPng(bytes);
      if (width !== (reference?.width ?? record.width) || height !== (reference?.height ?? record.height)) {
        throw new Error("Image dimensions do not match record");
      }
      return new Response(new Uint8Array(bytes), {
        headers: {
          ...privateHeaders,
          "Content-Type": "image/png",
          "Content-Disposition": `${query.get("download") === "1" ? "attachment" : "inline"}; filename="${id}${reference ? "-reference-" + referenceIndex : variant === "result" ? "" : "-" + variant}.png"`,
        },
      });
    }

    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch (error) {
      if (missing(error)) return json({ records: [] });
      throw error;
    }
    const records: ImageRecord[] = [];
    const warnings: { id: string; reason: string }[] = [];
    for (const { name: id } of entries) {
      if (!validId.test(id)) continue;
      try {
        records.push(await readRecord(id));
      } catch (error) {
        warnings.push({ id, reason: missing(error) ? "记录缺失" : "记录损坏或不可读" });
      }
    }
    records.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return json({ records, ...(warnings.length ? { warnings } : {}) });
  } catch (error) {
    if (missing(error)) return json({ error: "图片记录或文件不存在。" }, 404);
    return json({ error: "图片记录读取失败，请检查本地作品文件。" }, 500);
  }
}

// Save a new local version from completed image bytes; no model request is made.
export async function POST(request: Request): Promise<Response> {
  const url = new URL(request.url), host = request.headers.get("host") ?? url.host, origin = request.headers.get("origin");
  if (origin && (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) || origin !== `${url.protocol}//${host}`)) return json({ error: "不接受其他站点发起的保存请求。" }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({ error: "请使用 JSON 提交保存内容。" }, 400);
  if (Number(request.headers.get("content-length")) > 16384) return json({ error: "保存内容过大。" }, 413);
  let data: { id: string; sourceId: string; description: string };
  try { data = JSON.parse(await request.text()); } catch { return json({ error: "JSON 格式无效。" }, 400); }
  if (!data || !validId.test(data.id) || !validId.test(data.sourceId) || data.id === data.sourceId
    || typeof data.description !== "string" || !data.description.trim() || data.description.length > 2000) return json({ error: "请选择已有图片，并填写 1 至 2000 字的作品说明。" }, 400);
  const description = data.description.trim();
  async function existing() {
    const saved = await readRecord(data.id);
    return saved.reused?.sourceId === data.sourceId && saved.reused?.description === description
      ? json({ record: saved }) : json({ error: "该保存编号已用于其他内容，请新建作品。" }, 409);
  }
  let staging: string | undefined;
  try {
    try { return await existing(); } catch (error) { if (!missing(error)) throw error; }
    const source = await readRecord(data.sourceId);
    if ((source.remix && source.remix.status !== "SUCCEED") || (source.creation && source.creation.status !== "SUCCEED")) return json({ error: "只能沿用已完成的图片。" }, 409);
    staging = path.join(process.cwd(), "data", "reuse-staging", randomUUID());
    await mkdir(staging, { recursive: true });
    for (const variant of ["result", ...(source.remix ? ["source", "foreground", "mask", "background"] : [])]) {
      const image = await GET(new Request(`${url.origin}/api/images?id=${source.id}&file=1&variant=${variant}`));
      if (!image.ok) {
        if (variant !== "result" && image.status === 404) continue;
        return json({ error: "来源图片缺失或无法读取，未保存新作品。" }, image.status);
      }
      const file = ({ result: "image", source: "source", foreground: "foreground", mask: "mask", background: "background" } as Record<string, string>)[variant];
      await writeFile(path.join(staging, `${file}.png`), new Uint8Array(await image.arrayBuffer()), { flag: "wx" });
    }
    for (const [index, reference] of (source.creation?.references ?? []).entries()) {
      const image = await GET(new Request(`${url.origin}/api/images?id=${source.id}&file=1&reference=${index}`));
      if (!image.ok) return json({ error: "来源参考图无法读取，未保存新作品。" }, image.status);
      await writeFile(path.join(staging, reference.file), new Uint8Array(await image.arrayBuffer()), { flag: "wx" });
    }
    const saved: ImageRecord = { ...source, id: data.id, createdAt: new Date().toISOString(), reused: { sourceId: source.id, description } };
    await writeFile(path.join(staging, "record.json"), JSON.stringify(saved, null, 2) + "\n", { flag: "wx" });
    try { await rename(staging, path.join(root, saved.id)); }
    catch (error) { if (error instanceof Error && "code" in error && ["EEXIST", "ENOTEMPTY"].includes(String(error.code))) return await existing(); throw error; }
    return json({ record: saved }, 201);
  } catch (error) {
    return missing(error) ? json({ error: "来源图片或记录不存在。" }, 404) : json({ error: "保存未完成，原有图片未改动。" }, 500);
  } finally {
    if (staging) await rm(staging, { recursive: true, force: true });
  }
}
