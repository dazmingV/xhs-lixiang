import { prepareRemix, generateRemix, pollRemix, readiness, RemixError } from "../../../lib/scene-remix.ts";
import type { Scene } from "../../../lib/scene-options.ts";
import type { SubjectBox } from "../../../lib/subject-matting.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
function failure(error: unknown) {
  return json({ error: error instanceof RemixError ? error.message : "换景处理失败，请检查文件与服务配置，已有结果已保留。" }, error instanceof RemixError ? error.status : 500);
}

export async function GET(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get("id");
    return id ? json({ record: await pollRemix(id) }) : json(await readiness());
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  // NextURL normalizes 127.0.0.1 to localhost; Host preserves the browser's actual origin.
  const url = new URL(request.url);
  const host = request.headers.get("host") ?? url.host;
  const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host);
  if (origin && (!localHost || origin !== `${url.protocol}//${host}`)) return json({ error: "不接受其他站点发起的换景请求。" }, 403);
  if (Number(request.headers.get("content-length") ?? 0) > 13 * 1024 * 1024) return json({ error: "上传内容超过大小限制。" }, 413);
  try {
    if (request.headers.get("content-type")?.startsWith("application/json")) {
      let data;
      try { data = await request.json(); } catch { throw new RemixError("JSON 请求格式无效。"); }
      if (!data || data.action !== "generate" || typeof data.id !== "string") throw new RemixError("请求参数无效。");
      return json({ record: await generateRemix(data.id) });
    }
    if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) throw new RemixError("请上传图片文件。");
    const data = await request.formData();
    const file = data.get("image"), id = data.get("id");
    if (!(file instanceof File) || typeof id !== "string") throw new RemixError("请选择图片文件。");
    if (file.size > 12 * 1024 * 1024) throw new RemixError("图片须在 12 MB 以内。", 413);
    let scene: Scene, box: SubjectBox | undefined;
    try {
      scene = JSON.parse(String(data.get("scene")));
      box = data.get("box") ? JSON.parse(String(data.get("box"))) : undefined;
      if (!scene || typeof scene !== "object" || (box && typeof box !== "object")) throw new Error();
    } catch { throw new RemixError("场景或框选参数无效。"); }
    return json({ record: await prepareRemix(id, Buffer.from(await file.arrayBuffer()), file.name, scene, box) });
  } catch (error) { return failure(error); }
}
