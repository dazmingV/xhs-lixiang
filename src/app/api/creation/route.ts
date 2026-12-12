import { creationReady, prepareCreation, regenerateCreation, generateCreation, pollCreation, CreationError } from "../../../lib/image-creation.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
const fail = (error: unknown) => json({ error: error instanceof CreationError ? error.message : "图片创作未完成，已有输入和结果已保留。" }, error instanceof CreationError ? error.status : 500);

export async function GET(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get("id");
    return id ? json({ record: await pollCreation(id) }) : json(await creationReady());
  } catch (error) { return fail(error); }
}
export async function POST(request: Request) {
  const origin = request.headers.get("origin"), url = new URL(request.url), host = request.headers.get("host") ?? url.host;
  if (origin && (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) || origin !== `${url.protocol}//${host}`)) return json({ error: "不接受其他站点发起的生成请求。" }, 403);
  if (Number(request.headers.get("content-length")) > 13 * 1024 * 1024) return json({ error: "上传内容超过大小限制。" }, 413);
  try {
    if (request.headers.get("content-type")?.startsWith("application/json")) {
      let data;
      try { data = await request.json(); } catch { throw new CreationError("JSON 格式无效。"); }
      if (!data || typeof data.id !== "string") throw new CreationError("请求参数无效。");
      if (data.action === "generate") {
        if (typeof data.version !== "string" || typeof data.prompt !== "string") throw new CreationError("请核对准备内容后再确认生成。");
        return json({ record: await generateCreation(data.id, { version: data.version, prompt: data.prompt }) });
      }
      if (data.action === "regenerate" && typeof data.sourceId === "string") {
        const result = await regenerateCreation(data.id, data.sourceId);
        return json({ record: result.record }, result.created ? 201 : 200);
      }
      throw new CreationError("请求参数无效。");
    }
    if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) throw new CreationError("请提交描述与可选参考图。");
    const data = await request.formData(), id = data.get("id"), description = data.get("description"), image = data.get("image");
    if (typeof id !== "string" || typeof description !== "string") throw new CreationError("请填写画面描述。");
    if (image !== null && !(image instanceof File)) throw new CreationError("参考图片格式无效。");
    if (image instanceof File && image.size > 12 * 1024 * 1024) throw new CreationError("参考图须在 12 MB 以内。", 413);
    return json({ record: await prepareCreation(id, description, image instanceof File ? { bytes: Buffer.from(await image.arrayBuffer()), name: image.name } : undefined) });
  } catch (error) { return fail(error); }
}
