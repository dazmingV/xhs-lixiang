import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import sharp from "sharp";

const project = process.cwd();
await mkdir(path.join(project, ".tmp", "note-export-tests"), { recursive: true });
const sandbox = await mkdtemp(path.join(project, ".tmp", "note-export-tests", "run-"));
process.chdir(sandbox);

const load = (name) => import(pathToFileURL(path.join(project, name)));
const { GET: notesGET, POST: notesPOST } = await load("src/app/api/notes/route.ts");
const { GET: exportGET } = await load("src/app/api/notes/export/route.ts");

const originalFetch = globalThis.fetch;
globalThis.fetch = () => { throw new Error("G03 link and export must never make network/model calls"); };
after(async () => {
  globalThis.fetch = originalFetch;
  process.chdir(project);
  await rm(sandbox, { recursive: true, force: true });
});

const pngA = await sharp({ create: { width: 320, height: 240, channels: 3, background: "#285c49" } }).png().toBuffer();
const pngB = await sharp({ create: { width: 256, height: 320, channels: 3, background: "#596b61" } }).png().toBuffer();
const sha = (buf) => createHash("sha256").update(buf).digest("hex");

const imageIdA = randomUUID();
const imageIdB = randomUUID();
const pendingImageId = randomUUID();
const noteId = randomUUID();
const version1Id = randomUUID();
const version2Id = randomUUID();

async function seedImage(id, bytes, width, height, overrides = {}) {
  const dir = path.join(sandbox, "data", "works", id);
  await mkdir(dir, { recursive: true });
  const record = {
    id,
    createdAt: "2026-12-12T00:00:00.000Z",
    model: "Qwen/Qwen-Image-Edit",
    prompt: "实际提交给模型的完整提示词\n保持白色理想 L6 Max 外观。",
    width,
    height,
    parameters: { size: `${width}x${height}`, quality: "默认，真实参考图编辑" },
    referenceImages: ["在线核对的白色 L6 Max 外观"],
    creation: {
      status: "SUCCEED",
      description: "傍晚山顶观景台白色 L6 后侧方",
      uploaded: false,
      inputHash: "a".repeat(64),
      view: "rear-quarter",
      references: [{
        file: "reference-0.png",
        label: "在线核对的白色 L6 Max 外观",
        width: 1600,
        height: 1200,
        sha256: "b".repeat(64),
        source: "web-search",
        sourcePage: "https://www.autohome.com.cn/cars/imgs-6950-71985-1-11073/11295172.html",
        originalUrl: "https://car2.autoimg.cn/example.jpg",
        role: "subject",
        view: "rear-quarter",
        notes: "已核对 2025 款 Max 与白色珍珠漆",
      }],
    },
    ...overrides,
  };
  await writeFile(path.join(dir, "record.json"), JSON.stringify(record, null, 2));
  if (bytes) await writeFile(path.join(dir, "image.png"), bytes);
  return record;
}

await seedImage(imageIdA, pngA, 320, 240);
await seedImage(imageIdB, pngB, 256, 320, { prompt: "第二张图的提示词" });
await seedImage(pendingImageId, null, 320, 240, {
  creation: {
    status: "PENDING",
    description: "未完成任务",
    uploaded: false,
    inputHash: "c".repeat(64),
    references: [],
  },
});

const noteDir = path.join(sandbox, "data", "notes", noteId);
await mkdir(noteDir, { recursive: true });
await writeFile(path.join(noteDir, "record.json"), JSON.stringify({
  id: noteId,
  createdAt: "2026-12-12T00:00:00.000Z",
  updatedAt: "2026-12-12T00:05:00.000Z",
  input: { topic: "山顶看晚霞", feelings: "风有点大但很放松", vehicle: "2025 款理想 L6 Max", style: "自然" },
  adoptedVersionId: version2Id,
  versions: [
    {
      id: version1Id,
      createdAt: "2026-12-12T00:00:00.000Z",
      source: "generate",
      titles: ["第一版标题一", "第一版标题二", "第一版标题三"],
      selectedTitleIndex: 0,
      body: "第一版正文内容。",
      topics: ["#理想L6", "#晚霞"],
      imageIdea: "山顶晚霞配图",
      clarifications: ["这是待确认项，绝对不能混进 note.md"],
    },
    {
      id: version2Id,
      createdAt: "2026-12-12T00:05:00.000Z",
      source: "manual",
      titles: ["第二版标题一", "选中的第二版标题", "第二版标题三"],
      selectedTitleIndex: 1,
      body: "第二版正文第一段。\n\n第二版正文第二段。",
      topics: ["#理想L6", "#车主日常"],
      imageIdea: "傍晚山顶观景台",
      clarifications: ["不应出现在导出正文里的内部提示"],
    },
  ],
}, null, 2));

const postNote = (body) => new Request("http://localhost:3217/api/notes", {
  method: "POST",
  headers: { "Content-Type": "application/json", host: "127.0.0.1:3217", origin: "http://127.0.0.1:3217" },
  body: JSON.stringify(body),
});

test("export rejects unlinked notes, missing/incomplete images, and mid-flight mismatches", async () => {
  assert.equal((await exportGET(new Request(`http://localhost:3217/api/notes/export?id=${noteId}`))).status, 409);
  assert.equal((await notesPOST(postNote({ action: "link-image", id: noteId, imageWorkId: pendingImageId }))).status, 409);
  assert.equal((await notesPOST(postNote({ action: "link-image", id: noteId, imageWorkId: randomUUID() }))).status, 404);
  assert.equal((await notesPOST(postNote({ action: "link-image", id: noteId, imageWorkId: "bad-id" }))).status, 400);
});

test("linking image, editing text independently, and exporting ZIP match exact version and PNG bytes", async () => {
  const beforeImageRecord = await readFile(path.join(sandbox, "data/works", imageIdA, "record.json"), "utf8");

  // Link image A
  const linkResp = await notesPOST(postNote({ action: "link-image", id: noteId, imageWorkId: imageIdA }));
  assert.equal(linkResp.status, 200);
  const linked = (await linkResp.json()).note;
  assert.equal(linked.imageWorkId, imageIdA);
  assert.equal(linked.adoptedVersionId, version2Id);
  assert.equal(await readFile(path.join(sandbox, "data/works", imageIdA, "record.json"), "utf8"), beforeImageRecord);

  // Export exact version2 + imageIdA and unzip using system `unzip`
  const expResp = await exportGET(new Request(`http://localhost:3217/api/notes/export?id=${noteId}&versionId=${version2Id}&imageId=${imageIdA}`));
  assert.equal(expResp.status, 200);
  assert.equal(expResp.headers.get("Content-Type"), "application/zip");
  assert.match(expResp.headers.get("Content-Disposition"), /attachment; filename="xhs-note-[0-9a-f]{8}\.zip"/);

  const zipBytes = Buffer.from(await expResp.arrayBuffer());
  const zipFile = path.join(sandbox, "bundle.zip");
  const extractDir = path.join(sandbox, "extracted");
  await writeFile(zipFile, zipBytes);
  await mkdir(extractDir, { recursive: true });
  execFileSync("unzip", ["-qq", zipFile, "-d", extractDir]);

  const exportedNoteMd = await readFile(path.join(extractDir, "note.md"), "utf8");
  assert.equal(exportedNoteMd, "# 选中的第二版标题\n\n第二版正文第一段。\n\n第二版正文第二段。\n\n#理想L6 #车主日常\n");
  assert.equal(exportedNoteMd.includes("不应出现在导出正文"), false);

  const exportedPng = await readFile(path.join(extractDir, "image.png"));
  assert.equal(sha(exportedPng), sha(pngA));

  const exportedPromptMd = await readFile(path.join(extractDir, "image-prompt.md"), "utf8");
  assert.match(exportedPromptMd, /Qwen\/Qwen-Image-Edit/);
  assert.match(exportedPromptMd, /实际提交给模型的完整提示词/);
  assert.match(exportedPromptMd, /https:\/\/www\.autohome\.com\.cn\/cars\/imgs-6950-71985-1-11073\/11295172\.html/);

  // Explicit version1 export does not silently jump to version2
  const v1Resp = await exportGET(new Request(`http://localhost:3217/api/notes/export?id=${noteId}&versionId=${version1Id}&imageId=${imageIdA}`));
  assert.equal(v1Resp.status, 200);
  const v1Zip = path.join(sandbox, "v1.zip");
  const v1Dir = path.join(sandbox, "extracted-v1");
  await writeFile(v1Zip, Buffer.from(await v1Resp.arrayBuffer()));
  await mkdir(v1Dir, { recursive: true });
  execFileSync("unzip", ["-qq", v1Zip, "-d", v1Dir]);
  assert.match(await readFile(path.join(v1Dir, "note.md"), "utf8"), /^# 第一版标题一\n\n第一版正文内容。/);

  // Mid-flight image switch causes stale imageId export to fail with 409 instead of exporting wrong image
  assert.equal((await notesPOST(postNote({ action: "link-image", id: noteId, imageWorkId: imageIdB }))).status, 200);
  assert.equal((await exportGET(new Request(`http://localhost:3217/api/notes/export?id=${noteId}&versionId=${version2Id}&imageId=${imageIdA}`))).status, 409);

  // Manual text edit keeps imageWorkId intact and preserves prior versions
  const manualResp = await notesPOST(postNote({
    action: "save",
    id: noteId,
    titles: ["第三版标题"],
    selectedTitleIndex: 0,
    body: "手动修改正文后，关联图片 B 必须还在。",
    topics: ["#理想L6"],
    imageIdea: "配图方案",
  }));
  assert.equal(manualResp.status, 200);
  const afterManual = (await (await notesGET(new Request(`http://localhost:3217/api/notes?id=${noteId}`))).json()).note;
  assert.equal(afterManual.imageWorkId, imageIdB);
  assert.equal(afterManual.versions.length, 3);
});

test("missing, invalid version, or symlink image fails export cleanly without returning fallback", async () => {
  assert.equal((await exportGET(new Request(`http://localhost:3217/api/notes/export?id=${randomUUID()}`))).status, 404);
  assert.equal((await exportGET(new Request(`http://localhost:3217/api/notes/export?id=${noteId}&versionId=${randomUUID()}`))).status, 404);
  assert.equal((await exportGET(new Request("http://localhost:3217/api/notes/export?id=../bad"))).status, 400);

  // Replace linked image B with a symlink -> 500
  const imgPath = path.join(sandbox, "data/works", imageIdB, "image.png");
  const outside = path.join(sandbox, "outside.png");
  await writeFile(outside, pngB);
  await rm(imgPath);
  await symlink(outside, imgPath);
  assert.equal((await exportGET(new Request(`http://localhost:3217/api/notes/export?id=${noteId}`))).status, 500);
});

test("restore known legacy pairs including title and no-image state, reject stale tabs and invalid images", async () => {
  const id = randomUUID();
  const original = JSON.parse(await readFile(path.join(noteDir, "record.json")));
  const folder = path.join(sandbox, "data/notes", id);
  await mkdir(folder);
  const legacy = { ...original, id, pairs: undefined, adoptedVersionId: version1Id, imageWorkId: imageIdA };
  await writeFile(path.join(folder, "record.json"), JSON.stringify(legacy));
  const change = (revision, data) => notesPOST(postNote({ ...data, id, revision }));
  const read = async () => (await (await notesGET(new Request("http://localhost/api/notes?id=" + id))).json()).note;
  const unlink = { action: "link-image", imageWorkId: null };
  assert.equal((await change(0, unlink)).status, 200);
  const [old, none] = (await read()).pairs;
  assert.equal(old.imageId, imageIdA);
  assert.equal(none.imageId, null);
  assert.equal((await change(0, unlink)).status, 409);
  assert.equal((await change(2, { action: "adopt", versionId: version1Id, selectedTitleIndex: 2 })).status, 200);
  assert.equal((await change(3, { action: "restore-pair", pairId: old.id })).status, 200);
  const restored = await read();
  assert.equal(restored.pairs.length, 4);
  assert.equal(restored.imageWorkId, imageIdA);
  assert.equal(restored.versions[0].selectedTitleIndex, 0);
  const url = `http://localhost/api/notes/export?id=${id}&versionId=${version1Id}&imageId=${imageIdA}`;
  assert.equal((await exportGET(new Request(url + "&revision=3"))).status, 409);
  assert.equal((await exportGET(new Request(url + "&revision=4"))).status, 200);
  assert.equal((await change(4, { action: "restore-pair", pairId: randomUUID() })).status, 404);
  assert.equal((await change(4, { action: "restore-pair", pairId: none.id })).status, 200);
  assert.equal((await exportGET(new Request(url))).status, 409);
  assert.equal((await read()).imageWorkId, undefined);
});

test("image changes made while the model is busy survive a revision", async () => {
  const id = randomUUID();
  const original = JSON.parse(await readFile(path.join(noteDir, "record.json")));
  const dir = path.join(sandbox, "data/notes", id);
  await mkdir(dir);
  await writeFile(path.join(dir, "record.json"), JSON.stringify({
    ...original, id, pairs: undefined, imageWorkId: undefined, adoptedVersionId: version1Id,
  }));
  const oldFetch = globalThis.fetch;
  const key = process.env.MODELSCOPE_API_KEY;
  process.env.MODELSCOPE_API_KEY = "local-mock-only";
  try {
    globalThis.fetch = async () => {
      const linked = await notesPOST(postNote({ action: "link-image", id, imageWorkId: imageIdA, revision: 0 }));
      assert.equal(linked.status, 200);
      return Response.json({ choices: [{ message: { content: JSON.stringify({ body: "新正文" }) } }] });
    };
    const response = await notesPOST(postNote({
      action: "revise", id, revision: 0, baseVersionId: version1Id, scope: "body", instruction: "改正文",
    }));
    assert.equal(response.status, 200);
    const { note } = await response.json();
    assert.equal(note.imageWorkId, imageIdA);
    assert.equal(note.versions.at(-1).body, "新正文");
    assert.deepEqual(note.pairs.map(p => p.imageId), [null, imageIdA, imageIdA]);
  } finally {
    if (key === undefined) delete process.env.MODELSCOPE_API_KEY;
    else process.env.MODELSCOPE_API_KEY = key;
    globalThis.fetch = oldFetch;
  }
});
