"use client";

import { useEffect, useRef, useState } from "react";
import type { ImageRecord } from "@/lib/image-record";

export type ProviderStatus = {
  state: "loading" | "readable" | "missing" | "error";
  model?: string;
  note: string;
};

const DRAFT_KEY = "xhs_lixiang_creation_draft_v1";

export default function CreationForm({
  provider,
  incomingDescription,
  onRecord,
  onChange,
}: {
  provider: ProviderStatus;
  incomingDescription?: { text: string; seq: number };
  onChange: () => void;
  onRecord: (record: ImageRecord) => void;
}) {
  const [description, setDescription] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const requestId = useRef<string | null>(null);
  const submitting = useRef(false);
  const fileInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(DRAFT_KEY);
      if (saved) setDescription(saved);
    } catch { /* Ignore storage restrictions. */ }
  }, []);

  useEffect(() => {
    if (!incomingDescription?.text) return;
    onChange();
    setDescription(incomingDescription.text);
    requestId.current = null;
    setIsError(false);
    setMessage("已从文案配图方案带入画面描述；准备完成后还需确认生图。");
    try { window.sessionStorage.setItem(DRAFT_KEY, incomingDescription.text); } catch { /* ignore */ }
  }, [incomingDescription]);

  function updateDescription(value: string) {
    onChange();
    setDescription(value);
    requestId.current = null;
    setMessage("");
    setIsError(false);
    try {
      if (value) window.sessionStorage.setItem(DRAFT_KEY, value);
      else window.sessionStorage.removeItem(DRAFT_KEY);
    } catch { /* Ignore storage restrictions. */ }
  }

  function updateImage(file: File | null) {
    onChange();
    setImage(file);
    requestId.current = null;
    setMessage("");
    setIsError(false);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    if (provider.state === "missing") {
      setIsError(true);
      setMessage("服务端尚未配置魔搭凭据，暂时无法提交新图片生成。你可以在下方历史记录中沿用已有图片另存。");
      return;
    }
    const trimmed = description.trim();
    if (!trimmed) {
      setIsError(true);
      setMessage("请输入 1 至 2000 字的画面描述。");
      return;
    }
    onChange();
    submitting.current = true;
    setBusy(true);
    setMessage("正在解析需求并核对真实参考图……");
    setIsError(false);
    requestId.current ??= crypto.randomUUID();
    try {
      const body = new FormData();
      body.set("id", requestId.current);
      body.set("description", trimmed);
      if (image) body.set("image", image);
      const response = await fetch("/api/creation", { method: "POST", body });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "参考准备未完成，描述已保留。");
      onRecord(data.record);

      const status = data.record?.creation?.status;
      if (status === "FAILED") {
        setIsError(true);
        setMessage(data.record.creation.error || "未找到合格参考或需要补充说明，描述已保留。");
        return;
      }

      setMessage(status === "PREPARED"
        ? "请在下方核对参考图、提示词和尺寸，确认后才会生图。"
        : "已找到对应记录，请查看下方状态。");
      // Keep requestId until user edits input so accidental repeat submits stay idempotent.
    } catch (cause) {
      setIsError(true);
      setMessage(cause instanceof Error ? cause.message : "请求中断，请刷新并在下方核对状态；相同输入重试沿用同一任务编号。");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="remix-setup" aria-labelledby="create-title">
      <div className="panel-header">
        <h2 id="create-title">图片创作</h2>
        <span className={`config-badge config-${provider.state}`}>
          {provider.state === "loading" && "正在检查模型配置"}
          {provider.state === "readable" && "凭据可读取（未验额度）"}
          {provider.state === "missing" && "未配置模型凭据"}
          {provider.state === "error" && "配置检查失败"}
        </span>
      </div>
      <p className="panel-description">
        默认参考：2025 款理想 L6 Max 智能焕新版，白色珍珠漆、黑棕双色内饰。上传照片时以你的实拍车辆为准；未上传时自动匹配或在线核对真实实拍，找不到合格参考则停止。
      </p>
      <p className={`config-note config-${provider.state}`} role={provider.state === "missing" || provider.state === "error" ? "alert" : "status"}>
        {provider.note}
      </p>
      <form onSubmit={submit}>
        <label className="field">
          画面描述
          <textarea
            required
            maxLength={2000}
            rows={3}
            disabled={busy}
            value={description}
            placeholder="例如：保留车辆外观细节，停在傍晚安静的湖边草地，自然柔光，画面干净无路人。"
            onChange={(event) => updateDescription(event.target.value)}
          />
        </label>
        <label className="field">
          参考图（可选，PNG / JPEG / WebP，12 MB 以内）
          <div className="file-row">
            <input
              ref={fileInput}
              disabled={busy}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => updateImage(event.target.files?.[0] ?? null)}
            />
            {image && (
              <button
                className="plain-button"
                type="button"
                disabled={busy}
                onClick={() => {
                  updateImage(null);
                  if (fileInput.current) fileInput.current.value = "";
                }}
              >
                清除参考图
              </button>
            )}
          </div>
        </label>
        <div className="submit-row">
          <button className="copy-button" type="submit" disabled={busy || provider.state === "missing"}>
            {busy ? "正在处理……" : "准备参考图与提示词"}
          </button>
          <span className="submit-hint">准备时会将描述和上传图的缩略图发给魔搭分析，可能联网查找实拍参考。此步不提交生图。</span>
        </div>
        {message && (
          <p className={`form-feedback${isError ? " feedback-error" : ""}`} role={isError ? "alert" : "status"} aria-live="polite">
            {message}
          </p>
        )}
      </form>
    </section>
  );
}
