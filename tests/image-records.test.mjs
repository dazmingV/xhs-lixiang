import sharp from "sharp";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";

const project = process.cwd();
await mkdir(path.join(project, ".tmp", "image-record-tests"), { recursive: true });
const sandbox = await mkdtemp(path.join(project, ".tmp", "image-record-tests", "run-"));
process.chdir(sandbox);
const { GET } = await import(pathToFileURL(path.join(project, "src/app/api/images/route.ts")));
after(async () => {
  process.chdir(project);
  await rm(sandbox, { recursive: true, force: true });
});

const idA = "11111111-1111-4111-8111-111111111111";
const idB = "22222222-2222-4222-8222-222222222222";
const idC = "33333333-3333-4333-8333-333333333333";
const png = await sharp({ create: { width: 1, height: 1, channels: 3, background: "#384f39" } }).png().toBuffer();
const record = (id, overrides = {}) => ({
  id, createdAt: "2026-12-10T00:00:00Z", model: "test/model",
  prompt: "  灰色车辆，湖边，自然光。\n保留完整提示词与换行。  ",
  width: 1, height: 1,
  parameters: { size: "模型默认", quality: "模型默认" }, referenceImages: [],
  ...overrides,
});
const directory = (id) => path.join(sandbox, "data", "works", id);
const request = (query = "") => new Request("http://localhost/api/images" + query);
async function create(id, value = record(id)) {
  await mkdir(directory(id), { recursive: true });
  await writeFile(path.join(directory(id), "record.json"), JSON.stringify(value));
  await writeFile(path.join(directory(id), "image.png"), png);
}

test("empty local storage returns an empty collection", async () => {
  const response = await GET(request());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { records: [] });
});

test("list orders real records and excludes arbitrary private metadata", async () => {
  await create(idA, { ...record(idA), privateMetadata: "must-not-be-exposed" });
  await create(idB, record(idB, { createdAt: "2026-12-11T00:00:00Z" }));
  const response = await GET(request());
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(data.records.map((item) => item.id), [idB, idA]);
  assert.equal(JSON.stringify(data).includes("must-not-be-exposed"), false);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("a specific image retains its exact submitted prompt and parameters", async () => {
  const response = await GET(request(`?id=${idA}`));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).record, record(idA));
});

test("download returns unchanged PNG bytes with attachment headers", async () => {
  const response = await GET(request(`?id=${idA}&file=1&download=1`));
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  assert.match(response.headers.get("Content-Disposition"), /^attachment;/);
  assert.equal(response.headers.get("Content-Type"), "image/png");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
});

test("invalid IDs and downloads without an ID are rejected", async () => {
  for (const query of ["?id=", "?id=..%2F..%2Fprivate", "?id=invalid", "?file=1"]) {
    assert.equal((await GET(request(query))).status, 400);
  }
});

test("missing images do not make a saved prompt inaccessible", async () => {
  await rm(path.join(directory(idB), "image.png"));
  assert.equal((await GET(request(`?id=${idB}&file=1`))).status, 404);
  const response = await GET(request(`?id=${idB}`));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).record.prompt, record(idB).prompt);
  assert.equal((await GET(request(`?id=${idC}`))).status, 404);
});

test("corrupt records return a safe error without local paths", async () => {
  await create(idC);
  await writeFile(path.join(directory(idC), "record.json"), "{broken");
  const list = await (await GET(request())).json();
  assert.deepEqual(list.records.map(item => item.id), [idB, idA]);
  assert.equal(list.warnings[0].id, idC);
  const response = await GET(request(`?id=${idC}`));
  assert.equal(response.status, 500);
  const text = await response.text();
  assert.equal(text.includes(sandbox), false);
  await writeFile(path.join(directory(idC), "record.json"), JSON.stringify(record(idC)));
});

test("image symlinks and mismatched image dimensions are rejected", async () => {
  const imagePath = path.join(directory(idC), "image.png");
  await rm(imagePath);
  const outside = path.join(sandbox, "outside.png");
  await writeFile(outside, png);
  await symlink(outside, imagePath);
  assert.equal((await GET(request(`?id=${idC}&file=1`))).status, 500);
  await rm(imagePath);
  await writeFile(imagePath, await readFile(outside));
  await writeFile(path.join(directory(idC), "record.json"), JSON.stringify(record(idC, { width: 2 })));
  assert.equal((await GET(request(`?id=${idC}&file=1`))).status, 500);
});


test("a PNG with intact header but damaged pixels cannot be downloaded", async () => {
  const damaged = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XoZwAAAAASUVORK5CYII=", "base64");
  await writeFile(path.join(directory(idA), "image.png"), damaged);
  const response = await GET(request(`?id=${idA}&file=1`));
  assert.equal(response.status, 500);
});
