import sharp from "sharp";
import * as ort from "onnxruntime-web";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

export type SubjectBox = { left: number; top: number; width: number; height: number };
let session: Promise<ort.InferenceSession> | undefined;

async function modelSession() {
  if (!session) {
    session = (async () => {
      const model = await readFile(path.join(process.cwd(), "data/models/u2netp.onnx"));
      if (createHash("md5").update(model).digest("hex") !== "8e83ca70e441ab06c318d82300c84806") {
        throw new Error("抠图模型校验失败，请运行 npm run setup:matting。");
      }
      ort.env.wasm.numThreads = 1;
      return ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
    })().catch((error) => { session = undefined; throw error; });
  }
  return session;
}

export async function normalizeSource(bytes: Buffer) {
  if (!bytes.length || bytes.length > 12 * 1024 * 1024) throw new Error("图片须在 12 MB 以内。");
  const image = sharp(bytes, { limitInputPixels: 16_000_000 });
  const metadata = await image.metadata();
  if (!["png", "jpeg", "webp"].includes(metadata.format ?? "") || (metadata.pages ?? 1) > 1) {
    throw new Error("请上传静态 PNG、JPEG 或 WebP 图片。");
  }
  if (!metadata.width || !metadata.height || Math.min(metadata.width, metadata.height) < 256) {
    throw new Error("图片宽高均须至少为 256 像素。");
  }
  return image.rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" }).removeAlpha().png().toBuffer({ resolveWithObject: true });
}

// Keep the largest salient region; a user box can isolate a vehicle in a busy image.
export function largestRegion(values: Uint8Array, width: number, height: number) {
  const visited = new Uint8Array(values.length);
  let largest: number[] = [];
  for (let start = 0; start < values.length; start++) {
    if (visited[start] || values[start] < 128) continue;
    const region = [start];
    visited[start] = 1;
    for (let cursor = 0; cursor < region.length; cursor++) {
      const index = region[cursor], x = index % width, y = Math.floor(index / width);
      for (const next of [x > 0 ? index - 1 : -1, x + 1 < width ? index + 1 : -1,
        y > 0 ? index - width : -1, y + 1 < height ? index + width : -1]) {
        if (next >= 0 && !visited[next] && values[next] >= 128) { visited[next] = 1; region.push(next); }
      }
    }
    if (region.length > largest.length) largest = region;
  }
  if (largest.length < values.length * 0.005 || largest.length > values.length * 0.95) {
    throw new Error("未能可靠分离主体，请重新框选车辆或换一张清晰照片。");
  }
  const allowed = new Uint8Array(values.length);
  for (const index of largest) {
    const x = index % width, y = Math.floor(index / width);
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      if (x + dx >= 0 && x + dx < width && y + dy >= 0 && y + dy < height) allowed[(y + dy) * width + x + dx] = 1;
    }
  }
  return Uint8Array.from(values, (value, index) => allowed[index] ? Math.round(Math.max(0, Math.min(1, (value - 65) / 150)) * 255) : 0);
}

export async function separateSubject(source: Buffer, box?: SubjectBox) {
  const metadata = await sharp(source).metadata();
  const width = metadata.width!, height = metadata.height!;
  const crop = box ? {
    left: Math.max(0, Math.floor(box.left * width)), top: Math.max(0, Math.floor(box.top * height)),
    width: Math.max(1, Math.floor(box.width * width)), height: Math.max(1, Math.floor(box.height * height)),
  } : { left: 0, top: 0, width, height };
  crop.width = Math.min(crop.width, width - crop.left);
  crop.height = Math.min(crop.height, height - crop.top);
  const pixels = await sharp(source).extract(crop).resize(320, 320, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const input = new Float32Array(3 * 320 * 320);
  const mean = [0.485, 0.456, 0.406], deviation = [0.229, 0.224, 0.225];
  let max = 1;
  for (const value of pixels) max = Math.max(max, value);
  for (let index = 0; index < 320 * 320; index++) for (let channel = 0; channel < 3; channel++) {
    input[channel * 320 * 320 + index] = (pixels[index * 3 + channel] / max - mean[channel]) / deviation[channel];
  }
  const runtime = await modelSession();
  const outputs = await runtime.run({ [runtime.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, 320, 320]) });
  const prediction = outputs[runtime.outputNames[0]].data as Float32Array;
  let minimum = Infinity, maximum = -Infinity;
  for (const value of prediction) { minimum = Math.min(minimum, value); maximum = Math.max(maximum, value); }
  const mask = largestRegion(Uint8Array.from(prediction, (value) => Math.round((value - minimum) / Math.max(1e-6, maximum - minimum) * 255)), 320, 320);
  const cropMask = await sharp(Buffer.from(mask), { raw: { width: 320, height: 320, channels: 1 } })
    .resize(crop.width, crop.height, { fit: "fill" }).png().toBuffer();
  const fullMask = await sharp({ create: { width, height, channels: 3, background: "black" } })
    .composite([{ input: cropMask, left: crop.left, top: crop.top }]).greyscale().removeAlpha().raw().toBuffer();
  const rgb = await sharp(source).removeAlpha().raw().toBuffer();
  const rgba = Buffer.alloc(width * height * 4);
  let left = width, top = height, right = 0, bottom = 0;
  for (let index = 0; index < width * height; index++) {
    rgba[index * 4] = rgb[index * 3]; rgba[index * 4 + 1] = rgb[index * 3 + 1]; rgba[index * 4 + 2] = rgb[index * 3 + 2];
    rgba[index * 4 + 3] = fullMask[index];
    if (fullMask[index] > 128) {
      left = Math.min(left, index % width); right = Math.max(right, index % width);
      top = Math.min(top, Math.floor(index / width)); bottom = Math.max(bottom, Math.floor(index / width));
    }
  }
  return {
    mask: await sharp(fullMask, { raw: { width, height, channels: 1 } }).png().toBuffer(),
    foreground: await sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer(),
    bounds: { left, top, width: right - left + 1, height: bottom - top + 1 },
  };
}

export async function composeScene(source: Buffer, mask: Buffer, background: Buffer, time: string, bounds: SubjectBox) {
  const { width, height } = await sharp(source).metadata();
  const alpha = await sharp(mask).greyscale().removeAlpha().raw().toBuffer();
  const adjusted = await sharp(source).removeAlpha().modulate({ brightness: time === "night" ? 0.72 : time === "dusk" ? 0.9 : 1, saturation: time === "dusk" ? 0.96 : 1 }).raw().toBuffer();
  const foreground = Buffer.alloc(width! * height! * 4);
  for (let i = 0; i < alpha.length; i++) {
    foreground[i * 4] = adjusted[i * 3]; foreground[i * 4 + 1] = adjusted[i * 3 + 1]; foreground[i * 4 + 2] = adjusted[i * 3 + 2]; foreground[i * 4 + 3] = alpha[i];
  }
  const shadow = Buffer.from(`<svg width="${width}" height="${height}"><defs><filter id="b"><feGaussianBlur stdDeviation="${Math.max(2, width! / 100)}"/></filter></defs><ellipse cx="${bounds.left + bounds.width / 2}" cy="${bounds.top + bounds.height - 2}" rx="${bounds.width * 0.47}" ry="${Math.max(3, bounds.height * 0.045)}" fill="black" opacity="0.32" filter="url(#b)"/></svg>`);
  const backgroundImage = await sharp(background, { limitInputPixels: 20_000_000 }).resize(width, height, { fit: "cover" }).png().toBuffer();
  return { background: backgroundImage, image: await sharp(backgroundImage).composite([
    { input: shadow }, { input: foreground, raw: { width: width!, height: height!, channels: 4 } },
  ]).png().toBuffer() };
}
