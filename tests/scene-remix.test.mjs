import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile, utimes } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, afterEach, test } from "node:test";
import sharp from "sharp";

const project = process.cwd();
await mkdir(path.join(project, ".tmp", "remix-tests"), { recursive: true });
const sandbox = await mkdtemp(path.join(project, ".tmp", "remix-tests", "run-"));
process.chdir(sandbox);
const load = (name) => import(pathToFileURL(path.join(project, name)));
const { validateScene, scenePrompts } = await load("src/lib/scene-options.ts");
const { normalizeSource, largestRegion, composeScene } = await load("src/lib/subject-matting.ts");
const { generateRemix, pollRemix } = await load("src/lib/scene-remix.ts");
const { GET, POST } = await load("src/app/api/remix/route.ts");
const originalFetch = globalThis.fetch;
const originalKey = process.env.MODELSCOPE_API_KEY;
const originalToken = process.env.MODELSCOPE_TOKEN;
const originalFile = process.env.MODELSCOPE_TOKEN_FILE;
delete process.env.MODELSCOPE_API_KEY;
delete process.env.MODELSCOPE_TOKEN;
delete process.env.MODELSCOPE_TOKEN_FILE;
afterEach(() => { globalThis.fetch = originalFetch; delete process.env.MODELSCOPE_API_KEY; });
after(async () => {
  globalThis.fetch = originalFetch;
  for (const [name, value] of [["MODELSCOPE_API_KEY", originalKey], ["MODELSCOPE_TOKEN", originalToken], ["MODELSCOPE_TOKEN_FILE", originalFile]]) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
  process.chdir(project);
  await rm(sandbox, { recursive: true, force: true });
});

const scene = { sourceTime: "day", sourcePlace: "outdoors", targetTime: "night", targetPlace: "garage", details: "安静、柔和顶灯" };
const bounds = { left: 64, top: 128, width: 128, height: 64 };
const png = await sharp({ create: { width: 256, height: 256, channels: 3, background: "#c83232" } }).png().toBuffer();
const background = await sharp({ create: { width: 256, height: 256, channels: 3, background: "#287828" } }).png().toBuffer();
const maskRaw = Buffer.alloc(256 * 256);
for (let y = 128; y < 192; y++) for (let x = 64; x < 192; x++) maskRaw[y * 256 + x] = 255;
const mask = await sharp(maskRaw, { raw: { width: 256, height: 256, channels: 1 } }).png().toBuffer();
let sequence = 1;
async function fixture(status = "PREPARED") {
  const id = `aaaaaaaa-aaaa-4aaa-8aaa-${String(sequence++).padStart(12, "0")}`;
  const folder = path.join(sandbox, "data/works", id);
  await mkdir(folder, { recursive: true });
  const record = { id, createdAt: new Date().toISOString(), model: "Tongyi-MAI/Z-Image-Turbo", prompt: "背景提示词\n原样保留", width: 256, height: 256,
    parameters: { size: "模型默认", quality: "模型默认" }, referenceImages: ["source.png"],
    remix: { status, scene, bounds, editPrompt: "跨平台指令", inputHash: "a".repeat(64), ...(status === "PENDING" ? { taskId: "mock-task" } : {}) } };
  await Promise.all([writeFile(path.join(folder, "record.json"), JSON.stringify(record)), writeFile(path.join(folder, "source.png"), png), writeFile(path.join(folder, "mask.png"), mask)]);
  return { id, folder, record };
}
const req = (body) => new Request("http://localhost/api/remix", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("scene changes require both time and location to differ", () => {
  validateScene(scene);
  assert.throws(() => validateScene({ ...scene, targetTime: "day" }));
  assert.throws(() => validateScene({ ...scene, targetPlace: "outdoors" }));
  assert.throws(() => validateScene({ ...scene, details: "x".repeat(401) }));
  const prompts = scenePrompts(scene, 760, 1280);
  assert.match(prompts.background, /不生成任何汽车/);
  assert.match(prompts.background, /夜晚的车库/);
  assert.doesNotMatch(prompts.background, /\d|%/);
  assert.match(prompts.background, /封闭室内的空车库/);
  assert.match(prompts.edit, /保持车辆原拍摄角度/);
  assert.notEqual(prompts.edit, prompts.background);
});

test("upload normalizes real raster data and rejects invalid or small images", async () => {
  const result = await normalizeSource(png);
  assert.equal(result.info.width, 256);
  assert.equal(result.info.height, 256);
  await assert.rejects(normalizeSource(Buffer.from("not an image")));
  await assert.rejects(normalizeSource(Buffer.alloc(12 * 1024 * 1024 + 1)));
  const small = await sharp({ create: { width: 20, height: 20, channels: 3, background: "white" } }).png().toBuffer();
  await assert.rejects(normalizeSource(small));
});

test("subject mask rejects empty masks and drops disconnected background noise", () => {
  const values = new Uint8Array(400);
  for (let y = 4; y < 10; y++) for (let x = 4; x < 10; x++) values[y * 20 + x] = 255;
  values[399] = 255;
  const result = largestRegion(values, 20, 20);
  assert.equal(result[6 * 20 + 6], 255);
  assert.equal(result[399], 0);
  assert.throws(() => largestRegion(new Uint8Array(400), 20, 20));
});

test("composition preserves subject geometry and pixels while replacing only background", async () => {
  const result = await composeScene(png, mask, background, "day", bounds);
  const raw = await sharp(result.image).removeAlpha().raw().toBuffer();
  const source = await sharp(png).raw().toBuffer();
  const outside = 2 * 256 * 3 + 2 * 3;
  const inside = 160 * 256 * 3 + 100 * 3;
  assert.deepEqual(raw.subarray(inside, inside + 3), source.subarray(inside, inside + 3));
  assert.notDeepEqual(raw.subarray(outside, outside + 3), source.subarray(outside, outside + 3));
  const night = await composeScene(png, mask, background, "night", bounds);
  const darker = await sharp(night.image).removeAlpha().raw().toBuffer();
  assert.ok(darker[inside] < raw[inside]);
});

test("API rejects cross-site requests, malformed data, excessive size and invalid IDs", async () => {
  assert.equal((await POST(new Request("http://localhost/api/remix", { method: "POST", headers: { Origin: "https://other.example" } }))).status, 403);
  assert.equal((await POST(new Request("http://localhost:3217/api/remix", { method: "POST", headers: { Origin: "http://127.0.0.1:3217", Host: "127.0.0.1:3217" } }))).status, 400);
  assert.equal((await POST(new Request("http://localhost:3217/api/remix", { method: "POST", headers: { Origin: "http://other.example:3217", Host: "other.example:3217" } }))).status, 403);
  assert.equal((await POST(req(null))).status, 400);
  assert.equal((await POST(req({ action: "unknown" }))).status, 400);
  assert.equal((await POST(new Request("http://localhost/api/remix", { method: "POST", headers: { "Content-Length": String(14 * 1024 * 1024) } }))).status, 413);
  assert.equal((await GET(new Request("http://localhost/api/remix?id=.."))).status, 400);
  const status = await (await GET(new Request("http://localhost/api/remix"))).json();
  assert.deepEqual(status, { modelReady: false, providerConfigured: false });
});

test("missing credentials fail before any external submission", async () => {
  const f = await fixture();
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("unexpected external call"); };
  const response = await POST(req({ action: "generate", id: f.id }));
  assert.equal(response.status, 503);
  assert.equal(calls, 0);
  assert.equal(JSON.parse(await readFile(path.join(f.folder, "record.json"))).remix.status, "PREPARED");
});

test("concurrent repeated submissions create exactly one provider task", async () => {
  const f = await fixture();
  process.env.MODELSCOPE_API_KEY = "test-only-placeholder";
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    calls++;
    assert.equal(JSON.parse(options.body).prompt, f.record.prompt);
    return Response.json({ task_id: "mock-task" });
  };
  await Promise.all([generateRemix(f.id), generateRemix(f.id)]);
  assert.equal(calls, 1);
  assert.equal((await generateRemix(f.id)).remix.status, "PENDING");
  assert.equal(calls, 1);
});

test("successful polling downloads without forwarding token and saves image with exact prompt", async () => {
  const f = await fixture("PENDING");
  process.env.MODELSCOPE_API_KEY = "test-only-placeholder";
  globalThis.fetch = async (url, options) => {
    assert.notEqual(options.method, "POST");
    if (String(url).includes("/tasks/")) return Response.json({ task_status: "SUCCEED", output_images: ["https://test.oss-cn-hangzhou.aliyuncs.com/image.png"] });
    assert.equal(options.headers, undefined);
    return new Response(background, { headers: { "Content-Type": "image/png" } });
  };
  const done = await pollRemix(f.id);
  assert.equal(done.remix.status, "SUCCEED");
  assert.equal(done.prompt, f.record.prompt);
  assert.ok((await readFile(path.join(f.folder, "image.png"))).length > 0);
});

test("provider failure keeps prompt and cannot trigger an automatic new submission", async () => {
  const f = await fixture("PENDING");
  process.env.MODELSCOPE_API_KEY = "test-only-placeholder";
  let calls = 0;
  globalThis.fetch = async (_url, options) => { calls++; assert.notEqual(options.method, "POST"); return Response.json({ task_status: "FAILED" }); };
  const result = await pollRemix(f.id);
  assert.equal(result.remix.status, "FAILED");
  assert.equal(result.prompt, f.record.prompt);
  await generateRemix(f.id);
  assert.equal(calls, 1);
});

test("lost submission response is recorded as unknown and is never resubmitted", async () => {
  const f = await fixture();
  process.env.MODELSCOPE_API_KEY = "test-only-placeholder";
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("timeout"); };
  assert.equal((await generateRemix(f.id)).remix.status, "UNKNOWN");
  await generateRemix(f.id);
  assert.equal(calls, 1);
});

test("interrupted submitting state becomes unknown rather than generating again", async () => {
  const f = await fixture("SUBMITTING");
  const old = new Date(Date.now() - 120000);
  await utimes(path.join(f.folder, "record.json"), old, old);
  globalThis.fetch = async () => { throw new Error("must not request provider"); };
  assert.equal((await pollRemix(f.id)).remix.status, "UNKNOWN");
});
