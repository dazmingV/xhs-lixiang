import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  normalizeNoteMarkdown, normalizeTextTypography, renderNoteMarkdown, validateNoteMarkdown,
} from "../scripts/lib/markdown-note.mjs";

const cli = resolve("scripts/export-note.mjs");
const execute = promisify(execFile);
const draft = {
  slug: "rain-light", date: "20261220", docTitle: "雨后的白车",
  titles: ["雨停了，车身上还留着天光", "白色L6和一场小雨", "雨后的停车场"], selectedTitleIndex: 1,
  body: "雨停了,白色L6的车身上还留着天光。\n\n低头看——水洼里还有1辆。",
  topics: ["理想L6", "#雨后", "随手拍"],
  prompts: ["左前方平视全景", "右侧低机位全景", "正后方平视全景", "左后方高机位远景",
    "正前方低机位全景", "右前方俯拍全景"].map((scene) => ({
      scene, text: `雨后露天停车场，一辆白色理想 L6，${scene}，整车居中，保留自然漆面反光和车轮轮廓，阴天柔光，手机随拍，无人物、文字或水印。不依赖参考照片。`,
    })),
  assumptions: ["仅用于格式测试，场景为虚构。"],
};
const good = renderNoteMarkdown(draft);

async function sandbox(t) {
  await mkdir(".tmp", { recursive: true });
  const dir = await mkdtemp(join(await realpath(".tmp"), "md-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function run(cwd, args, want = 0) {
  // An isolated cwd also contains any accidental use of the CLI default path.
  let stdout;
  try {
    ({ stdout } = await execute(process.execPath, [cli, ...args], { cwd }));
    assert.equal(want, 0, stdout);
  } catch (e) {
    assert.equal(e.code, want, e.stdout || e.message);
    stdout = e.stdout;
  }
  const report = JSON.parse(stdout.trimEnd().split("\n").at(-1));
  assert.equal(report.ok, want === 0);
  return report;
}

async function input(dir, value, name = "draft.json") {
  await writeFile(join(dir, name), JSON.stringify(value));
  return ["--input", name, "--out-dir", "out"];
}

test("JSON -> UTF-8 Markdown -> check, exact bytes and hash", async (t) => {
  const dir = await sandbox(t);
  const result = await run(dir, await input(dir, draft));
  assert.deepEqual(result, { ok: true, version: 1, promptCount: 6,
    path: join(dir, "out/rain-light-20261220.md"),
    sha256: createHash("sha256").update(good).digest("hex") });
  assert.deepEqual(await readFile(result.path), Buffer.from(good));
  assert.match(good, /- \*\*推荐标题\*\*：白色 L6 和一场小雨/);
  assert.match(good, /雨停了，白色 L6 的车身上还留着天光。\n\n低头看 -- 水洼里还有 1 辆。/);
  assert.match(good, /#理想L6 #雨后 #随手拍/);
  assert.match(good, /## 说明与假设\n\n- 仅用于格式测试/);
  assert.ok(!/[\r\uFEFF]/.test(good));
  const report = await run(dir, ["--check", result.path]);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.stats, { titleCount: 3, bodyChars: [..."雨停了，白色L6的车身上还留着天光。低头看--水洼里还有1辆。"].length,
    topicCount: 3, promptCount: 6 });
});

test("typography is idempotent and preserves inline code, topics and fenced text", () => {
  const code = "```text\n白色L6——车,有3辆  \n## 标题\n```";
  const raw = "开L6去看2场电影——好呀! #车主L6 `开L6——2次`\r\n" + code;
  const expected = "开 L6 去看 2 场电影 -- 好呀！ #车主L6 `开L6——2次`\n" + code;
  assert.equal(normalizeNoteMarkdown(raw), expected);
  assert.equal(normalizeNoteMarkdown(expected), expected);
  assert.equal(normalizeTextTypography("下雨,今天开了7.5公里。"), "下雨，今天开了 7.5 公里。");
  assert.ok(validateNoteMarkdown(good.replaceAll("```text", "```")).ok);
  assert.ok(validateNoteMarkdown(good.replace("雨后露天", "## 标题\n雨后露天")).ok);
});

test("sequential versions never overwrite previously exported bytes", async (t) => {
  const dir = await sandbox(t);
  const saved = [];
  for (const version of [1, 2, 3]) {
    const note = { ...draft, body: `第${version}稿` };
    const result = await run(dir, await input(dir, note));
    assert.equal(result.version, version);
    assert.equal(result.path, join(dir, `out/rain-light-20261220${version > 1 ? "-v" + version : ""}.md`));
    saved.push([result.path, Buffer.from(renderNoteMarkdown(note))]);
  }
  for (const [path, bytes] of saved) assert.deepEqual(await readFile(path), bytes);
  assert.equal((await readdir(join(dir, "out"))).length, 3);
});

test("concurrent processes publish distinct intact notes", async (t) => {
  const dir = await sandbox(t);
  const notes = ["甲", "乙"].map((body) => ({ ...draft, body }));
  const args = await Promise.all(notes.map((note, i) => input(dir, note, i + ".json")));
  const results = await Promise.all(args.map((a) => run(dir, a)));
  assert.deepEqual(results.map((r) => r.version).sort(), [1, 2]);
  for (const [i, result] of results.entries()) {
    assert.equal(await readFile(result.path, "utf8"), renderNoteMarkdown(notes[i]));
  }
  assert.deepEqual((await readdir(join(dir, "out"))).sort(), ["rain-light-20261220-v2.md", "rain-light-20261220.md"]);
});

test("check rejects invalid sections, titles, body, topics and prompt blocks with diagnostics", async (t) => {
  const dir = await sandbox(t);
  const cases = [
    ...["标题", "正文与话题", "配图提示词"].map((s) => [good.replace("## " + s, ""), "缺少章节：## " + s]),
    [good.replace("## 标题", "## 配图提示词"), "章节顺序"],
    [good + "## 标题\n", "重复章节"],
    [good.replace(/推荐标题\*\*：.*/, "推荐标题**： "), "标题为空"],
    [good.replace("## 标题", "## 标题\n" + "- **备选标题**：测试\n".repeat(3)), "1 至 5"],
    [good.replace(/正文与话题[^#]*/, "正文与话题\n"), "正文不能为空"],
    [good.replace("--", "——"), "全角破折号"],
    [good.replace("低头看", "CLARIFICATION"), "CLARIFICATION"],
    [good.replace("低头看", "说明与假设"), "说明与假设"],
    [good.replace("#随手拍", ""), "3 至 10"],
    [good.replace(draft.prompts[0].text, " "), "提示词不能为空"],
    [good.replace("```text", "```js"), "语言标签"],
    [good.replace(/\n```\n\n- \*\*建议参数[^\x00]*$/, ""), "未闭合"],
    [good.replace(/```text[\s\S]*?```/, ""), "实际为 5"],
    ["\uFEFF" + good, "BOM"], [good.replaceAll("\n", "\r\n"), "LF"],
    ...Object.entries({ "同上": "同上", "见图": "见图", "比例3:4": "比例数字", "80%": "百分比",
      "2.5%": "百分比", "/Users/xxx": "绝对路径", "file://car": "绝对路径", "C:\\cars": "绝对路径" })
      .map(([bad, why]) => [good.replace("雨后露天", bad), why]),
  ];
  for (const [text, reason] of cases) {
    await writeFile(join(dir, "note.md"), text);
    const report = await run(dir, ["--check", "note.md"], 1);
    assert.ok(report.errors.some((e) => e.includes(reason)), JSON.stringify(report));
    if (reason === "同上") assert.ok(report.errors[0].includes(`第 ${text.split("同上")[0].split("\n").length} 行`));
    assert.equal(await readFile(join(dir, "note.md"), "utf8"), text);
  }
});

test("custom prompt counts in both modes, including boundaries and invalid options", async (t) => {
  const dir = await sandbox(t);
  for (const n of [1, 3, 12]) {
    const prompts = Array.from({ length: n }, (_, i) => ({ scene: "独立机位 " + (i + 1), text: "雨后停车场，白色理想 L6，机位 " + (i + 1) + "，阴天柔光，手机随拍。" }));
    const args = await input(dir, { ...draft, prompts, assumptions: undefined });
    const result = await run(dir, [...args, "--prompts", String(n)]);
    assert.equal((await run(dir, ["--check", result.path, "--prompts", String(n)])).stats.promptCount, n);
    await run(dir, ["--check", result.path], 1);
  }
  await writeFile(join(dir, "six.md"), good);
  for (const value of ["0", "3", "13", "1.5", "abc"]) {
    await run(dir, ["--check", "six.md", "--prompts", value], 1);
  }
  await run(dir, ["--check", "six.md", "--input", "draft.json"], 1);
  await run(dir, ["--check", "six.md", "--unknown", "6"], 1);
});

test("invalid inputs fail before creating output or temporary files", async (t) => {
  const dir = await sandbox(t);
  for (const slug of ["../outside", "/abs", "Upper", "中文", "a/b", "..", "-a", "a--b", "a".repeat(81)]) {
    const report = await run(dir, await input(dir, { ...draft, slug }), 1);
    assert.match(report.errors[0], /slug/);
  }
  for (const fields of [{ date: "20260230" }, { date: "../date" }, { body: "" }, { topics: [] },
    { titles: [] }, { selectedTitleIndex: -1 },
    { prompts: [{ scene: "左前方平视全景", text: "同上" }, ...draft.prompts.slice(1)] }]) {
    await run(dir, await input(dir, { ...draft, ...fields }), 1);
  }
  await writeFile(join(dir, "draft.json"), "{");
  await run(dir, ["--input", "draft.json", "--out-dir", "out"], 1);
  assert.deepEqual(await readdir(dir), ["draft.json"]);
});

test("symlinked output, parent and ancestor are rejected without writing through", async (t) => {
  const dir = await sandbox(t);
  await mkdir(join(dir, "real"));
  await symlink(join(dir, "real"), join(dir, "out"), "dir");
  const args = await input(dir, draft);
  for (const dest of ["out", "out/sub", "out/a/sub"]) {
    const result = await run(dir, [...args.slice(0, -1), dest], 1);
    assert.match(result.errors[0], /软链接/);
  }
  assert.deepEqual(await readdir(join(dir, "real")), []);
});

test("existing destination symlink is never followed or replaced", async (t) => {
  const dir = await sandbox(t);
  await mkdir(join(dir, "out"));
  await symlink(join(dir, "other"), join(dir, "out/rain-light-20261220.md"));
  const result = await run(dir, await input(dir, draft));
  assert.equal(result.version, 2);
  assert.deepEqual((await readdir(dir)).sort(), ["draft.json", "out"]);
});

test("local date, longest valid slug and an alternate output directory", async (t) => {
  const dir = await sandbox(t);
  const slug = "a".repeat(80);
  const args = await input(dir, { ...draft, slug, date: undefined });
  const today = () => {
    const now = new Date();
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("");
  };
  const before = today();
  const result = await run(dir, [...args.slice(0, -1), "a/b/out"]);
  assert.ok([before, today()].some((date) => result.path === join(dir, "a/b/out", slug + "-" + date + ".md")));
});

test("an existing plain file in the output path stays intact", async (t) => {
  const dir = await sandbox(t);
  await writeFile(join(dir, "out"), "keep");
  const args = await input(dir, draft);
  await run(dir, args, 1);
  assert.equal(await readFile(join(dir, "out"), "utf8"), "keep");
  assert.deepEqual((await readdir(dir)).sort(), ["draft.json", "out"]);
});

test("topic lines inside body merge once and duplicate topic lines are rejected", () => {
  const merged = renderNoteMarkdown({
    ...draft,
    body: "雨停了，车身还留着天光。\n\n#理想L6 #雨后",
    topics: ["#雨后", "理想L6", "随手拍"],
  });
  assert.equal((merged.match(/^#[\w\u4e00-\u9fff ]+$/gm) ?? []).length, 1);
  assert.match(merged, /\n雨停了，车身还留着天光。\n\n#雨后 #理想L6 #随手拍\n/);
  assert.ok(validateNoteMarkdown(merged).ok);
  const onlyBodyTopics = renderNoteMarkdown({ ...draft, body: "雨停了。\n\n#理想L6 #雨后 #随手拍", topics: [] });
  assert.match(onlyBodyTopics, /\n#理想L6 #雨后 #随手拍\n/);
  assert.ok(validateNoteMarkdown(onlyBodyTopics).ok);
  assert.throws(() => renderNoteMarkdown({ ...draft, body: "#理想L6 #雨后 #随手拍", topics: [] }), /正文/);
  const duplicated = good.replace("## 配图提示词", "#理想L6 #雨后 #随手拍\n\n## 配图提示词");
  assert.ok(validateNoteMarkdown(duplicated).errors.some((e) => e.includes("只能有一行话题")));
});

test("ellipsis next to Chinese becomes full-width while English dots stay", () => {
  assert.equal(normalizeTextTypography("英文...混排"), "英文……混排");
  assert.equal(normalizeTextTypography("等等.."), "等等……");
  assert.equal(normalizeTextTypography("Wait... what happens?"), "Wait... what happens?");
  assert.equal(normalizeTextTypography("中文……收尾"), "中文……收尾");
});

test("prompt check allows clock times but rejects aspect ratios", () => {
  for (const time of ["上午 10:30 的停车场", "下午 9:16 的停车场"]) {
    assert.ok(validateNoteMarkdown(good.replace(draft.prompts[0].text, time)).ok, time);
  }
  for (const ratio of ["画面比例 3:4", "竖向 9:16 构图", "横向 16:9 构图"]) {
    const report = validateNoteMarkdown(good.replace(draft.prompts[0].text, ratio));
    assert.ok(report.errors.some((e) => e.includes("比例数字")), ratio);
  }
});

test("scene dedupes cover label and camera shot is required", () => {
  const withCover = renderNoteMarkdown({
    ...draft,
    prompts: draft.prompts.map((p, i) => (i === 0 ? { ...p, scene: "封面 · 左前方平视全景" } : p)),
  });
  assert.match(withCover, /### 图 1（封面 · 左前方平视全景）/);
  assert.ok(validateNoteMarkdown(withCover).ok);
  for (const prompts of [
    draft.prompts.map((p, i) => (i === 0 ? { ...p, scene: "封面" } : p)),
    draft.prompts.map((p) => p.text),
  ]) {
    assert.throws(() => renderNoteMarkdown({ ...draft, prompts }), /缺少机位与景别/);
  }
  const bareCover = good.replace("### 图 2（右侧低机位全景）", "### 图 2（封面）");
  assert.ok(validateNoteMarkdown(bareCover).errors.some((e) => e.includes("缺少机位与景别")));
  const noHeading = good.replace("### 图 2（右侧低机位全景）\n\n", "");
  assert.ok(validateNoteMarkdown(noHeading).errors.some((e) => e.includes("图 2 前缺少")));
});

test("CLI help and Chinese errors for missing files and invalid JSON", async (t) => {
  const dir = await sandbox(t);
  const help = await execute(process.execPath, [cli, "--help"], { cwd: dir });
  assert.match(help.stdout, /用法/);
  await writeFile(join(dir, "bad.json"), "{");
  const badJson = await run(dir, ["--input", "bad.json", "--out-dir", "out"], 1);
  assert.match(badJson.errors[0], /草稿 JSON 格式错误/);
  const missing = await run(dir, ["--input", "missing.json"], 1);
  assert.match(missing.errors[0], /找不到文件/);
  const dirInput = await run(dir, ["--check", "."], 1);
  assert.match(dirInput.errors[0], /目录/);
});
