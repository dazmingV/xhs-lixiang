import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { importWork } from "../src/lib/import-work.ts";
import { readNote, reviseNote } from "../src/lib/note-service.ts";
import { buildNoteExportZip } from "../src/lib/note-export.ts";
import { POST } from "../src/app/api/notes/route.ts";

const root = process.cwd();
await mkdir(".tmp", { recursive: true });
const dir = await mkdtemp(path.resolve(".tmp/import-"));
process.chdir(dir);
for (const key of ["MODELSCOPE_API_KEY", "MODELSCOPE_TOKEN", "MODELSCOPE_TOKEN_FILE"]) delete process.env[key];
const original = globalThis.fetch;
let calls = 0;
globalThis.fetch = () => { calls++; throw Error("Unexpected network"); };
after(async () => {
  globalThis.fetch = original;
  process.chdir(root);
  await rm(dir, { recursive: true, force: true });
  assert.equal(calls, 0);
});
const png = await sharp({ create: { width: 360, height: 540, channels: 3, background: "#627960" } }).png().toBuffer();
await writeFile("sample.png", png);
const image = () => ({
  id: randomUUID(), file: "sample.png", source: "conversation", tool: "Local test tool",
  description: "测试画面", prompt: "第一行\n第二行。", review: "检查记录",
  references: [{ file: "sample.png", source: "generated", role: "subject" }],
});
const note = () => ({ id: randomUUID(), titles: ["标题L6"], body: "第一段,保持原样\n\n第二段" });
async function manifest(fields) {
  const file = randomUUID() + ".json";
  await writeFile(file, JSON.stringify({ operationId: randomUUID(), ...fields }));
  return file;
}
const create = data => POST(new Request("http://localhost/api/notes", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "create", ...data }),
}));

test("empty library accepts a manual first note and an imported single-title draft", async () => {
  const n = note();
  assert.equal((await create({ ...n, body: "" })).status, 400);
  assert.equal((await create(n)).status, 201);
  assert.equal((await readNote(n.id)).input.feelings, "");
  const item = note();
  assert.equal((await importWork(await manifest({ note: item }))).noteId, item.id);
  const record = await readNote(item.id);
  assert.equal(record.versions[0].body, item.body);
  assert.equal(record.versions[0].source, "conversation");
  const guard = globalThis.fetch;
  try {
    process.env.MODELSCOPE_API_KEY = "mock-local";
    globalThis.fetch = async () => Response.json({ choices: [{ message: { content: '{"body":"改后正文"}' } }] });
    const edited = await reviseNote(record.id, record.adoptedVersionId, "精简", "body");
    assert.deepEqual(edited.versions.at(-1).titles, item.titles);
    assert.equal(edited.versions.at(-1).body, "改后正文");
  } finally {
    delete process.env.MODELSCOPE_API_KEY;
    globalThis.fetch = guard;
  }
});

test("CLI creates a pair, concurrent retries are idempotent, conflicts never overwrite", async () => {
  const i = image(), n = note(), file = await manifest({ image: i, note: n });
  const run = spawnSync(process.execPath, [path.join(root, "scripts/import-work.mjs"), "--input", file], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stdout);
  assert.ok(JSON.parse(run.stdout).noteUrl.endsWith("?note=" + n.id));
  const results = await Promise.all([importWork(file), importWork(file)]);
  assert.ok(results.every(r => r.ok));
  assert.equal((await importWork(await manifest({ image: { ...i, prompt: "变化" } }))).ok, false);
  assert.equal((await importWork(await manifest({ note: { ...n, body: "变化" } }))).ok, false);
  const saved = await readNote(n.id);
  assert.equal(saved.pairs.length, 1);
  assert.equal(saved.imageWorkId, i.id);
  const { zip } = await buildNoteExportZip(saved);
  for (const part of [i.prompt, i.tool, n.body, png]) assert.ok(zip.includes(part));
  assert.ok(!zip.includes(i.review));
});

test("image-only import, linking by id and recovery after failure avoid duplicate images", async () => {
  const i = image(), n = note();
  const file = await manifest({ image: i });
  const both = await Promise.all([importWork(file), importWork(file)]);
  assert.ok(both.every(r => r.ok));
  assert.equal((await importWork(await manifest({ note: { ...n, imageWorkId: i.id } }))).ok, true);
  const next = image(), m = note();
  const partial = await importWork(await manifest({ image: next, note: { ...m, titles: [] } }));
  assert.equal(partial.ok, false);
  assert.equal(partial.imageId, next.id);
  const before = await readdir("data/works");
  assert.equal((await importWork(await manifest({ note: { ...m, imageWorkId: next.id } }))).ok, true);
  assert.deepEqual(await readdir("data/works"), before);
  assert.deepEqual(await readFile("data/works/" + next.id + "/image.png"), png);
});

test("missing prompt, invalid files, symlinks, path escapes and conflicting links fail before publication", async () => {
  await writeFile("bad.png", png.subarray(0, 33));
  await symlink("sample.png", "link.png");
  const before = await readdir("data/works");
  for (const change of [{ prompt: "" }, { file: "bad.png" }, { file: "link.png" }, { file: "../other.png" }]) {
    const result = await importWork(await manifest({ image: { ...image(), ...change } }));
    assert.equal(result.ok, false);
  }
  const conflict = await importWork(await manifest({ image: image(), note: { ...note(), imageWorkId: randomUUID() } }));
  assert.equal(conflict.ok, false);
  assert.deepEqual(await readdir("data/works"), before);
});

test("conversation images preserve review, regenerate with target settings and reject broken image bytes", async () => {
  const { GET } = await import("../src/app/api/images/route.ts");
  const { regenerateCreation } = await import("../src/lib/image-creation.ts");
  const i = image();
  i.quality = "other";
  assert.ok((await importWork(await manifest({ image: i }))).ok);
  const response = await GET(new Request("http://localhost/api/images?id=" + i.id));
  const { record } = await response.json();
  assert.equal(record.review, i.review);
  assert.equal(record.creation.references[0].source, "generated");
  process.env.MODELSCOPE_API_KEY = "mock-local";
  try {
    const prepared = (await regenerateCreation(randomUUID(), i.id)).record;
    assert.equal(prepared.source, "modelscope");
    assert.equal(prepared.parameters.size, "960x1280");
    assert.notEqual(prepared.parameters.quality, i.quality);
    assert.equal(prepared.prompt, i.prompt);
    assert.equal(prepared.creation.status, "PREPARED");
    const noRef = { ...image(), references: [] };
    await importWork(await manifest({ image: noRef }));
    await assert.rejects(regenerateCreation(randomUUID(), noRef.id), { status: 422 });
  } finally { delete process.env.MODELSCOPE_API_KEY; }
  const n = { ...note(), imageWorkId: i.id };
  await create(n);
  await writeFile("data/works/" + i.id + "/image.png", png.subarray(0, 35));
  await assert.rejects(buildNoteExportZip(await readNote(n.id)), { status: 500 });
  assert.equal((await create({ ...note(), imageWorkId: i.id })).status, 500);
});
