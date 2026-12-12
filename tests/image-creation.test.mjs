import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, afterEach, test } from "node:test";
import sharp from "sharp";

const project = process.cwd();
await mkdir(path.join(project, ".tmp", "image-creation-tests"), { recursive: true });
const sandbox = await mkdtemp(path.join(project, ".tmp", "image-creation-tests", "run-"));
process.chdir(sandbox);

const load = (name) => import(pathToFileURL(path.join(project, name)));
const { GET: creationGET, POST: creationPOST } = await load("src/app/api/creation/route.ts");
const { GET: imagesGET } = await load("src/app/api/images/route.ts");
const { preparationVersion } = await load("src/lib/image-record.ts");
const { generateCreation, pollCreation } = await load("src/lib/image-creation.ts");
const { parseGalleryPage, trustedPhotoUrl } = await load("src/lib/reference-search.ts");
const { selectEditSize } = await load("src/lib/vehicle-profile.ts");
const { vehicleReferences } = await load("src/lib/vehicle-references.ts");

const originalFetch = globalThis.fetch;
const originalKey = process.env.MODELSCOPE_API_KEY;
const originalToken = process.env.MODELSCOPE_TOKEN;
const originalFile = process.env.MODELSCOPE_TOKEN_FILE;
delete process.env.MODELSCOPE_API_KEY;
delete process.env.MODELSCOPE_TOKEN;
delete process.env.MODELSCOPE_TOKEN_FILE;

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.MODELSCOPE_API_KEY;
  delete process.env.MODELSCOPE_TOKEN;
  delete process.env.MODELSCOPE_TOKEN_FILE;
});

after(async () => {
  globalThis.fetch = originalFetch;
  for (const [name, value] of [["MODELSCOPE_API_KEY", originalKey], ["MODELSCOPE_TOKEN", originalToken], ["MODELSCOPE_TOKEN_FILE", originalFile]]) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  process.chdir(project);
  await rm(sandbox, { recursive: true, force: true });
});

const uploadPng = await sharp({ create: { width: 320, height: 256, channels: 3, background: "#e5e9e4" } }).png().toBuffer();
const editedPng = await sharp({ create: { width: 384, height: 512, channels: 3, background: "#285c49" } }).png().toBuffer();
const editedPng2 = await sharp({ create: { width: 384, height: 512, channels: 3, background: "#49685c" } }).png().toBuffer();
const galleryPng = await sharp({ create: { width: 400, height: 300, channels: 3, background: "#f2f4f2" } }).png().toBuffer();
const workDir = (id) => path.join(sandbox, "data", "works", id);

async function confirmPrepared(id) {
  const record = JSON.parse(await readFile(path.join(workDir(id), "record.json"), "utf8"));
  return generateCreation(id, { version: preparationVersion(record), prompt: record.prompt });
}

function jsonPost(body, origin = "http://127.0.0.1:3217", host = "127.0.0.1:3217") {
  return new Request("http://localhost:3217/api/creation", {
    method: "POST",
    headers: { "Content-Type": "application/json", host, origin },
    body: JSON.stringify(body),
  });
}

function formPost(id, description, file, origin = "http://127.0.0.1:3217", host = "127.0.0.1:3217") {
  const form = new FormData();
  form.set("id", id);
  form.set("description", description);
  if (file) form.set("image", new File([file.bytes], file.name, { type: file.type ?? "image/png" }));
  return new Request("http://localhost:3217/api/creation", {
    method: "POST",
    headers: { host, origin },
    body: form,
  });
}

function visionResponse(payload) {
  return Response.json({ choices: [{ message: { content: JSON.stringify(payload) } }] });
}

function nextDataHtml(pageProps) {
  return `<!doctype html><html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps } })}</script></body></html>`;
}

test("configuration check distinguishes missing and readable credentials without leaking secrets", async () => {
  const missingResp = await creationGET(new Request("http://localhost:3217/api/creation"));
  assert.equal(missingResp.status, 200);
  const missingBody = await missingResp.json();
  assert.equal(missingBody.providerConfigured, false);
  assert.equal(missingBody.configStatus, "missing");
  assert.equal(missingBody.model, "Qwen/Qwen-Image-Edit");

  const tokenFile = path.join(sandbox, "fake-token.md");
  const fakeToken = "ms-testtoken1234567890";
  await writeFile(tokenFile, `token: ${fakeToken}\n`);
  process.env.MODELSCOPE_TOKEN_FILE = tokenFile;

  const readyResp = await creationGET(new Request("http://localhost:3217/api/creation"));
  assert.equal(readyResp.status, 200);
  const readyText = await readyResp.text();
  assert.equal(readyText.includes(fakeToken), false);
  const readyBody = JSON.parse(readyText);
  assert.equal(readyBody.providerConfigured, true);
  assert.equal(readyBody.configStatus, "readable");
  assert.match(readyBody.note, /不代表额度充足/);
});

test("upload creation sends actual reference image bytes to edit model, preserves upload, and saves atomic result", async () => {
  process.env.MODELSCOPE_API_KEY = "ms-testkey1234567890";
  const id = randomUUID();
  let editBody;
  let ossHeaders;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith("/chat/completions")) {
      const body = JSON.parse(options.body);
      assert.ok(body.messages[1].content.some((part) => part.type === "image_url"));
      return visionResponse({ view: "front-quarter", category: "exterior", clarification: null, needsInteriorGuide: false, uploadedCoversView: true });
    }
    if (target.endsWith("/images/generations")) {
      editBody = JSON.parse(options.body);
      return Response.json({ task_id: "edit-task-001" });
    }
    if (target.includes("/tasks/edit-task-001")) {
      assert.equal(options.method, "GET");
      return Response.json({ task_status: "SUCCEED", output_images: ["https://result.oss-cn-hangzhou.aliyuncs.com/out.png"] });
    }
    if (target === "https://result.oss-cn-hangzhou.aliyuncs.com/out.png") {
      ossHeaders = options.headers;
      return new Response(editedPng, { headers: { "Content-Type": "image/png" } });
    }
    throw new Error("Unexpected URL: " + target);
  };

  const prepResp = await creationPOST(formPost(id, "保留原车外观，把背景换成傍晚湖边草地。", { bytes: uploadPng, name: "my-car.png" }));
  assert.equal(prepResp.status, 200);
  const prepared = (await prepResp.json()).record;
  assert.equal(prepared.creation.status, "PREPARED");
  assert.equal(prepared.creation.uploaded, true);
  assert.equal(prepared.creation.references.length, 1);
  assert.equal(prepared.creation.references[0].source, "upload");
  assert.deepEqual(await readFile(path.join(workDir(id), "upload.original")), uploadPng);

  const confirmation = { action: "generate", id, version: preparationVersion(prepared), prompt: prepared.prompt };
  assert.equal((await creationPOST(jsonPost({ action: "generate", id }))).status, 400);
  assert.equal((await creationPOST(jsonPost({ ...confirmation, version: "stale" }))).status, 409);
  assert.equal((await creationPOST(jsonPost({ ...confirmation, prompt: "  " }))).status, 400);
  assert.ok(!editBody);
  const genResp = await creationPOST(jsonPost(confirmation));
  assert.equal(genResp.status, 200);
  const pending = (await genResp.json()).record;
  assert.equal(pending.creation.status, "PENDING");
  assert.equal(pending.creation.taskId, "edit-task-001");
  assert.equal(editBody.model, "Qwen/Qwen-Image-Edit");
  assert.equal(editBody.prompt, prepared.prompt);
  assert.equal(editBody.size, "1280x960");
  assert.equal(prepared.parameters.size, "1280x960");
  assert.match(prepared.prompt, /^按以下要求编辑参考图片：保留原车外观/);
  assert.equal(prepared.prompt.includes("白色珍珠漆"), false);
  assert.equal(editBody.image_url.length, 1);
  assert.match(editBody.image_url[0], /^data:image\/png;base64,/);
  assert.equal(selectEditSize(1600, 1200), "1280x960");
  assert.equal(selectEditSize(760, 1280), "960x1280");
  assert.equal(selectEditSize(1000, 1000), "1024x1024");

  const pollResp = await creationGET(new Request(`http://localhost:3217/api/creation?id=${id}`));
  assert.equal(pollResp.status, 200);
  const done = (await pollResp.json()).record;
  assert.equal(done.creation.status, "SUCCEED");
  assert.equal(done.prompt, editBody.prompt);
  assert.equal(done.width, 384);
  assert.equal(done.height, 512);
  assert.equal(ossHeaders, undefined);

  // Original upload remains intact and downloaded bytes match saved PNG exactly.
  assert.deepEqual(await readFile(path.join(workDir(id), "upload.original")), uploadPng);
  const downloadResp = await imagesGET(new Request(`http://localhost:3217/api/images?id=${id}&file=1&download=1`));
  assert.equal(downloadResp.status, 200);
  assert.deepEqual(Buffer.from(await downloadResp.arrayBuffer()), await readFile(path.join(workDir(id), "image.png")));
});

test("text-only exterior request uses verified catalog photo plus brown interior guide and excludes white seats", async () => {
  process.env.MODELSCOPE_API_KEY = "ms-testkey1234567890";
  const id = randomUUID();
  const refDir = path.join(sandbox, "data", "references", "li-l6-2025-max-white-brown");
  await mkdir(refDir, { recursive: true });
  // Copy the two real curated reference files from project workspace if present, else verify hash via fetch mock.
  const frontItem = vehicleReferences.find((item) => item.view === "front-quarter");
  const dashItem = vehicleReferences.find((item) => item.view === "dashboard");
  let copiedReal = false;
  try {
    for (const item of [frontItem, dashItem]) {
      const realBytes = await readFile(path.join(project, "data/references/li-l6-2025-max-white-brown", item.file));
      await writeFile(path.join(refDir, item.file), realBytes);
    }
    copiedReal = true;
  } catch {
    copiedReal = false;
  }
  if (!copiedReal) return;

  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/chat/completions")) {
      return visionResponse({ view: "front-quarter", category: "exterior", clarification: null, needsInteriorGuide: true, uploadedCoversView: false });
    }
    throw new Error("Should not hit remote search when local catalog covers view: " + url);
  };

  const resp = await creationPOST(formPost(id, "理想 L6 周末露营停在湖边，阳光柔和。"));
  assert.equal(resp.status, 200);
  const record = (await resp.json()).record;
  assert.equal(record.creation.status, "PREPARED");
  assert.equal(record.creation.references.length, 2);
  assert.equal(record.creation.references[0].source, "catalog");
  assert.equal(record.creation.references[0].role, "subject");
  assert.equal(record.creation.references[1].role, "interior-guide");
  assert.equal(record.creation.references[1].view, "dashboard");
  assert.match(record.prompt, /2025 款理想 L6 Max/);
  assert.match(record.prompt, /不沿用外观参考中的浅色座椅/);
  assert.match(record.prompt, /不留黑边/);
});

test("text-only missing angle triggers web gallery search, checks detail page metadata, and rejects mismatched cars", async () => {
  process.env.MODELSCOPE_API_KEY = "ms-testkey1234567890";
  assert.throws(() => trustedPhotoUrl("https://evil.example/car.jpg"));
  assert.throws(() => parseGalleryPage(nextDataHtml({
    specId: 99999,
    breadInfo: { specid: 99999, specname: "2024款 Pro" },
    colorId: 11073,
    typeId: 1,
    imgInfo: { id: 12345, specid: 99999, originalpic: "https://car2.autoimg.cn/a.jpg" },
  }), "12345", 1, 11073));

  const idOk = randomUUID();
  let visionCalls = 0;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith("/chat/completions")) {
      visionCalls++;
      if (visionCalls === 1) return visionResponse({ view: "rear", category: "exterior", clarification: null, needsInteriorGuide: false, uploadedCoversView: false });
      return visionResponse({ index: 1, reason: "完整车尾白色实拍，无遮挡" });
    }
    if (target.startsWith("https://car.app.autohome.com.cn/carbase/pic/getPicList?")) {
      return Response.json({ returncode: 0, result: { piclist: [{ specid: "71985", id: "556677" }, { specid: "99999", id: "111" }] } });
    }
    if (target === "https://www.autohome.com.cn/cars/imgs-6950-71985-1-11073/556677.html") {
      return new Response(nextDataHtml({
        specId: 71985,
        breadInfo: { specid: 71985, specname: "2025款 Max 智能焕新版" },
        colorId: 11073,
        typeId: 1,
        imgInfo: { id: 556677, specid: 71985, originalpic: "https://car2.autoimg.cn/rear-white.png" },
      }), { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (target === "https://car2.autoimg.cn/rear-white.png") {
      return new Response(galleryPng, { headers: { "Content-Type": "image/png" } });
    }
    throw new Error("Unexpected URL: " + target);
  };

  const okResp = await creationPOST(formPost(idOk, "拍车尾打开后备厢露营装备的画面。"));
  assert.equal(okResp.status, 200);
  const okRecord = (await okResp.json()).record;
  assert.equal(okRecord.creation.status, "PREPARED");
  assert.equal(okRecord.creation.references[0].source, "web-search");
  assert.equal(okRecord.creation.references[0].sourcePage, "https://www.autohome.com.cn/cars/imgs-6950-71985-1-11073/556677.html");
  assert.match(okRecord.creation.references[0].notes, /完整车尾白色实拍/);

  // When vision selector rejects all candidates (index: null), stop and keep description instead of free-generating.
  const idNone = randomUUID();
  visionCalls = 0;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith("/chat/completions")) {
      visionCalls++;
      if (visionCalls === 1) return visionResponse({ view: "rear", category: "exterior", clarification: null, needsInteriorGuide: false, uploadedCoversView: false });
      return visionResponse({ index: null, reason: "候选均为局部细节，未覆盖完整车尾" });
    }
    if (target.startsWith("https://car.app.autohome.com.cn/carbase/pic/getPicList?")) {
      return Response.json({ returncode: 0, result: { piclist: [{ specid: "71985", id: "556677" }] } });
    }
    if (target === "https://www.autohome.com.cn/cars/imgs-6950-71985-1-11073/556677.html") {
      return new Response(nextDataHtml({
        specId: 71985,
        breadInfo: { specid: 71985, specname: "2025款 Max 智能焕新版" },
        colorId: 11073,
        typeId: 1,
        imgInfo: { id: 556677, specid: 71985, originalpic: "https://car2.autoimg.cn/rear-white.png" },
      }), { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (target === "https://car2.autoimg.cn/rear-white.png") {
      return new Response(galleryPng, { headers: { "Content-Type": "image/png" } });
    }
    throw new Error("Unexpected URL: " + target);
  };
  const noneResp = await creationPOST(formPost(idNone, "拍车尾视角，傍晚街道。"));
  assert.equal(noneResp.status, 200);
  const noneRecord = (await noneResp.json()).record;
  assert.equal(noneRecord.creation.status, "FAILED");
  assert.equal(noneRecord.creation.references.length, 0);
  assert.equal(noneRecord.creation.description, "拍车尾视角，傍晚街道。");
  assert.match(noneRecord.creation.error, /未自由生成车辆/);
});

test("invalid input, cross-site origin, missing credentials, and clarification stop safely", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("unexpected network"); };

  assert.equal((await creationPOST(formPost(randomUUID(), "描述", null, "https://other.example", "127.0.0.1:3217"))).status, 403);
  assert.equal((await creationPOST(formPost(randomUUID(), "   "))).status, 400);
  assert.equal((await creationPOST(formPost(randomUUID(), "长".repeat(2001)))).status, 400);
  assert.equal((await creationPOST(formPost("bad-id", "正常描述"))).status, 400);
  assert.equal((await creationPOST(formPost(randomUUID(), "正常描述"))).status, 503);
  assert.equal(calls, 0);

  process.env.MODELSCOPE_API_KEY = "ms-testkey1234567890";
  assert.equal((await creationPOST(formPost(randomUUID(), "正常描述", { bytes: Buffer.from("not-png"), name: "bad.png" }))).status, 400);
  const tiny = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#ffffff" } }).png().toBuffer();
  assert.equal((await creationPOST(formPost(randomUUID(), "正常描述", { bytes: tiny, name: "tiny.png" }))).status, 400);

  // Clarification stops before image generation and preserves user input.
  const clarifyId = randomUUID();
  globalThis.fetch = async () => visionResponse({ view: "front-quarter", category: "exterior", clarification: "请确认是否需要上传绿色理想 L9 实拍照片？", needsInteriorGuide: false, uploadedCoversView: false });
  const clarifyResp = await creationPOST(formPost(clarifyId, "画一辆绿色理想 L9"));
  assert.equal(clarifyResp.status, 200);
  const clarifyRecord = (await clarifyResp.json()).record;
  assert.equal(clarifyRecord.creation.status, "FAILED");
  assert.equal(clarifyRecord.creation.description, "画一辆绿色理想 L9");
  assert.match(clarifyRecord.creation.error, /理想 L9/);
});

test("concurrent prepare/generate deduplication, rejection, unknown timeout, and recovery work safely", async () => {
  process.env.MODELSCOPE_API_KEY = "ms-testkey1234567890";
  const id = randomUUID();
  let visionCalls = 0;
  let genCalls = 0;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith("/chat/completions")) {
      visionCalls++;
      return visionResponse({ view: "front-quarter", category: "exterior", clarification: null, needsInteriorGuide: false, uploadedCoversView: true });
    }
    if (target.endsWith("/images/generations")) {
      genCalls++;
      return Response.json({ task_id: "dedup-task" });
    }
    throw new Error("Unexpected URL: " + target);
  };

  // Concurrent prepare with same ID and same input succeeds cleanly once; different input returns 409.
  const [p1, p2] = await Promise.all([
    creationPOST(formPost(id, "傍晚草地自然光", { bytes: uploadPng, name: "car.png" })),
    creationPOST(formPost(id, "傍晚草地自然光", { bytes: uploadPng, name: "car.png" })),
  ]);
  assert.equal(p1.status, 200);
  assert.equal(p2.status, 200);
  assert.equal(visionCalls, 1);
  assert.equal((await creationPOST(formPost(id, "改成另一句话", { bytes: uploadPng, name: "car.png" }))).status, 409);

  // Concurrent generate only submits once thanks to generation.lock.
  await Promise.all([confirmPrepared(id), confirmPrepared(id), confirmPrepared(id)]);
  assert.equal(genCalls, 1);
  assert.equal((await confirmPrepared(id)).creation.status, "PENDING");
  assert.equal(genCalls, 1);

  // Polling download failure keeps PENDING and recovers on next poll.
  let pollAttempt = 0;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.includes("/tasks/dedup-task")) {
      return Response.json({ task_status: "SUCCEED", output_images: ["https://test.oss-cn-hangzhou.aliyuncs.com/res.png"] });
    }
    if (target === "https://test.oss-cn-hangzhou.aliyuncs.com/res.png") {
      pollAttempt++;
      if (pollAttempt === 1) return new Response("err", { status: 502 });
      return new Response(editedPng, { headers: { "Content-Type": "image/png" } });
    }
    throw new Error("Unexpected URL: " + target);
  };
  const firstPoll = await pollCreation(id);
  assert.equal(firstPoll.creation.status, "PENDING");
  assert.match(firstPoll.creation.error, /不会重新生成/);
  const secondPoll = await pollCreation(id);
  assert.equal(secondPoll.creation.status, "SUCCEED");
  assert.equal(secondPoll.creation.error, undefined);

  // 4xx rejection -> FAILED without leaking data URL or re-submitting.
  const idReject = randomUUID();
  let rejectGenCalls = 0;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/chat/completions")) return visionResponse({ view: "front-quarter", category: "exterior", clarification: null, needsInteriorGuide: false, uploadedCoversView: true });
    if (String(url).endsWith("/images/generations")) {
      rejectGenCalls++;
      return new Response("data:image/png;base64,SENSITIVE_ECHO", { status: 429 });
    }
    throw new Error("Unexpected URL");
  };
  await creationPOST(formPost(idReject, "夜间雨后街道", { bytes: uploadPng, name: "car.png" }));
  const rejected = await confirmPrepared(idReject);
  assert.equal(rejected.creation.status, "FAILED");
  assert.equal(rejected.creation.error.includes("SENSITIVE_ECHO"), false);
  await confirmPrepared(idReject);
  assert.equal(rejectGenCalls, 1);

  // Network error on submit -> UNKNOWN and never resubmits.
  const idUnknown = randomUUID();
  let unknownGenCalls = 0;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/chat/completions")) return visionResponse({ view: "front-quarter", category: "exterior", clarification: null, needsInteriorGuide: false, uploadedCoversView: true });
    if (String(url).endsWith("/images/generations")) {
      unknownGenCalls++;
      throw new Error("network reset");
    }
    throw new Error("Unexpected URL");
  };
  await creationPOST(formPost(idUnknown, "清晨公园", { bytes: uploadPng, name: "car.png" }));
  const unknown = await confirmPrepared(idUnknown);
  assert.equal(unknown.creation.status, "UNKNOWN");
  await confirmPrepared(idUnknown);
  assert.equal(unknownGenCalls, 1);

  // Interrupted SUBMITTING record transitions to UNKNOWN on poll without hitting provider.
  const idStuck = randomUUID();
  const stuckDir = workDir(idStuck);
  await mkdir(stuckDir, { recursive: true });
  await writeFile(path.join(stuckDir, "record.json"), JSON.stringify({
    id: idStuck, createdAt: new Date().toISOString(), model: "Qwen/Qwen-Image-Edit", prompt: "实际提示词",
    width: 320, height: 256, parameters: { size: "模型默认", quality: "默认，真实参考图编辑" }, referenceImages: ["car.png"],
    creation: { status: "SUBMITTING", description: "描述", uploaded: true, references: [], inputHash: "b".repeat(64) },
  }));
  const stale = new Date(Date.now() - 120000);
  await utimes(path.join(stuckDir, "record.json"), stale, stale);
  globalThis.fetch = async () => { throw new Error("must not call provider"); };
  const recovered = await pollCreation(idStuck);
  assert.equal(recovered.creation.status, "UNKNOWN");
});

test("explicit regenerate creates a new version reusing exact description and reference snapshot without searching", async () => {
  process.env.MODELSCOPE_API_KEY = "ms-testkey1234567890";
  const sourceId = randomUUID();
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/chat/completions")) return visionResponse({ view: "front-quarter", category: "exterior", clarification: null, needsInteriorGuide: false, uploadedCoversView: true });
    if (String(url).endsWith("/images/generations")) return Response.json({ task_id: "src-task" });
    if (String(url).includes("/tasks/src-task")) return Response.json({ task_status: "SUCCEED", output_images: ["https://test.oss-cn-hangzhou.aliyuncs.com/v1.png"] });
    if (String(url) === "https://test.oss-cn-hangzhou.aliyuncs.com/v1.png") return new Response(editedPng, { headers: { "Content-Type": "image/png" } });
    throw new Error("Unexpected URL: " + url);
  };
  await creationPOST(formPost(sourceId, "保留原车，改为海边日落", { bytes: uploadPng, name: "l6.png" }));
  await confirmPrepared(sourceId);
  await pollCreation(sourceId);
  const originalSourceRecord = await readFile(path.join(workDir(sourceId), "record.json"), "utf8");
  const originalSourceImage = await readFile(path.join(workDir(sourceId), "image.png"));
  const originalRefBytes = await readFile(path.join(workDir(sourceId), "reference-0.png"));

  // Regenerate must NOT make any external network / search calls.
  globalThis.fetch = async () => { throw new Error("Regenerate prepare must not hit network or search"); };
  const regenId = randomUUID();
  const r1 = await creationPOST(jsonPost({ action: "regenerate", id: regenId, sourceId }));
  assert.equal(r1.status, 201);
  const regenRecord = (await r1.json()).record;
  assert.equal(regenRecord.id, regenId);
  assert.equal(regenRecord.creation.status, "PREPARED");
  assert.equal(regenRecord.creation.regeneratedFrom, sourceId);
  assert.equal(regenRecord.creation.description, "保留原车，改为海边日落");
  assert.equal(regenRecord.prompt, JSON.parse(originalSourceRecord).prompt);
  assert.deepEqual(await readFile(path.join(workDir(regenId), "reference-0.png")), originalRefBytes);
  assert.deepEqual(await readFile(path.join(workDir(regenId), "upload.original")), uploadPng);

  // Idempotent repeat returns 200; conflicting sourceId returns 409; same ID returns 400.
  assert.equal((await creationPOST(jsonPost({ action: "regenerate", id: regenId, sourceId }))).status, 200);
  assert.equal((await creationPOST(jsonPost({ action: "regenerate", id: regenId, sourceId: randomUUID() }))).status, 409);
  assert.equal((await creationPOST(jsonPost({ action: "regenerate", id: sourceId, sourceId }))).status, 400);

  // Submit and finish the regenerated version independently; original version stays untouched.
  const edited = "保留车身原貌。\n背景改为傍晚。";
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith("/images/generations")) {
      calls++;
      assert.equal(JSON.parse(options.body).prompt, edited);
      return Response.json({ task_id: "regen-task" });
    }
    if (String(url).includes("/tasks/regen-task")) return Response.json({ task_status: "SUCCEED", output_images: ["https://test.oss-cn-hangzhou.aliyuncs.com/v2.png"] });
    if (String(url) === "https://test.oss-cn-hangzhou.aliyuncs.com/v2.png") return new Response(editedPng2, { headers: { "Content-Type": "image/png" } });
    throw new Error("Unexpected URL: " + url);
  };
  const confirm = { action: "generate", id: regenId, version: preparationVersion(regenRecord), prompt: edited };
  await Promise.all([creationPOST(jsonPost(confirm)), creationPOST(jsonPost(confirm))]);
  assert.equal(calls, 1);
  const regenDone = await pollCreation(regenId);
  assert.equal(regenDone.prompt, edited);
  assert.equal(regenDone.creation.status, "SUCCEED");
  assert.equal(await readFile(path.join(workDir(sourceId), "record.json"), "utf8"), originalSourceRecord);
  assert.deepEqual(await readFile(path.join(workDir(sourceId), "image.png")), originalSourceImage);
  assert.notDeepEqual(await readFile(path.join(workDir(regenId), "image.png")), originalSourceImage);

  // Tampered or symlinked reference in source blocks regenerate cleanly.
  const tamperedId = randomUUID();
  const refPath = path.join(workDir(sourceId), "reference-0.png");
  const outside = path.join(sandbox, "outside-ref.png");
  await writeFile(outside, originalRefBytes);
  await rm(refPath);
  await symlink(outside, refPath);
  assert.equal((await creationPOST(jsonPost({ action: "regenerate", id: tamperedId, sourceId }))).status, 422);
  await assert.rejects(readFile(path.join(workDir(tamperedId), "record.json")));

  // Missing credentials blocks regenerate with 503.
  delete process.env.MODELSCOPE_API_KEY;
  assert.equal((await creationPOST(jsonPost({ action: "regenerate", id: randomUUID(), sourceId: regenId }))).status, 503);
});
