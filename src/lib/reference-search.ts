import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { normalizeSource } from "./subject-matting.ts";
import { visionJSON } from "./modelscope.ts";
import { vehicleReferences } from "./vehicle-references.ts";
import type { CreationIntent, ReferenceView } from "./vehicle-profile.ts";

export type ReferenceSource = {
  label: string; source: "upload" | "catalog" | "web-search"; sourcePage?: string; originalUrl?: string;
  role: "subject" | "interior-guide" | "view-guide"; view: string; notes: string; sha256: string;
};
export type SelectedReference = { bytes: Buffer; width: number; height: number; source: ReferenceSource };

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const photoHost = /^(car[1-9]\.autoimg\.cn|img\d?\.pcauto\.com\.cn)$/;

export function trustedPhotoUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port || !photoHost.test(url.hostname)) {
    throw new Error("参考图地址不在已核对的汽车图库范围内。");
  }
  return url.href;
}

async function limitedFetch(url: string, max: number, kind: "photo" | "page" | "json") {
  const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://www.autohome.com.cn/" }, redirect: "error", signal: AbortSignal.timeout(20000) });
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || !response.body || (kind === "photo" && !type.startsWith("image/"))
    || (kind === "page" && !type.includes("text/html")) || (kind === "json" && !type.includes("json"))) {
    throw new Error("真实参考图库暂不可用，未发起图片生成。");
  }
  if (Number(response.headers.get("content-length")) > max) throw new Error("参考内容超过大小限制。");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > max) { await reader.cancel(); throw new Error("参考内容超过大小限制。"); }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function downloadReference(url: string) {
  return limitedFetch(trustedPhotoUrl(url), 12 * 1024 * 1024, "photo");
}

export function parseGalleryPage(html: string, expectedId: string, category: number, color: number) {
  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match) throw new Error("参考页面缺少可核对的车型信息。");
  const data = JSON.parse(match[1])?.props?.pageProps;
  if (data?.specId !== 71985 || data?.breadInfo?.specid !== 71985 || data?.breadInfo?.specname !== "2025款 Max 智能焕新版"
    || data?.colorId !== color || data?.typeId !== category || String(data?.imgInfo?.id) !== expectedId
    || String(data?.imgInfo?.specid) !== "71985" || typeof data?.imgInfo?.originalpic !== "string") {
    throw new Error("图库实际返回的车型或颜色与要求不符，不能作为参考。");
  }
  return trustedPhotoUrl(data.imgInfo.originalpic.replace(/^http:/, "https:"));
}

async function normalized(bytes: Buffer, source: Omit<ReferenceSource, "sha256">): Promise<SelectedReference> {
  const image = await normalizeSource(bytes);
  return { bytes: image.data, width: image.info.width, height: image.info.height, source: { ...source, sha256: digest(image.data) } };
}

export async function uploadedReference(bytes: Buffer, name: string, view: string): Promise<SelectedReference> {
  return normalized(bytes, { label: path.basename(name).slice(0, 120) || "上传原图", source: "upload", role: "subject", view, notes: "用户上传，未确认的年款或配置不能仅凭照片推断；按本次描述保留细节。" });
}

async function catalogReference(view: ReferenceView, role: ReferenceSource["role"]): Promise<SelectedReference | null> {
  const item = vehicleReferences.find((reference) => reference.view === view);
  if (!item) return null;
  let bytes: Buffer | undefined;
  try {
    const file = path.join(process.cwd(), "data/references/li-l6-2025-max-white-brown", item.file);
    const info = await lstat(file);
    if (info.isFile() && !info.isSymbolicLink() && info.size <= 12 * 1024 * 1024) {
      const local = await readFile(file);
      if (digest(local) === item.sha256) bytes = local;
    }
  } catch { /* A fresh checkout can retrieve the original public photo. */ }
  if (!bytes) {
    bytes = await downloadReference(item.originalUrl);
    if (digest(bytes) !== item.sha256) throw new Error("已整理参考图的内容已变化，请重新核对后再使用。");
  }
  return normalized(bytes, { label: item.label, source: "catalog", sourcePage: item.sourcePage, originalUrl: item.originalUrl, role, view, notes: item.notes });
}

// The site's own public gallery endpoint was verified from its current client code.
// Filters are rechecked on each detail page; a successful search is not enough evidence.
export async function searchGallery(intent: CreationIntent): Promise<SelectedReference> {
  const category = intent.category === "exterior" ? 1 : ["front-seats", "rear-seats"].includes(intent.view) ? 3 : 10;
  const color = intent.category === "exterior" ? 11073 : 4879;
  const query = new URLSearchParams({ pluginversion: "11.65.1", pm: "1", seriesid: "6950", specid: "71985", categoryid: String(category), colorid: String(color), isinner: intent.category === "interior" ? "1" : "0", pagesize: "8", pageindex: "1" });
  const endpoint = "https://car.app.autohome.com.cn/carbase/pic/getPicList?" + query;
  const data = JSON.parse((await limitedFetch(endpoint, 2 * 1024 * 1024, "json")).toString("utf8"));
  if (data.returncode !== 0 || !Array.isArray(data.result?.piclist)) throw new Error("图库没有返回可核对的真实照片。");
  const candidates = data.result.piclist.slice(0, 8).filter((item: { specid?: string; id?: string }) => String(item.specid) === "71985" && /^\d{1,12}$/.test(String(item.id)));
  const results = await Promise.allSettled(candidates.map(async (item: { id: string }) => {
    const sourcePage = `https://www.autohome.com.cn/cars/imgs-6950-71985-${category}-${color}/${item.id}.html`;
    const html = (await limitedFetch(sourcePage, 900000, "page")).toString("utf8");
    const originalUrl = parseGalleryPage(html, String(item.id), category, color);
    return normalized(await downloadReference(originalUrl), { label: intent.category === "exterior" ? "在线核对的白色 L6 Max 外观" : "在线核对的黑棕 L6 Max 内饰", source: "web-search", sourcePage, originalUrl, role: "subject", view: intent.view,
      notes: "已读取实际详情页，核对2025款Max及颜色分类；再按图片内容选择所需角度。" });
  }));
  const photos = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
  if (!photos.length) throw new Error("没有找到车型、颜色和来源均匹配的实拍，请补充对应角度的照片。");
  const thumbnails = await Promise.all(photos.map((photo) => sharp(photo.bytes).resize({ width: 512, height: 512, fit: "inside" }).png().toBuffer()));
  const decision = await visionJSON<{ index: number | null; reason: string }>(`以下${photos.length}张图都已从真实汽车图库下载，但角度和颜色可能不符合需求。选择一张完整覆盖${intent.view}的${intent.category}实拍，外观须为白色，内饰须为黑棕色而非橙色或白色。只看能观察到的内容；只看到局部、车被严重遮挡或颜色不符则不选。返回JSON {"index":从1开始的照片序号或null,"reason":"简短中文依据"}。没有合适角度返回null，不能随便挑一张冒充。目标角度${intent.view}。`, thumbnails);
  if (!Number.isInteger(decision.index) || decision.index! < 1 || decision.index! > photos.length || typeof decision.reason !== "string") {
    throw new Error("在线实拍未覆盖所需角度，请上传对应照片；未自由生成车辆。");
  }
  const selected = photos[decision.index! - 1];
  selected.source.notes += " 视觉筛选依据：" + decision.reason.slice(0, 400);
  return selected;
}

export async function selectReferences(intent: CreationIntent, upload?: { bytes: Buffer; name: string }) {
  const subject = upload ? await uploadedReference(upload.bytes, upload.name, intent.view)
    : await catalogReference(intent.view, "subject") ?? await searchGallery(intent);
  const references = [subject];
  if (upload && !intent.uploadedCoversView) {
    const view = await catalogReference(intent.view, "view-guide") ?? await searchGallery(intent);
    view.source.role = "view-guide";
    references.push(view);
  }
  if (intent.category === "exterior" && intent.needsInteriorGuide) {
    const guide = await catalogReference("dashboard", "interior-guide");
    if (!guide) throw new Error("缺少已核对的棕色内饰参考，未发起生成。");
    references.push(guide);
  }
  return references;
}
