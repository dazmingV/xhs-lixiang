import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, readFile, unlink } from "node:fs/promises";
import { join, parse, resolve, sep } from "node:path";

const sections = ["标题", "正文与话题", "配图提示词", "说明与假设"];
const topic = /#[\p{L}\p{N}_-]+/gu;
const topicLine = /^\s*(?:#[\p{L}\p{N}_-]+\s*)+$/u;
const fenceStart = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const isHan = (char) => char !== undefined && /\p{Script=Han}/u.test(char);

// Both formatting and validation must ignore apparent headings inside fences.
function scan(markdown) {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const rows = [];
  let block;
  for (const [i, line] of lines.entries()) {
    if (block) {
      if (block.end.test(line)) {
        block.closed = true;
        block = undefined;
      } else {
        block.content.push(line);
      }
      continue;
    }
    const match = line.match(fenceStart);
    if (match) {
      const [, marker, info] = match;
      block = { line, number: i + 1, lang: info.trim(), content: [],
        end: new RegExp(`^ {0,3}${marker[0]}{${marker.length},}[ \\t]*$`) };
      rows.push(block);
    } else {
      rows.push({ line, number: i + 1 });
    }
  }
  return { lines, rows };
}

function formatProse(part) {
  const punctuation = { ",": "，", ".": "。", "?": "？", "!": "！", ":": "：", ";": "；" };
  return part
    .replace(/\.{2,}/g, (dots, offset, text) =>
      isHan(text[offset - 1]) || isHan(text[offset + dots.length]) ? "……" : dots)
    .replace(/[ \t]*——[ \t]*/g, " -- ")
    .replace(/(\p{Script=Han})([A-Za-z0-9])/gu, "$1 $2")
    .replace(/([A-Za-z0-9])(\p{Script=Han})/gu, "$1 $2")
    .replace(/(?<=\p{Script=Han})[,.?!:;]|[,.?!:;](?=\p{Script=Han})/gu, (c) => punctuation[c])
    .replace(/[ \t]+([，。！？；：、）】》」])/g, "$1")
    .replace(/([（【《「])[ \t]+/g, "$1");
}

function formatLine(line) {
  const protectedText = /(`+).*?\1|#[\p{L}\p{N}_-]+|https?:\/\/[^\s，。！？]+/gu;
  let result = "";
  let offset = 0;
  for (const match of line.matchAll(protectedText)) {
    result += formatProse(line.slice(offset, match.index)) + match[0];
    offset = match.index + match[0].length;
  }
  return (result + formatProse(line.slice(offset))).trimEnd();
}

export function normalizeNoteMarkdown(markdown) {
  const { lines, rows } = scan(markdown);
  for (const row of rows) {
    if (!row.content) lines[row.number - 1] = formatLine(row.line);
  }
  return lines.join("\n");
}

export function normalizeTextTypography(text) {
  return normalizeNoteMarkdown(text).trim();
}

function field(value, name, multiline = false) {
  if (typeof value !== "string" || !value.trim() || (!multiline && /[\r\n]/.test(value))) {
    throw new Error(`${name} 必须是非空${multiline ? "" : "单行"}文本`);
  }
  return value;
}

export function renderNoteMarkdown(draft) {
  const { docTitle, titles, selectedTitleIndex: pick = 0, body, topics, prompts, assumptions } = draft;
  for (const [key, list] of Object.entries({ titles, topics, prompts })) {
    if (!Array.isArray(list)) throw new Error(`${key} 必须是数组`);
  }
  if (!Number.isInteger(pick) || pick < 0 || pick >= titles.length) {
    throw new Error("selectedTitleIndex 超出标题范围");
  }
  const choices = titles.map((t, i) => {
    const label = i === pick ? "推荐标题" : "备选标题";
    return `- **${label}**：${field(t, "标题").trim()}`;
  });
  const bodyLines = field(body, "正文", true).trim().split("\n");
  const bodyTopics = [];
  const proseLines = [];
  for (const line of bodyLines) {
    if (topicLine.test(line)) bodyTopics.push(...[...line.matchAll(topic)].map((m) => m[0]));
    else proseLines.push(line);
  }
  const cleanedBody = field(proseLines.join("\n").replace(/\n{3,}/g, "\n\n").trim(), "正文", true);
  const uniqueTags = [];
  for (const raw of [...topics, ...bodyTopics]) {
    const name = field(raw, "话题").trim().replace(/^#/, "");
    if (!/^[\p{L}\p{N}_-]+$/u.test(name)) throw new Error(`话题格式无效：${name}`);
    const tag = "#" + name;
    if (!uniqueTags.includes(tag)) uniqueTags.push(tag);
  }
  const parts = [`# ${field(docTitle, "docTitle").trim()}`, "## 标题", choices.join("\n"),
    "## 正文与话题", cleanedBody, uniqueTags.join(" "), "## 配图提示词"];
  for (const [i, item] of prompts.entries()) {
    const hint = `图 ${i + 1} 缺少机位与景别：请使用对象格式并在 scene 填写机位与景别`;
    if (typeof item === "string" || !item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(hint);
    }
    const { text, scene, params = "比例 `3:4` 竖幅｜风格：真实车主手机随拍、自然曝光",
      reference = "纯文字创作，无参考图" } = item;
    if (typeof scene !== "string" || !scene.trim() || /[\r\n]/.test(scene)) throw new Error(hint);
    const sceneParts = scene.split(/[·｜|]/).map((s) => s.trim()).filter((s) => s && s !== "封面");
    if (!sceneParts.length) throw new Error(hint);
    if (i === 0) sceneParts.unshift("封面");
    const label = sceneParts.join(" · ");
    field(text, `图 ${i + 1} 提示词`, true);
    if (/^ {0,3}`{3,}/m.test(text)) throw new Error(`图 ${i + 1} 提示词内不能嵌套围栏`);
    parts.push(`### 图 ${i + 1}（${label}）`,
      "```text\n" + text + "\n```",
      `- **建议参数**：${field(params, "建议参数")}\n- **建议手动上传参考图**：${field(reference, "参考图")}`);
  }
  if (assumptions != null && !Array.isArray(assumptions) && typeof assumptions !== "string") {
    throw new Error("说明与假设须为文本或文本数组");
  }
  if (assumptions?.length) {
    const notes = Array.isArray(assumptions)
      ? assumptions.map((s) => "- " + field(s, "说明")).join("\n")
      : field(assumptions, "说明", true);
    parts.push("---", "## 说明与假设", notes);
  }
  return normalizeNoteMarkdown(parts.join("\n\n") + "\n");
}

const banned = [
  [/同上/, "同上"], [/见图/, "见图"],
  [/\d+(?:\.\d+)?%/, "百分比"],
  [/(?:file:\/\/|\b[a-z]:[\\/]|\/(?:Users|home|tmp|var|private|Volumes|opt|root|mnt|etc|usr)\/)/i, "本机绝对路径"],
];
const ratioPattern = /\b\d+:\d+\b/g;
const clockTime = /^(?:(?:[01]\d|2[0-3]):[0-5]\d|\d:[0-5]\d)$/;
const timeContext = /(?:上午|下午|早上|晚上|中午|凌晨|夜里|今晚|明早|时间|几点|左右)\s*$/;
const promptHeading = /^###\s+图\s*(\d+)(?:\s*[（(](.*)[）)])?\s*$/;

function hasRatio(value) {
  for (const match of value.matchAll(ratioPattern)) {
    const token = match[0];
    if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(token)) continue;
    if (clockTime.test(token) && timeContext.test(value.slice(0, match.index))) continue;
    return true;
  }
  return false;
}

function sceneLabel(label) {
  return label.split(/[·｜|]/).map((s) => s.trim()).filter((s) => s && s !== "封面");
}

export function validateNoteMarkdown(markdown, { expectedPrompts = 6 } = {}) {
  const errors = [];
  const warnings = [];
  const stats = { titleCount: 0, bodyChars: 0, topicCount: 0, promptCount: 0 };
  const error = (row, message) => errors.push(`第 ${row.number} 行：${message}`);
  if (!Number.isInteger(expectedPrompts) || expectedPrompts < 1 || expectedPrompts > 12) {
    errors.push("提示词数量 --prompts 必须为 1 至 12 的整数");
  }
  if (markdown.startsWith("\uFEFF") || markdown.includes("\r")) errors.push("文档须使用无 BOM 的 UTF-8 和 LF 换行");
  const { rows } = scan(markdown);
  const headings = new Map();
  const tags = new Set();
  let section;
  let recommended = 0;
  let topicLines = 0;
  let pendingPrompt;
  for (const row of rows) {
    const line = row.line.trim();
    if (row.content) {
      if (!row.closed) error(row, "代码块未闭合");
      if (section !== "配图提示词") {
        error(row, "代码块只能位于配图提示词节");
        continue;
      }
      if (row.lang && row.lang !== "text") {
        error(row, "提示词代码块只允许 text 或无语言标签");
        continue;
      }
      stats.promptCount++;
      if (!pendingPrompt) {
        error(row, `图 ${stats.promptCount} 前缺少「### 图 ${stats.promptCount}（机位与景别）」标题`);
      } else {
        if (pendingPrompt.number !== stats.promptCount) {
          error(row, `图编号应为 ${stats.promptCount}，实际为 ${pendingPrompt.number}`);
        }
        if (!sceneLabel(pendingPrompt.label ?? "").length) {
          error(row, `图 ${stats.promptCount} 缺少机位与景别`);
        }
      }
      pendingPrompt = undefined;
      if (!row.content.join("\n").trim()) error(row, "提示词不能为空");
      for (const [i, value] of row.content.entries()) {
        for (const [pattern, reason] of banned) {
          if (pattern.test(value)) error({ number: row.number + i + 1 }, `提示词禁止包含${reason}`);
        }
        if (hasRatio(value)) error({ number: row.number + i + 1 }, "提示词禁止包含比例数字");
      }
      continue;
    }
    if (!line) continue;
    const heading = /^##\s+(.+)$/.exec(line);
    if (heading) {
      pendingPrompt = undefined;
      section = heading[1];
      if (!sections.includes(section)) error(row, `未知章节：${section}`);
      else if (headings.has(section)) error(row, `重复章节：${section}`);
      else {
        if (section !== sections[headings.size]) error(row, `章节顺序错误：${section}`);
        headings.set(section, row);
      }
      continue;
    }
    if (section === "标题") {
      const title = /^-\s+\*\*(推荐标题|备选标题)\*\*[：:]\s*(.*)$/.exec(line);
      if (!title?.[2].trim()) error(row, "标题为空或格式错误");
      else {
        stats.titleCount++;
        if (title[1] === "推荐标题") recommended++;
      }
    } else if (section === "正文与话题") {
      if (/——/.test(line)) error(row, "正文含全角破折号");
      if (/CLARIFICATION|说明与假设/i.test(line)) error(row, "正文混入 CLARIFICATION 或说明与假设");
      if (topicLine.test(line)) {
        topicLines++;
        if (topicLines > 1) error(row, "正文与话题节只能有一行话题");
      }
      const prose = line.replace(topic, (tag) => { tags.add(tag); return ""; }).replace(/\s/g, "");
      stats.bodyChars += [...prose].length;
    } else if (section === "配图提示词") {
      const headingMatch = promptHeading.exec(line);
      if (headingMatch) pendingPrompt = { number: Number(headingMatch[1]), label: headingMatch[2] ?? "" };
    }
  }
  for (const name of sections.slice(0, 3)) {
    if (!headings.has(name)) errors.push(`缺少章节：## ${name}`);
  }
  if (stats.titleCount < 1 || stats.titleCount > 5) errors.push("标题须为 1 至 5 条");
  if (recommended !== 1) errors.push("标题节须有且仅有 1 个推荐标题");
  if (!stats.bodyChars) errors.push("正文与话题节的正文不能为空");
  stats.topicCount = tags.size;
  if (tags.size < 3 || tags.size > 10) errors.push("正文与话题节须有 3 至 10 个不同话题");
  if (stats.promptCount !== expectedPrompts) {
    errors.push(`配图提示词数量应为 ${expectedPrompts}，实际为 ${stats.promptCount}`);
  }
  return { ok: !errors.length, errors, warnings, stats };
}

function localDate() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("");
}

async function ensureDirectory(dir) {
  let current = parse(dir).root;
  for (const name of dir.slice(current.length).split(sep).filter(Boolean)) {
    current = join(current, name);
    const stat = await lstat(current).catch(async (e) => {
      if (e.code !== "ENOENT") throw e;
      try {
        await mkdir(current);
      } catch (err) {
        if (err.code !== "EEXIST") throw err;
      }
      return lstat(current);
    });
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`输出路径必须为真实目录，禁止软链接：${current}`);
  }
}

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export async function saveNoteMarkdown({ slug, date = localDate(), markdown, exportsDir = "data/exports" }) {
  if (typeof slug !== "string" || slug.length > 80 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error("slug 仅允许小写英文、数字和单个连接用连字符，长度为 1 至 80");
  }
  if (typeof date !== "string" || !/^\d{8}$/.test(date)) throw new Error("date 须为 YYYYMMDD");
  const iso = date.replace(/^(....)(..)(..)$/, "$1-$2-$3");
  if (!Number.isFinite(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso) {
    throw new Error("date 不是有效日期");
  }
  const dir = resolve(exportsDir);
  const bytes = Buffer.from(markdown);
  const sha256 = digest(bytes);
  await ensureDirectory(dir);
  const temp = join(dir, `.tmp-${randomUUID()}.md`);
  const handle = await open(temp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    for (let version = 1; ; version++) {
      const path = join(dir, `${slug}-${date}${version === 1 ? "" : "-v" + version}.md`);
      try {
        // Unlike rename(), link() atomically fails on an existing destination.
        await link(temp, path);
      } catch (e) {
        if (e.code === "EEXIST") continue;
        throw e;
      }
      const saved = await readFile(path);
      if (!saved.equals(bytes) || digest(saved) !== sha256) throw new Error(`回读校验失败：${path}`);
      return { path, version, sha256 };
    }
  } finally {
    await unlink(temp);
  }
}
