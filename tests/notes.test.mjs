import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, afterEach, test } from "node:test";

const project = process.cwd();
await mkdir(path.join(project, ".tmp", "note-tests"), { recursive: true });
const sandbox = await mkdtemp(path.join(project, ".tmp", "note-tests", "run-"));
process.chdir(sandbox);

const load = (name) => import(pathToFileURL(path.join(project, name)));
const { GET, POST } = await load("src/app/api/notes/route.ts");
const { formatCopyableNote, normalizeTextTypography, normalizeTopics } = await load("src/lib/note-typography.ts");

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

function post(body, origin = "http://127.0.0.1:3217", host = "127.0.0.1:3217") {
  return new Request("http://localhost:3217/api/notes", {
    method: "POST",
    headers: { "Content-Type": "application/json", host, origin },
    body: JSON.stringify(body),
  });
}

function modelDraft(overrides = {}) {
  return {
    titles: [
      "周末开理想L6露营，后备厢装东西比想象中省心",
      "白外棕内L6一次短途露营，收拾装备的真实感受",
      "不是广告！聊聊带L6去湖边露营最顺手和最麻烦的点",
    ],
    body: "这次周末带L6去湖边露营——重点想记录装东西和收拾装备的感受。\n\n后备厢开口规整,放两把折叠椅和天幕很顺手。\n但收帐篷时地面偏潮，还是得备一块防水垫。",
    topics: ["理想L6", "#理想车主日常", "周末露营", "理想L6"],
    imageIdea: "2025 款白色理想 L6 Max 停在安静的湖边草地，傍晚柔和自然光，车尾和露营装备自然入镜，画面干净无路人。",
    clarifications: ["如需补充具体露营地点名称，请确认后再加入正文。"],
    ...overrides,
  };
}

test("typography helper normalizes CJK spacing, dashes, and topics without breaking line breaks", () => {
  const formatted = normalizeTextTypography("周末开L6跑了7.5公里——很顺手,舒服!\n第二段保留断句。");
  assert.equal(formatted, "周末开 L6 跑了 7.5 公里 -- 很顺手，舒服！\n第二段保留断句。");
  assert.deepEqual(normalizeTopics(["理想L6", "#理想L6", " 露营 "]), ["#理想L6", "#露营"]);
  const copy = formatCopyableNote("标题", "正文第一段\n\n正文第二段", ["理想L6", "#露营"]);
  assert.equal(copy, "标题\n\n正文第一段\n\n正文第二段\n\n#理想L6 #露营");
});

test("notes configuration check distinguishes missing and readable credentials without leaking secrets", async () => {
  const emptyResp = await GET(new Request("http://localhost:3217/api/notes"));
  assert.equal(emptyResp.status, 200);
  const emptyData = await emptyResp.json();
  assert.deepEqual(emptyData.notes, []);
  assert.equal(emptyData.providerConfigured, false);
  assert.equal(emptyData.configStatus, "missing");

  const secret = "ms-secretnotetoken987654321";
  process.env.MODELSCOPE_API_KEY = secret;
  const readyResp = await GET(new Request("http://localhost:3217/api/notes"));
  assert.equal(readyResp.status, 200);
  const text = await readyResp.text();
  assert.equal(text.includes(secret), false);
  const data = JSON.parse(text);
  assert.equal(data.providerConfigured, true);
  assert.equal(data.configStatus, "readable");
});

test("generate, scoped revise, manual edit, and version adopt preserve history without triggering image requests", async () => {
  process.env.MODELSCOPE_API_KEY = "ms-testnotekey1234567890";
  let imageCalls = 0;
  let textCalls = 0;
  globalThis.fetch = async (url, options) => {
    const target = String(url);
    if (target.includes("/images/")) {
      imageCalls++;
      throw new Error("Notes must never trigger image generation");
    }
    if (target.endsWith("/chat/completions")) {
      textCalls++;
      const reqBody = JSON.parse(options.body);
      assert.equal(reqBody.enable_thinking, false);
      if (textCalls === 1) {
        return Response.json({ choices: [{ message: { content: JSON.stringify(modelDraft()) } }] });
      }
      // On scoped body revision, even if the model tries to alter titles/topics, backend enforces scope isolation.
      return Response.json({
        choices: [{
          message: {
            content: JSON.stringify(modelDraft({
              titles: ["模型擅自改的标题1", "模型擅自改的标题2", "模型擅自改的标题3"],
              body: "缩短后的正文：周末开L6去湖边露营，装装备很顺手，收帐篷记得带防水垫。",
              topics: ["#擅自改的话题"],
            })),
          },
        }],
      });
    }
    throw new Error("Unexpected URL: " + target);
  };

  // 1. Generate initial note
  const genResp = await POST(post({
    action: "generate",
    input: { topic: "周末露营装东西感受", feelings: "后备厢好装，收湿帐篷有点麻烦", style: "自然口语" },
  }));
  assert.equal(genResp.status, 201);
  const generated = (await genResp.json()).note;
  assert.equal(generated.versions.length, 1);
  const v1 = generated.versions[0];
  assert.equal(v1.source, "generate");
  assert.equal(v1.titles.length, 3);
  assert.match(v1.body, /带 L6 去湖边露营 -- 重点/);
  assert.deepEqual(v1.topics, ["#理想L6", "#理想车主日常", "#周末露营"]);
  assert.equal(v1.clarifications.length, 1);
  assert.equal(imageCalls, 0);

  // Reload from disk matches exactly
  const reloaded = (await (await GET(new Request(`http://localhost:3217/api/notes?id=${generated.id}`))).json()).note;
  assert.deepEqual(reloaded, generated);

  // 2. Scoped revision (body only) must keep v1 titles, topics, and imageIdea intact while keeping v1 in history
  const revResp = await POST(post({
    action: "revise",
    id: generated.id,
    baseVersionId: v1.id,
    scope: "body",
    instruction: "把正文缩短成两句话，更口语一点",
  }));
  assert.equal(revResp.status, 200);
  const revised = (await revResp.json()).note;
  assert.equal(revised.versions.length, 2);
  const v2 = revised.versions[1];
  assert.equal(revised.adoptedVersionId, v2.id);
  assert.equal(v2.source, "revise");
  assert.equal(v2.scope, "body");
  assert.match(v2.body, /缩短后的正文/);
  assert.deepEqual(v2.titles, v1.titles);
  assert.deepEqual(v2.topics, v1.topics);
  assert.equal(v2.imageIdea, v1.imageIdea);

  // 3. Manual edit saves v3 without any network call
  globalThis.fetch = () => { throw new Error("Manual save and adopt must not call network"); };
  const manualResp = await POST(post({
    action: "save",
    id: generated.id,
    titles: [v2.titles[0], "我手动改的第二个标题", v2.titles[2]],
    selectedTitleIndex: 1,
    body: "我自己润色后的正文，保留真实感受。",
    topics: ["#理想L6", "#真实用车"],
    imageIdea: v2.imageIdea,
  }));
  assert.equal(manualResp.status, 200);
  const manualSaved = (await manualResp.json()).note;
  assert.equal(manualSaved.versions.length, 3);
  assert.equal(manualSaved.versions[2].source, "manual");
  assert.equal(manualSaved.versions[2].selectedTitleIndex, 1);

  // 4. Adopt v1 to recover previous draft
  const adoptResp = await POST(post({
    action: "adopt",
    id: generated.id,
    versionId: v1.id,
    selectedTitleIndex: 2,
  }));
  assert.equal(adoptResp.status, 200);
  const adopted = (await adoptResp.json()).note;
  assert.equal(adopted.adoptedVersionId, v1.id);
  assert.equal(adopted.versions[0].selectedTitleIndex, 2);
  assert.equal(imageCalls, 0);
});

test("invalid input, missing credentials, model errors, and corrupt/symlink files fail safely without damaging old drafts", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error("unexpected call"); };

  assert.equal((await POST(post({ action: "generate", input: { topic: "主题", feelings: "感受" } }, "https://evil.example"))).status, 403);
  assert.equal((await POST(post({ action: "generate", input: { topic: " ", feelings: "感受" } }))).status, 400);
  assert.equal((await POST(post({ action: "generate", input: { topic: "主题", feelings: "" } }))).status, 400);
  assert.equal((await POST(post({ action: "generate", input: { topic: "长".repeat(301), feelings: "感受" } }))).status, 400);
  assert.equal((await POST(post({ action: "generate", input: { topic: "主题", feelings: "感受" } }))).status, 503);
  assert.equal(calls, 0);

  // Model returns malformed or incomplete fields -> 502, nothing written
  process.env.MODELSCOPE_API_KEY = "ms-testnotekey1234567890";
  const failId = randomUUID();
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({ titles: ["只有一个标题"], body: "" }) } }] });
  assert.equal((await POST(post({ action: "generate", id: failId, input: { topic: "主题", feelings: "感受" } }))).status, 502);
  assert.equal((await GET(new Request(`http://localhost:3217/api/notes?id=${failId}`))).status, 404);

  // Model HTTP 500 on revise keeps existing note intact
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify(modelDraft()) } }] });
  const okId = randomUUID();
  const created = (await (await POST(post({ action: "generate", id: okId, input: { topic: "主题", feelings: "感受" } }))).json()).note;
  const beforeDisk = await readFile(path.join(sandbox, "data/notes", okId, "record.json"), "utf8");

  globalThis.fetch = async () => new Response("server error", { status: 500 });
  const badRev = await POST(post({ action: "revise", id: okId, baseVersionId: created.versions[0].id, scope: "body", instruction: "缩短" }));
  assert.equal(badRev.status, 502);
  assert.equal(await readFile(path.join(sandbox, "data/notes", okId, "record.json"), "utf8"), beforeDisk);

  // Empty instruction / unknown version
  assert.equal((await POST(post({ action: "revise", id: okId, baseVersionId: created.versions[0].id, scope: "body", instruction: "  " }))).status, 400);
  assert.equal((await POST(post({ action: "revise", id: okId, baseVersionId: randomUUID(), scope: "body", instruction: "改一下" }))).status, 404);
  assert.equal((await GET(new Request("http://localhost:3217/api/notes?id=bad-id"))).status, 400);
  assert.equal((await GET(new Request(`http://localhost:3217/api/notes?id=${randomUUID()}`))).status, 404);

  // Symlink record file rejected safely
  const symId = randomUUID();
  const symDir = path.join(sandbox, "data/notes", symId);
  await mkdir(symDir, { recursive: true });
  await writeFile(path.join(sandbox, "outside-note.json"), beforeDisk);
  await symlink(path.join(sandbox, "outside-note.json"), path.join(symDir, "record.json"));
  assert.equal((await GET(new Request(`http://localhost:3217/api/notes?id=${symId}`))).status, 500);
});

async function freshNote() {
  process.env.MODELSCOPE_API_KEY = "mock-for-local-note-test";
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify(modelDraft()) } }] });
  const response = await POST(post({ action: "generate", input: { topic: "主题", feelings: "感受" } }));
  assert.equal(response.status, 201);
  return (await response.json()).note;
}

test("broken records report safe warnings alongside readable notes", async () => {
  const good = await freshNote();
  const other = await freshNote();
  const bad = [randomUUID(), randomUUID(), randomUUID()];
  for (const id of bad) await mkdir(path.join("data/notes", id));
  await writeFile(path.join("data/notes", bad[0], "record.json"), "invalid JSON");
  await writeFile(path.join("data/notes", bad[1], "record.json"), JSON.stringify({ ...good, id: bad[1], adoptedVersionId: randomUUID() }));
  const res = await GET(new Request("http://localhost/api/notes"));
  assert.equal(res.status, 200);
  const { notes, warnings } = await res.json();
  for (const id of [good.id, other.id]) assert.ok(notes.some(n => n.id === id));
  for (const id of bad) assert.ok(warnings.some(w => w.id === id && w.reason));
  assert.ok(!JSON.stringify(warnings).includes(sandbox));
});

test("a late model response cannot erase a manual save", async () => {
  const n = await freshNote();
  const start = Promise.withResolvers(), release = Promise.withResolvers();
  const respond = globalThis.fetch;
  globalThis.fetch = async () => { start.resolve(); await release.promise; return respond(); };
  const pending = POST(post({ action: "revise", id: n.id, baseVersionId: n.adoptedVersionId, instruction: "精简" }));
  await start.promise;
  const save = await POST(post({ ...n.versions[0], action: "save", id: n.id, body: "新手稿" }));
  release.resolve();
  const result = await pending;
  assert.equal(save.status, 200);
  assert.equal(result.status, 409);
  assert.ok((await result.json()).draft.body);
  const stored = JSON.parse(await readFile(path.join("data/notes", n.id, "record.json")));
  assert.equal(stored.versions.at(-1).body, "新手稿");
});

test("two tabs sharing a revision cannot silently overwrite each other", async () => {
  const n = await freshNote();
  const save = body => POST(post({
    ...n.versions[0], id: n.id, action: "save", revision: n.pairs.length, body,
  }));
  const writes = await Promise.all([save("甲"), save("乙")]);
  assert.deepEqual(writes.map(r => r.status).sort(), [200, 409]);
  const file = path.join("data/notes", n.id, "record.json");
  const saved = await readFile(file, "utf8");
  const record = JSON.parse(saved);
  assert.equal(record.versions.length, 2);
  assert.equal(record.versions.at(-1).body, writes[0].ok ? "甲" : "乙");
  assert.equal((await save("旧标签页")).status, 409);
  assert.equal(await readFile(file, "utf8"), saved);
});

test("a write exceeding the readable file limit preserves the last good record", async () => {
  const n = await freshNote();
  const file = path.join("data/notes", n.id, "record.json");
  const version = { ...n.versions[0], body: "字".repeat(8000) };
  n.versions.push(...Array.from({ length: 21 }, () => ({ ...version, id: randomUUID() })));
  const json = JSON.stringify(n);
  assert.ok(Buffer.byteLength(json) < 512 * 1024);
  await writeFile(file, json);
  const res = await POST(post({ ...version, action: "save", id: n.id, revision: 1 }));
  assert.equal(res.status, 409);
  assert.equal(await readFile(file, "utf8"), json);
});

test("live owner is protected and a crashed writer permits only one recovery at the old revision", async () => {
  const { spawn } = await import("node:child_process");
  const { once } = await import("node:events");
  const note = await freshNote();
  const folder = path.join("data/notes", note.id);
  const module = pathToFileURL(path.join(project, "src/lib/note-lock.ts")).href;
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { acquireNoteLock } from "${module}";
    await acquireNoteLock("${folder}");
    process.stdout.write("locked");
    setInterval(() => {}, 1000);
  `]);
  const exit = once(child, "exit");
  const save = body => POST(post({ ...note.versions[0], action: "save", id: note.id, revision: 1, body }));
  try {
    await Promise.race([once(child.stdout, "data"), exit.then(() => { throw Error("child failed"); })]);
    assert.equal((await save("锁定")).status, 409);
  } finally {
    child.kill("SIGKILL");
    await exit;
  }
  const results = await Promise.all([save("恢复甲"), save("恢复乙")]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const current = JSON.parse(await readFile(path.join(folder, "record.json")));
  assert.equal(current.versions.length, 2);
  assert.equal(current.versions[1].body, results[0].ok ? "恢复甲" : "恢复乙");
});

test("legacy lock and replacement lock are not removed by an unrelated writer", async () => {
  const { acquireNoteLock } = await load("src/lib/note-lock.ts");
  const { rename } = await import("node:fs/promises");
  const n = await freshNote();
  const folder = path.join("data/notes", n.id), lock = path.join(folder, "write.lock");
  const old = await acquireNoteLock(folder);
  await rename(lock, lock + ".old");
  const current = await acquireNoteLock(folder);
  await old();
  await assert.rejects(acquireNoteLock(folder), /正在写入/);
  await current();
  await writeFile(lock, "");
  const response = await POST(post({ action: "link-image", id: n.id, imageWorkId: null }));
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /归属/);
  assert.equal(await readFile(lock, "utf8"), "");
});
