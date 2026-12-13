"use client";

import ImageWarnings, { type ImageWarning } from "./image-warnings";

import { useEffect, useRef, useState } from "react";
import { imageOrigin, preparationVersion, type ImageRecord } from "@/lib/image-record";
import CreationForm, { type ProviderStatus } from "./creation-form";

const SELECTED_KEY = "xhs_lixiang_selected_work_v1";

const ROLE_LABEL: Record<string, string> = {
  subject: "主体参考",
  "view-guide": "视角参考",
  "interior-guide": "棕内配色参考",
};

const SOURCE_LABEL: Record<string, string> = {
  upload: "用户上传",
  generated: "历史生成图",
  catalog: "本地已核对实拍",
  "web-search": "在线检索并核对详情页",
};

const STATUS_TAG: Record<string, string> = {
  PREPARING: "准备中",
  PREPARED: "待提交",
  SUBMITTING: "提交中",
  PENDING: "生成中",
  SUCCEED: "已完成",
  FAILED: "未完成",
  UNKNOWN: "结果未知",
};

function isCompleted(record: ImageRecord): boolean {
  return (!record.creation || record.creation.status === "SUCCEED") && (!record.remix || record.remix.status === "SUCCEED");
}

function promptMeta(record: ImageRecord): { heading: string; note: string } {
  if (record.remix) {
    return {
      heading: "背景生成提示词",
      note: "下方为背景生成请求的完整提示词。车辆在本机分离、合成，不会被模型重新绘制。",
    };
  }
  if (record.creation) {
    const status = record.creation.status;
    if (record.creation.submittedAt || ["SUBMITTING", "PENDING", "SUCCEED", "UNKNOWN"].includes(status)) {
      return {
        heading: "实际提交的生图提示词（已锁定）",
        note: "下方为本次提交给编辑模型的完整提示词，与该图片版本绑定；修改上方描述不会覆盖历史记录。",
      };
    }
    if (status === "PREPARED") {
      return {
        heading: "核对生图提示词",
        note: "可以直接修改下方提示词。核对参考图和参数后，点击「确认生成 1 张」提交。",
      };
    }
    return {
      heading: "已保留的准备文本（未提交模型）",
      note: "本次尚未提交编辑模型，下方保留已保存的描述或文本，便于核对与复制。",
    };
  }
  return {
    heading: "完整生图提示词",
    note: "下方为该图片记录对应的完整提示词，历史版本保持原样不被覆盖。",
  };
}

export default function ImageWorkspace({
  incomingDescription,
  focusImage,
}: {
  incomingDescription?: { text: string; seq: number };
  focusImage?: { id: string; seq: number };
}) {
  const [records, setRecords] = useState<ImageRecord[]>([]);
  const [generateMode, setGenerateMode] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [imageWarnings, setImageWarnings] = useState<ImageWarning[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [provider, setProvider] = useState<ProviderStatus>({
    state: "loading",
    note: "正在检查服务端模型配置……",
  });
  const [copyMessage, setCopyMessage] = useState("");
  const [copying, setCopying] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [variant, setVariant] = useState("result");
  const [acting, setActing] = useState(false);
  const [jobMessage, setJobMessage] = useState("");
  const [reuseSourceId, setReuseSourceId] = useState("");
  const [reuseDescription, setReuseDescription] = useState("");
  const [reusing, setReusing] = useState(false);
  const [reuseMessage, setReuseMessage] = useState("");
  const reuseRequestId = useRef<string | null>(null);
  const regenRequestId = useRef<string | null>(null);

  const selected = records.find((record) => record.id === selectedId);
  const status = selected?.creation?.status ?? selected?.remix?.status;
  const [promptDraft, setPromptDraft] = useState<string | null>(null);
  const [reviewClosed, setReviewClosed] = useState(false);
  const prepared = selected?.creation?.status === "PREPARED";
  const promptText = prepared ? promptDraft ?? selected.prompt : selected?.prompt ?? "";
  const hasResult = !status || status === "SUCCEED";
  const shownVariant = selected?.creation && !hasResult
    ? "reference"
    : !selected?.remix
      ? "result"
      : variant === "result" && status !== "SUCCEED"
        ? "foreground"
        : variant;
  const imageQuery = `id=${selectedId}&file=1&${shownVariant === "reference" ? "reference=0" : `variant=${shownVariant}`}`;
  const canShowImage = shownVariant !== "reference" || !!selected?.creation?.references.length;
  const reusableRecords = records.filter((record) => !record.reused && isCompleted(record));
  const activeReuseSource = reuseSourceId && reusableRecords.some((item) => item.id === reuseSourceId)
    ? reuseSourceId
    : (selected && !selected.reused && isCompleted(selected) ? selected.id : reusableRecords[0]?.id ?? "");

  function selectRecord(id: string) {
    setReviewClosed(false);
    setPromptDraft(null);
    window.history.replaceState(null, "", "?id=" + id);
    setSelectedId(id);
    setCopyMessage("");
    setImageFailed(false);
    setVariant("result");
    setJobMessage("");
    regenRequestId.current = null;
    try { window.sessionStorage.setItem(SELECTED_KEY, id); } catch { /* Ignore storage restrictions. */ }
  }

  function upsert(record: ImageRecord) {
    setRecords((current) => [record, ...current.filter((item) => item.id !== record.id)]);
    setReviewClosed(false);
    setPromptDraft(null);
    window.history.replaceState(null, "", "?id=" + record.id);
    setSelectedId(record.id);
    setLoading(false);
    setError("");
    setImageFailed(false);
    setCopyMessage("");
    setVariant("result");
    setJobMessage("");
    regenRequestId.current = null;
    try { window.sessionStorage.setItem(SELECTED_KEY, record.id); } catch { /* Ignore storage restrictions. */ }
  }

  useEffect(() => {
    if (!focusImage?.id) return;
    setSelectedId(focusImage.id);
    setCopyMessage("");
    setImageFailed(false);
    setVariant("result");
    setJobMessage("");
    try { window.sessionStorage.setItem(SELECTED_KEY, focusImage.id); } catch { /* ignore */ }
  }, [focusImage]);

  useEffect(() => {
    if (!generateMode) return;
    const controller = new AbortController();
    async function loadProvider() {
      try {
        const response = await fetch("/api/creation", { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "无法读取模型配置状态。");
        if (controller.signal.aborted) return;
        const readable = data.configStatus === "readable" || data.providerConfigured === true;
        setProvider({
          state: readable ? "readable" : "missing",
          model: data.model,
          note: data.note || (readable
            ? "服务端已读取到魔搭凭据（不代表额度充足或本次调用一定成功）。"
            : "未检测到服务端魔搭凭据，请在启动服务时配置 MODELSCOPE_TOKEN_FILE 或 MODELSCOPE_API_KEY。"),
        });
      } catch {
        if (controller.signal.aborted) return;
        setProvider({
          state: "error",
          note: "服务端配置状态检查失败，请刷新重试；历史记录仍可浏览。",
        });
      }
    }
    void loadProvider();
    return () => controller.abort();
  }, [generateMode]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/images", { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "图片记录读取失败。");
        setImageWarnings(data.warnings ?? []);
        const fetched: ImageRecord[] = data.records ?? [];
        setRecords((current) => [...current, ...fetched.filter((item) => !current.some((saved) => saved.id === item.id))]);
        setSelectedId((current) => {
          if (current) return current;
          const urlId = new URLSearchParams(window.location.search).get("id");
          let storedId: string | null = null;
          try { storedId = window.sessionStorage.getItem(SELECTED_KEY); } catch { /* Ignore */ }
          if (urlId !== null) return urlId;
          const preferred = fetched.find(item => item.id === storedId)?.id;
          return preferred ?? fetched[0]?.id ?? null;
        });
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
    if (!generateMode || !selectedId || !["PREPARING", "SUBMITTING", "PENDING"].includes(status ?? "")) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>, count = 0;
    async function query() {
      try {
        const response = await fetch(`/api/${selected?.creation ? "creation" : "remix"}?id=${selectedId}`, { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "查询暂未完成。");
        if (controller.signal.aborted) return;
        setRecords((current) => current.map((item) => item.id === data.record.id ? data.record : item));
        const nextStatus = data.record.creation?.status ?? data.record.remix?.status;
        if (["PREPARING", "SUBMITTING", "PENDING"].includes(nextStatus) && ++count < 60) timer = setTimeout(query, 5000);
        else if (count >= 60) setJobMessage("查询已暂停，可点击继续查询同一任务；不会重新提交生图。");
      } catch {
        if (!controller.signal.aborted) setJobMessage("查询暂未完成，可点击继续查询同一任务；不会重新提交生图。");
      }
    }
    timer = setTimeout(query, 1500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [generateMode, selectedId, status, selected?.creation]);

  async function pollCurrentTask() {
    if (!selected || acting) return;
    setActing(true);
    setJobMessage("");
    try {
      const response = await fetch(`/api/${selected.creation ? "creation" : "remix"}?id=${selected.id}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "查询暂未完成。");
      upsert(data.record);
    } catch (cause) {
      setJobMessage(cause instanceof Error ? cause.message : "查询未完成，请稍后继续查询。");
    } finally {
      setActing(false);
    }
  }

  async function submitPreparedTask() {
    if (!generateMode || !selected?.creation || selected.creation.status !== "PREPARED" || acting || reviewClosed) return;
    setActing(true);
    setJobMessage("正在提交当前已准备的任务（1 张）……");
    try {
      const response = await fetch("/api/creation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: selected.id, action: "generate", prompt: promptText, version: preparationVersion(selected) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "提交未完成，已保留原准备内容。");
      upsert(data.record);
    } catch (cause) {
      setJobMessage(cause instanceof Error ? cause.message : "提交中断，请稍后查询状态，不要新建重复提交。");
    } finally {
      setActing(false);
    }
  }

  async function regenerateCurrent() {
    if (!generateMode || !selected?.creation || !selected.creation.references.length || acting) return;
    if (provider.state === "missing") {
      setJobMessage("未配置服务端魔搭凭据，无法提交重新生成。");
      return;
    }
    setActing(true);
    setJobMessage("正在基于当前描述与参考快照创建新版本……");
    regenRequestId.current ??= crypto.randomUUID();
    const newId = regenRequestId.current;
    try {
      const response = await fetch("/api/creation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "regenerate", id: newId, sourceId: selected.id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "未能创建重新生成版本，旧记录未改动。");
      upsert(data.record);

      setJobMessage("新版本已准备，请核对提示词后再确认生成。");
    } catch (cause) {
      setJobMessage(cause instanceof Error ? cause.message : "重新生成中断，旧版本未受影响。");
    } finally {
      setActing(false);
    }
  }

  async function saveReusedWork(event: React.FormEvent) {
    event.preventDefault();
    if (reusing || !activeReuseSource) return;
    const trimmed = reuseDescription.trim();
    if (!trimmed) {
      setReuseMessage("请填写 1 至 2000 字的作品说明。");
      return;
    }
    setReusing(true);
    setReuseMessage("");
    reuseRequestId.current ??= crypto.randomUUID();
    try {
      const response = await fetch("/api/images", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: reuseRequestId.current, sourceId: activeReuseSource, description: trimmed }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "另存作品未完成，原图片未改动。");
      upsert(data.record);
      setReuseDescription("");
      reuseRequestId.current = null;
      setReuseMessage("已另存为新作品，沿用原图片与原提示词，未调用模型。");
    } catch (cause) {
      setReuseMessage(cause instanceof Error ? cause.message : "另存未完成，原记录未改动。");
    } finally {
      setReusing(false);
    }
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

  const form = <>
    <CreationForm provider={provider} incomingDescription={incomingDescription} onRecord={upsert}
      generateMode={generateMode} onModeChange={setGenerateMode} onChange={() => setReviewClosed(true)} />
    <ImageWarnings warnings={imageWarnings} />
  </>;
  if (loading) return <>{form}<p className="workspace-message" role="status">正在读取图片记录……</p></>;
  if (error) return <>{form}<p className="workspace-message" role="alert">{error}</p></>;
  if (selectedId !== null && !selected) return <>{form}<p className="workspace-message" role="alert">
    链接中的图片不存在或无法读取。 <a href="/?tab=images">返回图片列表</a>
  </p></>;
  if (!selected) return <>{form}<p className="workspace-message">{imageWarnings.length ? "暂无可读取的图片，请检查上方异常记录。" : "还没有已保存的图片。"}</p></>;

  const meta = promptMeta(selected);
  const canRegenerate = !!selected.creation
    && selected.creation.references.some(ref => ref.role === "subject")
    && !["PREPARED", "PREPARING", "SUBMITTING", "PENDING"].includes(selected.creation.status);

  return (
    <>
      {form}
      <section className="workspace" aria-label="图片结果、参考来源与生图提示词">
        <div className="image-panel">
          <div className="panel-header">
            <h2>{selected.reused ? "已保存作品" : selected.remix ? "原图与换景对比" : hasResult ? "生成图片" : "参考图片"}</h2>
            {!imageFailed && canShowImage && (
              <a className="text-link" href={`/api/images?${imageQuery}&download=1`}>
                {hasResult ? "下载原图 PNG" : "下载当前参考图"}
              </a>
            )}
          </div>
          {selected.remix && (
            <div className="image-tabs" role="group" aria-label="图片对比">
              {[["source", "原图"], ["foreground", "主体"], ["result", "换景结果"]].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className="plain-button"
                  aria-pressed={shownVariant === value}
                  disabled={value === "result" && status !== "SUCCEED"}
                  onClick={() => { setVariant(value); setImageFailed(false); }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="image-preview">
            {!canShowImage ? (
              <p>图片尚未准备好，输入描述与状态均已保留。</p>
            ) : imageFailed ? (
              <p role="alert">图片未能加载，完整提示词与记录仍可查看和复制。</p>
            ) : (
              <img
                key={`${selected.id}-${shownVariant}`}
                src={`/api/images?${imageQuery}`}
                alt={hasResult ? "当前生成记录的图片" : "当前任务选用的参考图"}
                width={selected.width}
                height={selected.height}
                onError={() => setImageFailed(true)}
              />
            )}
          </div>
          {generateMode && hasResult && selected.creation && !canRegenerate && (
            <p className="panel-description">缺少原始主体参考，不能直接复用。请在上方选择参考图后重新准备。</p>
          )}
          {generateMode && canRegenerate && (
            <div className="action-bar">
              <button
                className="plain-button"
                type="button"
                disabled={acting || provider.state === "missing"}
                onClick={regenerateCurrent}
              >
                {acting ? "正在处理……" : "用魔搭准备新版本"}
              </button>
              <p className="panel-description">沿用原参考快照和提示词，按魔搭模型重算尺寸。确认后才提交生图。</p>
            </div>
          )}
        </div>

        <div className="prompt-panel">
          <div className="panel-header">
            <h2>{meta.heading}</h2>
            <button className="copy-button" type="button" disabled={copying} onClick={() => copyPrompt(promptText)}>
              {copying ? "复制中……" : "复制提示词"}
            </button>
          </div>
          <p className="panel-description">来源　{imageOrigin(selected)} · {selected.model}</p>
          {selected.sourceWorkId && <p className="panel-description">原作品　{selected.sourceWorkId}</p>}
          {hasResult && <p className="config-note">检查说明　{selected.review || "尚未记录"}</p>}
          {selected.reused && (
            <div className="job-status">
              <p>沿用历史图片（来源 {selected.reused.sourceId.slice(0, 8)}），已另存为独立作品。本次未调用模型。</p>
              <p>作品说明：{selected.reused.description}</p>
            </div>
          )}
          {status && (
            <div className="job-status" role="status">
              <p>
                状态：{STATUS_TAG[status] ?? status} --{" "}
                {({
                  PREPARING: "正在准备参考图与提示词",
                  PREPARED: "参考图与提示词已就绪，尚未提交图片生成",
                  SUBMITTING: "正在提交编辑任务，请勿重复生成",
                  PENDING: "图片编辑处理中，刷新页面不会重复提交",
                  SUCCEED: selected.reused ? "来源图片的生成信息已完整保留" : "结果已保存，请亲自核对画面与车辆细节",
                  FAILED: selected.creation && !selected.creation.submittedAt
                    ? "准备阶段未完成，未提交模型；描述已保留"
                    : "任务未完成，描述、参考与提示词均已保留",
                  UNKNOWN: "提交结果未确认，请到魔搭核对；系统未自动重发",
                })[status]}
              </p>
              {selected.creation?.regeneratedFrom && (
                <p>版本来源：重新生成自版本 {selected.creation.regeneratedFrom.slice(0, 8)}（复用其参考快照）</p>
              )}
              <div className="status-actions">
                {generateMode && ["PREPARING", "SUBMITTING", "PENDING"].includes(status) && (
                  <button className="plain-button" type="button" disabled={acting} onClick={pollCurrentTask}>
                    {acting ? "正在查询……" : "继续查询同一任务"}
                  </button>
                )}
              </div>
              {(jobMessage || selected.creation?.error || selected.remix?.error) && (
                <p className="status-detail">{jobMessage || selected.creation?.error || selected.remix?.error}</p>
              )}
            </div>
          )}
          {selected.creation && <p className="panel-description">画面描述：{selected.creation.description}</p>}
          <p className="panel-description">{!generateMode && (prepared || ["PREPARING", "SUBMITTING", "PENDING"].includes(status ?? ""))
            ? "当前只查看历史记录。切换到「生成图片」可继续核对或查询原任务。"
            : meta.note}</p>
          <textarea
            className="prompt-text"
            aria-label={meta.heading}
            value={promptText}
            maxLength={6000}
            onChange={event => { setPromptDraft(event.target.value); setCopyMessage(""); }}
            readOnly={!generateMode || !prepared || acting || reviewClosed}
            rows={7}
            spellCheck={false}
          />
          <p className="copy-feedback" role="status" aria-live="polite">{copyMessage}</p>
          {selected.remix && (
            <details className="portable-prompt">
              <summary>跨平台复刻指令（另行整理）</summary>
              <p className="panel-description">在其他图像编辑 AI 中上传同一张原图，再使用这份指令；它不是背景接口的实际提交提示词。</p>
              <textarea className="prompt-text" aria-label="跨平台复刻指令" readOnly rows={6} value={selected.remix.editPrompt} />
              <button className="plain-button" type="button" disabled={copying} onClick={() => copyPrompt(selected.remix!.editPrompt)}>
                复制复刻指令
              </button>
            </details>
          )}
          {selected.creation && selected.creation.references.length > 0 && (
            <details className="portable-prompt" open>
              <summary>所用参考图与来源（{selected.creation.references.length}）</summary>
              <div className="reference-list">
                {selected.creation.references.map((reference, index) => (
                  <div className="reference-card" key={reference.file}>
                    <img
                      className="reference-preview"
                      src={`/api/images?id=${selected.id}&file=1&reference=${index}`}
                      alt={reference.label}
                      width={reference.width}
                      height={reference.height}
                    />
                    <div className="reference-meta">
                      <p>
                        <strong>{reference.label}</strong> · {ROLE_LABEL[reference.role] ?? reference.role} · {SOURCE_LABEL[reference.source] ?? reference.source}
                      </p>
                      <p>{reference.notes}</p>
                      <div className="reference-links">
                        {reference.sourcePage && (
                          <a className="text-link" href={reference.sourcePage} target="_blank" rel="noreferrer">
                            查看来源页面
                          </a>
                        )}
                        {reference.originalUrl && (
                          <a className="text-link" href={reference.originalUrl} target="_blank" rel="noreferrer">
                            原图链接
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </details>
          )}
          <dl className="image-details">
            <div><dt>生成模型</dt><dd>{selected.model}</dd></div>
            {hasResult && <div><dt>输出尺寸</dt><dd>{selected.width} × {selected.height}</dd></div>}
            <div><dt>生成参数</dt><dd>尺寸：{selected.parameters.size}；质量：{selected.parameters.quality}</dd></div>
            <div><dt>参考图片</dt><dd>{selected.referenceImages.length ? selected.referenceImages.join("、") : "无，本次为文生图"}</dd></div>
          </dl>
          {generateMode && prepared && (reviewClosed ? (
            <p className="panel-description">当前确认已取消。修改描述或参考后请重新准备，也可以从历史记录选择原任务重新核对。</p>
          ) : (
            <div className="action-bar">
              <p className="panel-description">将以上提示词和 {selected.creation!.references.length} 张参考图发送给魔搭，生成 1 张图片，可能消耗额度。</p>
              <div className="status-actions">
                <button className="copy-button" type="button"
                  disabled={acting || !promptText.trim() || provider.state !== "readable" || imageFailed}
                  onClick={submitPreparedTask}>{acting ? "正在提交……" : "确认生成 1 张"}</button>
                <button className="plain-button" type="button" disabled={acting} onClick={() => {
                  setReviewClosed(true);
                  setPromptDraft(null);
                }}>取消本次确认</button>
              </div>
            </div>
          ))}
          <p className="panel-description">换用其他 AI 时需自行适配其参数；有参考图的记录还需上传对应图片，生成效果可能不同。</p>

          <details className="history">
            <summary>历史记录与另存作品（{records.length}）</summary>
            <ul>
              {records.map((record) => {
                const recordStatus = record.creation?.status ?? record.remix?.status;
                const tag = record.reused ? "沿用作品" : recordStatus ? STATUS_TAG[recordStatus] ?? recordStatus : "历史图片";
                return (
                  <li key={record.id}>
                    <button
                      type="button"
                      className="history-button"
                      disabled={copying}
                      aria-pressed={record.id === selectedId}
                      onClick={() => selectRecord(record.id)}
                    >
                      <div className="history-row">
                        <span>{new Date(record.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}</span>
                        <span className="history-tag">{tag}</span>
                      </div>
                      <span className="history-summary">
                        {record.reused ? `沿用图片 · ${record.reused.description}` : record.creation?.description ?? record.prompt}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            <div className="history-reuse">
              <h3>沿用历史图片另存为新作品</h3>
              <p className="panel-description">选择已有已完成图片并添加说明，另存为独立版本；保留原图与原提示词，不调用模型。</p>
              <form onSubmit={saveReusedWork}>
                <label className="field">
                  选择已有图片
                  <select
                    required
                    disabled={reusing || !reusableRecords.length}
                    value={activeReuseSource}
                    onChange={(event) => {
                      setReuseSourceId(event.target.value);
                      reuseRequestId.current = null;
                      setReuseMessage("");
                    }}
                  >
                    {!reusableRecords.length && <option value="">暂无可沿用的已完成图片</option>}
                    {reusableRecords.map((record) => (
                      <option key={record.id} value={record.id}>
                        {new Date(record.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })} · {record.creation?.description.slice(0, 28) ?? record.prompt.slice(0, 28)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  作品说明
                  <textarea
                    required
                    maxLength={2000}
                    rows={2}
                    disabled={reusing || !reusableRecords.length}
                    value={reuseDescription}
                    placeholder="例如：保留这张图片作为周末露营配图，记录说明。"
                    onChange={(event) => {
                      setReuseDescription(event.target.value);
                      reuseRequestId.current = null;
                      setReuseMessage("");
                    }}
                  />
                </label>
                <button className="plain-button" type="submit" disabled={reusing || !reusableRecords.length}>
                  {reusing ? "正在另存……" : "另存为新作品（不调用模型）"}
                </button>
                {reuseMessage && <p className="form-feedback" role="status" aria-live="polite">{reuseMessage}</p>}
              </form>
            </div>
          </details>
        </div>
      </section>
    </>
  );
}
