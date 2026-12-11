"use client";

import { useRef, useState } from "react";
import type { ImageRecord } from "@/lib/image-record";

export default function CreationForm({ records, onRecord }: { records: ImageRecord[]; onRecord: (record: ImageRecord) => void }) {
  const [mode, setMode] = useState("reuse");
  const [description, setDescription] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const requestId = useRef<string | null>(null);
  const submitting = useRef(false);
  const available = records.filter((record) => !record.reused && (!record.creation || record.creation.status === "SUCCEED") && (!record.remix || record.remix.status === "SUCCEED"));
  function changed() { requestId.current = null; setMessage(""); }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setMessage("");
    requestId.current ??= crypto.randomUUID();
    try {
      let response: Response;
      if (mode === "reuse") {
        response = await fetch("/api/images", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: requestId.current, sourceId: sourceId || available[0]?.id, description }) });
      } else {
        const body = new FormData(); body.set("id", requestId.current); body.set("description", description); if (image) body.set("image", image);
        setMessage("正在准备参考图与提示词……");
        response = await fetch("/api/creation", { method: "POST", body });
      }
      let data = await response.json();
      if (!response.ok) throw new Error(data.error || "保存未完成，请保留输入后重试。");
      onRecord(data.record);
      if (mode === "create" && data.record.creation.status === "PREPARED") {
        setMessage("正在提交 1 张图片编辑……");
        response = await fetch("/api/creation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: requestId.current, action: "generate" }) });
        data = await response.json();
        if (!response.ok) throw new Error(data.error || "提交结果未确认，请在历史中核对，不要新建重复生成。");
        onRecord(data.record);
      }
      setMessage(mode === "reuse" ? "已另存作品，沿用原图片与原提示词。本次没有调用模型。" : "任务已保留，请查看下方状态与提示词。");
      // Keep this ID until input changes, so a repeated click returns the same version.
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "请求中断，请刷新历史记录核对；相同输入重试沿用同一任务编号。"); }
    finally { submitting.current = false; setBusy(false); }
  }
  return <section className="remix-setup" aria-labelledby="create-title">
    <div className="panel-header"><h2 id="create-title">图片创作</h2></div>
    <div className="image-tabs" role="group" aria-label="创作方式">
      <button className="plain-button" type="button" disabled={busy} aria-pressed={mode === "reuse"} onClick={() => { setMode("reuse"); changed(); }}>沿用已有图片</button>
      <button className="plain-button" type="button" disabled={busy} aria-pressed={mode === "create"} onClick={() => { setMode("create"); changed(); }}>生成新图片</button>
    </div>
    <p className="panel-description">{mode === "reuse" ? "选一张之前的图片，添加作品说明并另存。画面保持不变，不消耗模型额度。" : "默认参考：2025 款理想 L6 Max 智能焕新版，白外棕内。上传自己的照片时以照片为准。生成时会把参考图与描述发送给魔搭，并使用模型额度。"}</p>
    <form onSubmit={submit}>
      {mode === "reuse" ? <label className="field">已有图片
        <select required disabled={busy || !available.length} value={sourceId || available[0]?.id || ""} onChange={(event) => { setSourceId(event.target.value); changed(); }}>
          {!available.length && <option value="">暂无已完成图片</option>}
          {available.map((record) => <option key={record.id} value={record.id}>{new Date(record.createdAt).toLocaleString("zh-CN")} · {record.remix ? "历史换景图片" : "历史生成图片"} · {record.prompt.slice(0,35)}</option>)}
        </select>
      </label> : <label className="field">参考图（可选）<input disabled={busy} type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { setImage(event.target.files?.[0] ?? null); changed(); }} /></label>}
      <label className="field">{mode === "reuse" ? "作品说明" : "画面描述"}
        <textarea required maxLength={2000} rows={3} disabled={busy} value={description} placeholder={mode === "reuse" ? "例如：先用这张历史图片整理作品，保留原画面。" : "例如：保留车辆外观，改成傍晚湖边的自然光，画面干净。"} onChange={(event) => { setDescription(event.target.value); changed(); }} />
      </label>
      <button className="copy-button" type="submit" disabled={busy || (mode === "reuse" && !available.length)}>{busy ? "正在处理……" : mode === "reuse" ? "另存为新作品" : "生成 1 张图片"}</button>
      <p className="form-feedback" role="status" aria-live="polite">{message}</p>
    </form>
  </section>;
}
