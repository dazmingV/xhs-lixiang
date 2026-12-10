"use client";

import { useEffect, useState } from "react";
import type { ImageRecord } from "@/lib/image-record";

export default function ImageWorkspace() {
  const [records, setRecords] = useState<ImageRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copyMessage, setCopyMessage] = useState("");
  const [copying, setCopying] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const selected = records.find((record) => record.id === selectedId);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/images", { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "图片记录读取失败。");
        setRecords(data.records);
        setSelectedId(data.records[0]?.id ?? null);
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

  async function copyPrompt() {
    if (!selected) return;
    setCopying(true);
    setCopyMessage("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(selected.prompt);
      setCopyMessage("完整提示词已复制，可以粘贴到其他 AI。");
    } catch {
      setCopyMessage("未能复制，请选中下方完整提示词手动复制。");
    } finally {
      setCopying(false);
    }
  }

  if (loading) return <p className="workspace-message" role="status">正在读取图片记录……</p>;
  if (error) return <p className="workspace-message" role="alert">{error}</p>;
  if (!selected) return <p className="workspace-message">还没有图片记录。生成结果保存后，会在这里显示对应的完整提示词。</p>;

  return (
    <section className="workspace" aria-label="图片与生图提示词">
      <div className="image-panel">
        <div className="panel-header">
          <h2>生成图片</h2>
          {!imageFailed && <a className="text-link" href={`/api/images?id=${selected.id}&file=1&download=1`}>下载原图</a>}
        </div>
        <div className="image-preview">
          {imageFailed ? (
            <p role="alert">图片未能加载，完整提示词仍可查看和复制。</p>
          ) : (
            <img
              key={selected.id}
              src={`/api/images?id=${selected.id}&file=1`}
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
          <h2>完整生图提示词</h2>
          <button className="copy-button" type="button" disabled={copying} onClick={copyPrompt}>
            {copying ? "复制中……" : "复制提示词"}
          </button>
        </div>
        <p className="panel-description">这是本张图片实际提交的提示词，复制后可交给其他 AI 继续生图。</p>
        <textarea
          className="prompt-text"
          aria-label="实际提交的生图提示词"
          value={selected.prompt}
          readOnly
          rows={7}
          spellCheck={false}
        />
        <p className="copy-feedback" role="status" aria-live="polite">{copyMessage}</p>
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
    </section>
  );
}
