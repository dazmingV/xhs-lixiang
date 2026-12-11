import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import type { ImageRecord } from "@/lib/image-record";
import { publicRemix } from "../../../lib/image-record.ts";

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
  // Return only public record fields, never arbitrary metadata or credentials.
  return {
    id: record.id,
    createdAt: record.createdAt,
    model: record.model,
    prompt: record.prompt,
    width: record.width,
    height: record.height,
    parameters: { size: record.parameters.size, quality: record.parameters.quality },
    referenceImages: record.referenceImages,
    ...(record.remix ? { remix: publicRemix(record.remix) } : {}),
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
  const files: Record<string, string> = { result: "image.png", source: "source.png", foreground: "foreground.png", mask: "mask.png", background: "background.png" };
  if (!Object.hasOwn(files, variant)) return json({ error: "图片类型无效。" }, 400);
  if ((id !== null && !validId.test(id)) || (wantsFile && !id)) {
    return json({ error: "图片记录编号无效。" }, 400);
  }

  try {
    if (id) {
      const record = await readRecord(id);
      if (!wantsFile) return json({ record });
      const imagePath = path.join(root, id, files[variant]);
      const info = await lstat(imagePath);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 30 * 1024 * 1024) {
        throw new Error("Invalid image file");
      }
      const bytes = await readFile(imagePath);
      if (bytes.length < 24 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
        throw new Error("Invalid PNG image");
      }
      if (bytes.readUInt32BE(16) !== record.width || bytes.readUInt32BE(20) !== record.height) {
        throw new Error("Image dimensions do not match record");
      }
      return new Response(new Uint8Array(bytes), {
        headers: {
          ...privateHeaders,
          "Content-Type": "image/png",
          "Content-Disposition": `${query.get("download") === "1" ? "attachment" : "inline"}; filename="${id}${variant === "result" ? "" : "-" + variant}.png"`,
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
    const records = await Promise.all(entries
      .filter((entry) => entry.isDirectory() && validId.test(entry.name))
      .map((entry) => readRecord(entry.name)));
    records.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return json({ records });
  } catch (error) {
    if (missing(error)) return json({ error: "图片记录或文件不存在。" }, 404);
    return json({ error: "图片记录读取失败，请检查本地作品文件。" }, 500);
  }
}
