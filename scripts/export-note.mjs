import { readFile } from "node:fs/promises";
import { renderNoteMarkdown, saveNoteMarkdown, validateNoteMarkdown } from "./lib/markdown-note.mjs";

const usage = `用法：
  npm run export:note -- --input <draft.json> [--out-dir <dir>] [--prompts <1-12>]
  npm run export:note -- --check <note.md> [--prompts <1-12>]
  npm run export:note -- --help

  --input    读取结构化 JSON 草稿，排版、校验并保存为 Markdown
  --check    只读校验已有 Markdown 成稿
  --out-dir  指定输出目录，默认 data/exports
  --prompts  配图提示词数量，默认 6，允许 1 至 12`;

async function readText(path) {
  let bytes;
  try {
    bytes = await readFile(path);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`找不到文件：${path}`);
    if (error.code === "EACCES") throw new Error(`没有权限读取文件：${path}`);
    if (error.code === "EISDIR") throw new Error(`路径是目录，不是文件：${path}`);
    throw new Error(`读取文件失败：${path}（${error.code ?? error.message}）`);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`文件不是有效的 UTF-8 编码：${path}`);
  }
}

async function run(args) {
  const options = new Map();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    const value = args[i + 1];
    if (!["--input", "--check", "--out-dir", "--prompts"].includes(key) ||
        options.has(key) || !value || value.startsWith("--")) throw new Error(`参数无效：${key}。用 --help 查看用法`);
    options.set(key, value);
  }
  const input = options.get("--input");
  const check = options.get("--check");
  if (!!input === !!check || (check && options.has("--out-dir"))) {
    throw new Error("使用 --input <draft.json> [--out-dir <dir>] 或 --check <note.md>");
  }
  const count = options.get("--prompts") ?? "6";
  if (!/^(?:[1-9]|1[0-2])$/.test(count)) throw new Error("--prompts 仅允许 1 至 12");
  const source = await readText(input ?? check);
  let draft = null;
  if (input) {
    try {
      draft = JSON.parse(source);
    } catch (error) {
      throw new Error(`草稿 JSON 格式错误：${error.message}`);
    }
    if (!draft || typeof draft !== "object" || Array.isArray(draft)) {
      throw new Error("草稿 JSON 顶层必须是对象");
    }
  }
  const markdown = input ? renderNoteMarkdown(draft) : source;
  const report = validateNoteMarkdown(markdown, { expectedPrompts: Number(count) });
  if (check || !report.ok) return report;
  const saved = await saveNoteMarkdown({ slug: draft.slug, date: draft.date, markdown,
    exportsDir: options.get("--out-dir") });
  return { ok: true, ...saved, promptCount: report.stats.promptCount };
}

try {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(usage);
  } else {
    const report = await run(args);
    console.log(JSON.stringify(report));
    if (!report.ok) process.exitCode = 1;
  }
} catch (error) {
  console.log(JSON.stringify({ ok: false, errors: [error.message] }));
  process.exitCode = 1;
}
