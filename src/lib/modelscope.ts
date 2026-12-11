import { readFile } from "node:fs/promises";

const api = "https://api-inference.modelscope.cn/v1";
export const backgroundModel = "Tongyi-MAI/Z-Image-Turbo";

export async function modelscopeToken(): Promise<string> {
  const direct = process.env.MODELSCOPE_API_KEY || process.env.MODELSCOPE_TOKEN;
  if (direct?.trim()) return direct.trim();
  if (process.env.MODELSCOPE_TOKEN_FILE) {
    const data = await readFile(process.env.MODELSCOPE_TOKEN_FILE, "utf8");
    const tokens = [...new Set(data.match(/\bms-[A-Za-z0-9_-]{12,}/g) ?? [])];
    if (tokens.length === 1) return tokens[0];
  }
  throw new Error("魔搭凭据未配置，请在服务端设置 MODELSCOPE_TOKEN_FILE 或 MODELSCOPE_API_KEY。");
}

async function request(path: string, body?: object) {
  const token = await modelscopeToken();
  const response = await fetch(api + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json",
      ...(body ? { "X-ModelScope-Async-Mode": "true" } : { "X-ModelScope-Task-Type": "image_generation" }) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`魔搭接口返回 HTTP ${response.status}，未自动重新提交。`);
  return response.json();
}

export async function submitBackground(prompt: string): Promise<string> {
  const data = await request("/images/generations", { model: backgroundModel, prompt });
  if (typeof data.task_id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(data.task_id)) {
    throw new Error("魔搭提交结果未确认，请到平台核对，系统不会自动重新提交。");
  }
  return data.task_id;
}

export async function backgroundStatus(id: string) {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new Error("任务编号无效。");
  return request("/tasks/" + encodeURIComponent(id));
}

export async function downloadBackground(url: string): Promise<Buffer> {
  const parsed = new URL(url);
  // Only fetch HTTPS outputs from the provider's storage, never forward its token.
  if (parsed.protocol !== "https:" || parsed.username || parsed.password
    || ![".aliyuncs.com", ".modelscope.cn", ".modelscope.ai", ".alicdn.com"].some((suffix) => parsed.hostname.endsWith(suffix))) {
    throw new Error("返回图片的存储地址不在允许范围内。");
  }
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) throw new Error("背景图片下载失败，可继续查询同一任务。");
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (!response.body) throw new Error("背景图片为空。");
  const reader = response.body.getReader();
  while (true) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    size += chunk.byteLength;
    if (size > 30 * 1024 * 1024) { await reader.cancel(); throw new Error("背景图片超过大小限制。"); }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
