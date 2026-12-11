"use client";

import { useEffect, useRef, useState } from "react";
import type { ImageRecord } from "@/lib/image-record";
import { times, places } from "@/lib/scene-options";

type Box = { left: number; top: number; width: number; height: number };

export default function RemixForm({ onRecord }: { onRecord: (record: ImageRecord) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [box, setBox] = useState<Box | undefined>();
  const [sourceTime, setSourceTime] = useState("");
  const [sourcePlace, setSourcePlace] = useState("");
  const [automatic, setAutomatic] = useState(true);
  const [chosenTime, setChosenTime] = useState("night");
  const [chosenPlace, setChosenPlace] = useState("garage");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [ready, setReady] = useState<{ modelReady: boolean; providerConfigured: boolean } | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const targetTime = automatic ? ({ day: "night", dusk: "day", night: "dusk" }[sourceTime] ?? "night") : chosenTime;
  const targetPlace = automatic ? ({ street: "garage", garage: "outdoors", outdoors: "garage" }[sourcePlace] ?? "garage") : chosenPlace;

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/remix", { signal: controller.signal }).then((response) => {
      if (!response.ok) throw new Error();
      return response.json();
    }).then(setReady).catch(() => { if (!controller.signal.aborted) setMessage("无法读取换景服务状态，请刷新后重试。"); });
    return () => controller.abort();
  }, []);

  async function prepare(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    if (file.size > 12 * 1024 * 1024) { setMessage("图片须在 12 MB 以内。"); return; }
    if (sourceTime === targetTime || sourcePlace === targetPlace) { setMessage("目标时间和地点都须区别于原图。"); return; }
    setBusy(true); setMessage("");
    const form = new FormData();
    form.set("id", crypto.randomUUID()); form.set("image", file);
    form.set("scene", JSON.stringify({ sourceTime, sourcePlace, targetTime, targetPlace, details }));
    if (box) form.set("box", JSON.stringify(box));
    try {
      const response = await fetch("/api/remix", { method: "POST", body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "主体处理失败。");
      onRecord(result.record);
      setMessage("主体已分离并保存。请检查抠图，再点击下方“生成换景图”。本步骤未消耗生图额度。");
    } catch (error) { setMessage(error instanceof Error ? error.message : "主体处理失败，原图未改变。"); }
    finally { setBusy(false); }
  }

  return (
    <section className="remix-setup" aria-labelledby="remix-title">
      <div className="panel-header"><h2 id="remix-title">主体复刻换景</h2><span className="panel-description">保留车辆，换个时间与地点</span></div>
      <form onSubmit={prepare}>
        <label className="field">上传原图
          <input type="file" accept="image/png,image/jpeg,image/webp" required disabled={busy} onChange={(event) => {
            const next = event.target.files?.[0] ?? null;
            setFile(next); setBox(undefined); setMessage(""); if (!next) setPreview("");
          }} />
        </label>
        <p className="panel-description">PNG、JPEG 或 WebP，12 MB 以内。车辆自动分离；多辆车或边缘不准时，可在原图上拖动框选主体。</p>
        {preview && <div className="source-picker">
          <img src={preview} alt="待换景原图，可拖动框选车辆" draggable={false}
            onPointerDown={(event) => {
              if (busy) return;
              const rect = event.currentTarget.getBoundingClientRect();
              start.current = { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerUp={(event) => {
              const from = start.current; start.current = null;
              if (!from || busy) return;
              const rect = event.currentTarget.getBoundingClientRect();
              const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
              const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
              if (Math.abs(x - from.x) >= 0.05 && Math.abs(y - from.y) >= 0.05) setBox({ left: Math.min(x, from.x), top: Math.min(y, from.y), width: Math.abs(x - from.x), height: Math.abs(y - from.y) });
            }} onPointerCancel={() => { start.current = null; }} />
          {box && <div className="subject-box" style={{ left: `${box.left * 100}%`, top: `${box.top * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }} />}
        </div>}
        {box && <button type="button" className="plain-button" disabled={busy} onClick={() => setBox(undefined)}>取消框选，自动分离</button>}
        {preview && <details className="portable-prompt"><summary>用数值指定主体范围（百分比）</summary><div className="scene-fields">
          {([["left", "左边距"], ["top", "上边距"], ["width", "宽度"], ["height", "高度"]] as const).map(([key, label]) => <label className="field" key={key}>{label}<input type="number" min={key === "width" || key === "height" ? 5 : 0} max={100} disabled={busy} value={Math.round((box ?? { left: 0, top: 0, width: 1, height: 1 })[key] * 100)} onChange={(event) => setBox((current) => ({ ...(current ?? { left: 0, top: 0, width: 1, height: 1 }), [key]: Number(event.target.value) / 100 }))} /></label>)}
        </div></details>}
        <div className="scene-fields">
          <label className="field">原图时间<select required value={sourceTime} disabled={busy} onChange={(event) => setSourceTime(event.target.value)}><option value="">请选择</option>{Object.entries(times).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="field">原图地点<select required value={sourcePlace} disabled={busy} onChange={(event) => setSourcePlace(event.target.value)}><option value="">请选择</option>{Object.entries(places).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        </div>
        <label className="auto-scene"><input type="checkbox" checked={automatic} disabled={busy} onChange={(event) => setAutomatic(event.target.checked)} />自动选择不同的时间与地点</label>
        <div className="scene-fields">
          <label className="field">目标时间<select value={targetTime} disabled={automatic || busy} onChange={(event) => setChosenTime(event.target.value)}>{Object.entries(times).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="field">目标地点<select value={targetPlace} disabled={automatic || busy} onChange={(event) => setChosenPlace(event.target.value)}>{Object.entries(places).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        </div>
        <label className="field">补充画面要求（可选）<textarea rows={2} maxLength={400} value={details} disabled={busy} onChange={(event) => setDetails(event.target.value)} placeholder="例如：安静的车库，柔和顶灯，不要其他车辆" /></label>
        <p className="panel-description">首版由你确认原图时间和地点，车辆照片在本机抠图；背景生成仅发送文字提示词。</p>
        <div className="prepare-actions"><button className="copy-button" type="submit" disabled={busy || !file || !ready?.modelReady}>{busy ? "正在分离车辆……" : "分离主体并预览方案"}</button><span className="panel-description">{ready && !ready.modelReady ? "需先运行 npm run setup:matting" : ready && !ready.providerConfigured ? "可先抠图；生成背景前需配置魔搭凭据" : "先检查主体，再生成一张背景"}</span></div>
        {message && <p className="form-feedback" role="status">{message}</p>}
      </form>
    </section>
  );
}
