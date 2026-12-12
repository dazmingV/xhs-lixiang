import sharp from "sharp";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile, readdir, symlink } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
const project = process.cwd();
await mkdir(path.join(project, ".tmp/image-reuse-tests"), { recursive: true });
const sandbox = await mkdtemp(path.join(project, ".tmp/image-reuse-tests/run-"));
process.chdir(sandbox);
const { GET, POST } = await import(pathToFileURL(path.join(project, "src/app/api/images/route.ts")));
const originalFetch = globalThis.fetch;
globalThis.fetch = () => { throw new Error("Local reuse must not access the network"); };
after(async () => { globalThis.fetch = originalFetch; process.chdir(project); await rm(sandbox, { recursive: true, force: true }); });
const sourceId = randomUUID(), id = randomUUID();
const directory = (id) => path.join(sandbox, "data/works", id);
const png = await sharp({ create: { width: 1, height: 1, channels: 3, background: "#384f39" } }).png().toBuffer();
const source = { id: sourceId, createdAt: "2026-12-10T00:00:00Z", model: "test/original", prompt: "  历史实际提示词\n逐字保留。  ", width: 1, height: 1, parameters: { size: "1x1", quality: "default" }, referenceImages: [] };
await mkdir(directory(sourceId), { recursive: true });
const sourceJSON = JSON.stringify(source);
await writeFile(path.join(directory(sourceId), "record.json"), sourceJSON);
await writeFile(path.join(directory(sourceId), "image.png"), png);
const request = (data, origin = "http://127.0.0.1:3217") => new Request("http://localhost:3217/api/images", { method: "POST", headers: { "Content-Type": "application/json", host: "127.0.0.1:3217", origin }, body: JSON.stringify(data) });
const data = { id, sourceId, description: "本地作品说明，不是新提示词。" };

test("save, reload and export preserve source bytes and prompt without network", async () => {
  assert.equal((await POST(request(data))).status, 201);
  const saved = (await (await GET(new Request(`http://localhost/api/images?id=${id}`))).json()).record;
  assert.equal(saved.prompt, source.prompt);
  assert.equal(saved.model, source.model);
  assert.deepEqual(saved.reused, { sourceId, description: data.description });
  assert.deepEqual(Buffer.from(await (await GET(new Request(`http://localhost/api/images?id=${id}&file=1&download=1`))).arrayBuffer()), png);
  assert.equal(await readFile(path.join(directory(sourceId), "record.json"), "utf8"), sourceJSON);
});
test("concurrent duplicate requests create a single version and input conflicts stop", async () => {
  const next = { ...data, id: randomUUID() };
  const responses = await Promise.all([POST(request(next)), POST(request(next))]);
  assert.ok(responses.every((response) => response.ok));
  assert.deepEqual(await readdir(directory(next.id)), ["image.png", "record.json"]);
  assert.equal((await POST(request({ ...next, description: "其他说明" }))).status, 409);
  assert.equal((await POST(request({ ...data, id: sourceId }))).status, 400);
});
test("completed remix retains comparison files while incomplete jobs cannot be reused", async () => {
  const remixId = randomUUID(), next = randomUUID();
  const remix = { status: "SUCCEED", scene: { sourceTime: "day", sourcePlace: "lake", targetTime: "night", targetPlace: "garage", details: "" }, bounds: { left: 0, top: 0, width: 1, height: 1 }, editPrompt: "原图编辑指令", inputHash: "a".repeat(64) };
  await mkdir(directory(remixId));
  await writeFile(path.join(directory(remixId), "record.json"), JSON.stringify({ ...source, id: remixId, remix }));
  for (const file of ["image", "source", "foreground", "mask", "background"]) await writeFile(path.join(directory(remixId), file + ".png"), png);
  assert.equal((await POST(request({ ...data, id: next, sourceId: remixId }))).status, 201);
  for (const variant of ["result", "source", "foreground", "mask", "background"]) {
    const response = await GET(new Request(`http://localhost/api/images?id=${next}&file=1&variant=${variant}`));
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  }
  await writeFile(path.join(directory(remixId), "record.json"), JSON.stringify({ ...source, id: remixId, remix: { ...remix, status: "PENDING" } }));
  assert.equal((await POST(request({ ...data, id: randomUUID(), sourceId: remixId }))).status, 409);
});
test("invalid input and cross-site requests never create records", async () => {
  for (const invalid of [{ ...data, id: "../bad" }, { ...data, sourceId: "bad" }, { ...data, description: " " }, { ...data, description: "长".repeat(2001) }, null]) assert.equal((await POST(request(invalid))).status, 400);
  assert.equal((await POST(request({ ...data, id: randomUUID() }, "https://other.example"))).status, 403);
});
test("missing, corrupt or symlink source images fail without partial saved works", async () => {
  const missingId = randomUUID();
  assert.equal((await POST(request({ ...data, id: randomUUID(), sourceId: missingId }))).status, 404);
  await writeFile(path.join(directory(sourceId), "image.png"), "broken");
  const next = randomUUID();
  assert.equal((await POST(request({ ...data, id: next }))).status, 500);
  await assert.rejects(readFile(path.join(directory(next), "record.json")));
  await rm(path.join(directory(sourceId), "image.png"));
  await writeFile(path.join(sandbox, "outside.png"), png);
  await symlink(path.join(sandbox, "outside.png"), path.join(directory(sourceId), "image.png"));
  assert.equal((await POST(request({ ...data, id: randomUUID() }))).status, 500);
});
