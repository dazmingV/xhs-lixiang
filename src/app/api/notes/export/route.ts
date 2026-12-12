import { buildNoteExportZip, ExportError } from "../../../../lib/note-export.ts";
import { NoteError, readNote } from "../../../../lib/note-service.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const baseHeaders = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  const versionId = params.get("versionId");
  const imageId = params.get("imageId");

  if (!id) {
    return Response.json({ error: "请提供要导出的作品编号。" }, { status: 400, headers: baseHeaders });
  }

  try {
    const note = await readNote(id);
    const revision = params.get("revision");
    if (revision !== null && (revision !== String(note.pairs?.length ?? 0) || versionId !== note.adoptedVersionId)) {
      throw new ExportError("图文组合已变化，请刷新后重新核对。", 409);
    }
    const bundle = await buildNoteExportZip(note, versionId, imageId);
    return new Response(new Uint8Array(bundle.zip), {
      status: 200,
      headers: {
        ...baseHeaders,
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${bundle.filename}"`,
      },
    });
  } catch (error) {
    if (error instanceof NoteError || error instanceof ExportError) {
      return Response.json({ error: error.message }, { status: error.status, headers: baseHeaders });
    }
    return Response.json({ error: "导出图文包失败，请检查作品与图片文件。" }, { status: 500, headers: baseHeaders });
  }
}
