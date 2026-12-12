import { createLocalNote, restorePair, adoptVersion, generateNote, linkNoteImage, listNotes, NoteError, notesReady, readNote, reviseNote, saveManualVersion } from "../../../lib/note-service.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const fail = (error: unknown) => json(
  { draft: error instanceof NoteError ? error.draft : undefined, error: error instanceof NoteError ? error.message : "文案操作未完成，已有输入与旧稿已保留。" },
  error instanceof NoteError ? error.status : 500,
);

export async function GET(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get("id");
    if (id !== null) return json({ note: await readNote(id) });
    const [notes, ready] = await Promise.all([listNotes(), notesReady()]);
    return json({ ...notes, ...ready });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const url = new URL(request.url);
  const host = request.headers.get("host") ?? url.host;
  if (origin && (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) || origin !== `${url.protocol}//${host}`)) {
    return json({ error: "不接受其他站点发起的文案请求。" }, 403);
  }
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return json({ error: "请使用 JSON 提交文案请求。" }, 400);
  }
  if (Number(request.headers.get("content-length") ?? 0) > 64 * 1024) {
    return json({ error: "提交内容过大。" }, 413);
  }

  let data;
  try {
    data = await request.json();
  } catch {
    return json({ error: "JSON 格式无效。" }, 400);
  }
  if (!data || typeof data !== "object") return json({ error: "请求参数无效。" }, 400);

  try {
    if (data.action === "create") {
      return json({ note: await createLocalNote(data, "manual") }, 201);
    }
    if (data.action === "generate") {
      const note = await generateNote(data.input, typeof data.id === "string" ? data.id : undefined);
      return json({ note }, 201);
    }
    const revision = data.revision;
    if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 0)) throw new NoteError("修订号无效。");
    if (data.action === "restore-pair") {
      if (revision === undefined || typeof data.pairId !== "string") throw new NoteError("缺少图文版本。");
      return json({ note: await restorePair(data.id, data.pairId, revision) });
    }
    if (data.action === "revise") {
      if (typeof data.id !== "string" || typeof data.baseVersionId !== "string") {
        throw new NoteError("缺少作品或版本编号。", 400);
      }
      const note = await reviseNote(data.id, data.baseVersionId, data.instruction, data.scope ?? "all", revision);
      return json({ note });
    }
    if (data.action === "save") {
      if (typeof data.id !== "string") throw new NoteError("缺少作品编号。", 400);
      const note = await saveManualVersion(data.id, {
        titles: data.titles,
        selectedTitleIndex: data.selectedTitleIndex,
        body: data.body,
        topics: data.topics,
        imageIdea: data.imageIdea,
        clarifications: data.clarifications,
      }, revision);
      return json({ note });
    }
    if (data.action === "adopt") {
      if (typeof data.id !== "string" || typeof data.versionId !== "string") {
        throw new NoteError("缺少作品或版本编号。", 400);
      }
      const note = await adoptVersion(
        data.id,
        data.versionId,
        typeof data.selectedTitleIndex === "number" ? data.selectedTitleIndex : undefined,
        revision,
      );
      return json({ note });
    }
    if (data.action === "link-image") {
      if (typeof data.id !== "string" || (data.imageWorkId !== null && typeof data.imageWorkId !== "string")) {
        throw new NoteError("缺少作品编号或图片编号。", 400);
      }
      const note = await linkNoteImage(data.id, data.imageWorkId, revision);
      return json({ note });
    }
    throw new NoteError("不支持的文案操作。", 400);
  } catch (error) {
    return fail(error);
  }
}
