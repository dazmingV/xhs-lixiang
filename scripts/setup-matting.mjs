import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const destination = path.join(process.cwd(), "data", "models", "u2netp.onnx");
const checksum = "8e83ca70e441ab06c318d82300c84806";
let bytes;
try { bytes = await readFile(destination); } catch (error) {
  if (error.code !== "ENOENT") throw error;
}
if (!bytes) {
  const response = await fetch("https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx", {
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok) throw new Error(`模型下载失败：HTTP ${response.status}`);
  bytes = Buffer.from(await response.arrayBuffer());
}
if (createHash("md5").update(bytes).digest("hex") !== checksum) {
  throw new Error("抠图模型校验不符，未写入模型文件。");
}
await mkdir(path.dirname(destination), { recursive: true });
await writeFile(destination, bytes, { flag: "wx" }).catch((error) => {
  if (error.code !== "EEXIST") throw error;
});
console.log("本地抠图模型已就绪，文件校验通过。");
