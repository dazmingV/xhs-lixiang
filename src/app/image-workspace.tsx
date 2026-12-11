"use client";

import { useEffect, useState } from "react";
import type { ImageRecord } from "@/lib/image-record";
import RemixForm from "./remix-form";

export default function ImageWorkspace() {
  const [records, setRecords] = useState<ImageRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copyMessage, setCopyMessage] = useState("");
  const [copying, setCopying] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [variant, setVariant] = useState("result");
  const [generating, setGenerating] = useState(false);
  const [jobMessage, setJobMessage] = useState("");
  const selected = records.find((record) => record.id === selectedId);
  const status = selected?.remix?.status;
  const shownVariant = !selected?.remix ? "result" : variant === "result" && status !== "SUCCEED" ? "foreground" : variant;

  function upsert(record: ImageRecord) {
    setRecords((current) => [record, ...current.filter((item) => item.id !== record.id)]);
    setSelectedId(record.id); setLoading(false); setError(""); setImageFailed(false); setCopyMessage(""); setVariant("result");
  }

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/images", { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "图片记录读取失败。");
        setRecords((current) => [...current, ...data.records.filter((item: ImageRecord) => !current.some((saved) => saved.id === item.id))]);
        setSelectedId((current) => current ?? data.records[0]?.id ?? null);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "图片记录读取失败。");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selectedId || !["SUBMITTING", "PENDING"].includes(status ?? "")) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>, count = 0;
    async function query() {
      try {
        const response = await fetch(`/api/remix?id=${selectedId}`, { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "查询暂未完成。");
        if (controller.signal.aborted) return;
        setRecords((current) => current.map((item) => item.id === data.record.id ? data.record : item));
        if (["SUBMITTING", "PENDING"].includes(data.record.remix.status) && ++count < 60) timer = setTimeout(query, 5000);
        else if (count >= 60) setJobMessage("查询已暂停，可点击继续查询；不会重新提交生图。");
      } catch { if (!controller.signal.aborted) setJobMessage("查询暂未完成，可点击继续查询；不会重新提交生图。"); }
    }
    timer = setTimeout(query, 1500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [selectedId, status]);

  async function jobAction(generate: boolean) {
    if (!selected || generating) return;
    setGenerating(true); setJobMessage("");
    try {
      const response = await fetch(generate ? "/api/remix" : `/api/remix?id=${selected.id}`, generate ? {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: selected.id, action: "generate" }),
      } : { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "换景请求未完成。");
      upsert(data.record);
    } catch (cause) { setJobMessage(cause instanceof Error ? cause.message : "请求结果未确认，请刷新记录核对，不要重复提交。"); }
    finally { setGenerating(false); }
  }

  async function copyPrompt(text: string) {
    setCopying(true);
    setCopyMessage("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setCopyMessage("完整提示词已复制，可以粘贴到其他 AI。");
    } catch {
      setCopyMessage("未能复制，请选中下方完整提示词手动复制。");
    } finally {
      setCopying(false);
    }
  }

  const form = <RemixForm onRecord={upsert} />;
  if (loading) return <>{form}<p className="workspace-message" role="status">正在读取图片记录……</p></>;
  if (error) return <>{form}<p className="workspace-message" role="alert">{error}</p></>;
  if (!selected) return <>{form}<p className="workspace-message">还没有图片记录。上传原图后，可以先分离车辆并查看换景方案。</p></>;

  return (
    <>{form}<section className="workspace" aria-label="图片与生图提示词">
      <div className="image-panel">
        <div className="panel-header">
          <h2>{selected.remix ? "原图与换景对比" : "生成图片"}</h2>
          {!imageFailed && <a className="text-link" href={`/api/images?id=${selected.id}&file=1&variant=${shownVariant}&download=1`}>下载当前图</a>}
        </div>
        {selected.remix && <div className="image-tabs" role="group" aria-label="图片对比">
          {[["source", "原图"], ["foreground", "主体"], ["result", "换景结果"]].map(([value, label]) => <button key={value} type="button" className="plain-button" aria-pressed={shownVariant === value} disabled={value === "result" && status !== "SUCCEED"} onClick={() => { setVariant(value); setImageFailed(false); }}>{label}</button>)}
        </div>}
        <div className="image-preview">
          {imageFailed ? (
            <p role="alert">图片未能加载，完整提示词仍可查看和复制。</p>
          ) : (
            <img
              key={`${selected.id}-${shownVariant}`}
              src={`/api/images?id=${selected.id}&file=1&variant=${shownVariant}`}
              alt="当前生成记录的图片"
              width={selected.width}
              height={selected.height}
              onError={() => setImageFailed(true)}
            />
          )}
        </div>
      </div>

      <div className="prompt-panel">
        <div className="panel-header">
          <h2>{selected.remix ? "背景生成提示词" : "完整生图提示词"}</h2>
          <button className="copy-button" type="button" disabled={copying} onClick={() => copyPrompt(selected.prompt)}>
            {copying ? "复制中……" : "复制提示词"}
          </button>
        </div>
        {selected.remix && <div className="job-status" role="status">
          <p>{({ PREPARED: "主体已分离，背景尚未提交", SUBMITTING: "正在提交，请勿重复生成", PENDING: "背景生成或合成处理中", SUCCEED: "换景结果已保存，请对比检查车辆与光影", FAILED: "背景生成未成功，原图与提示词已保留", UNKNOWN: "提交结果未确认，未自动重试" })[selected.remix.status]}</p>
          {selected.remix.status === "PREPARED" && <><p>下一步只生成 1 张背景，会消耗魔搭额度。</p><button className="copy-button" type="button" disabled={generating} onClick={() => jobAction(true)}>{generating ? "正在提交……" : "生成换景图"}</button></>}
          {["SUBMITTING", "PENDING"].includes(selected.remix.status) && <button className="plain-button" type="button" disabled={generating} onClick={() => jobAction(false)}>继续查询同一任务</button>}
          {(selected.remix.error || jobMessage) && <p>{jobMessage || selected.remix.error}</p>}
        </div>}
        {!selected.remix && jobMessage && <p role="status">{jobMessage}</p>}
        <p className="panel-description">{selected.remix ? "下方为背景生成请求的完整提示词。车辆在本机分离、合成，不会被模型重新绘制。" : "这是本张图片实际提交的提示词，复制后可交给其他 AI 继续生图。"}</p>
        <textarea
          className="prompt-text"
          aria-label="实际提交的生图提示词"
          value={selected.prompt}
          readOnly
          rows={7}
          spellCheck={false}
        />
        <p className="copy-feedback" role="status" aria-live="polite">{copyMessage}</p>
        {selected.remix && <details className="portable-prompt"><summary>跨平台复刻指令（另行整理）</summary>
          <p className="panel-description">在其他图像编辑 AI 中上传同一张原图，再使用这份指令；它不是背景接口的实际提交提示词。</p>
          <textarea className="prompt-text" aria-label="跨平台复刻指令" readOnly rows={6} value={selected.remix.editPrompt} />
          <button className="plain-button" type="button" disabled={copying} onClick={() => copyPrompt(selected.remix!.editPrompt)}>复制复刻指令</button>
        </details>}
        <dl className="image-details">
          <div><dt>生成模型</dt><dd>{selected.model}</dd></div>
          <div><dt>输出尺寸</dt><dd>{selected.width} × {selected.height}</dd></div>
          <div><dt>生成参数</dt><dd>尺寸：{selected.parameters.size}；质量：{selected.parameters.quality}</dd></div>
          <div><dt>参考图片</dt><dd>{selected.referenceImages.length ? selected.referenceImages.join("、") : "无，本次为文生图"}</dd></div>
        </dl>
        <p className="panel-description">换用其他 AI 时需自行适配其参数；有参考图的记录还需上传对应图片，生成效果可能不同。</p>
        <details className="history">
          <summary>生成记录（{records.length}）</summary>
          <ul>
            {records.map((record) => (
              <li key={record.id}>
                <button
                  type="button"
                  className="history-button"
                  disabled={copying}
                  aria-pressed={record.id === selectedId}
                  onClick={() => {
                    setSelectedId(record.id);
                    setCopyMessage("");
                    setImageFailed(false);
                    setVariant("result"); setJobMessage("");
                  }}
                >
                  {new Date(record.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}
                  <span>{record.prompt}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      </div>
    </section></>
  );
}
