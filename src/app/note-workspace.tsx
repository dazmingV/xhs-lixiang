"use client";

import ImageWarnings, { type ImageWarning } from "./image-warnings";

import { useEffect, useLayoutEffect, useState } from "react";
import { imageOrigin, type ImageRecord } from "@/lib/image-record";
import type { NoteVersion, NoteRecord, NoteReviseScope } from "@/lib/note-record";
import { formatCopyableNote } from "@/lib/note-typography";
import { defaultVehicle } from "@/lib/vehicle-profile";
import type { ProviderStatus } from "./creation-form";

const SELECTED_NOTE_KEY = "xhs_lixiang_selected_note_v1";

const INPUT_KEY = "xhs_lixiang_note_input";
const draftKey = (id: string) => `xhs_lixiang_draft_${id}`;

const SOURCE_LABEL: Record<string, string> = {
  generate: "首次生成",
  revise: "自然语言改稿",
  manual: "手动录入",
  conversation: "对话导入",
};

const SCOPE_LABEL: Record<NoteReviseScope, string> = {
  all: "全篇微调",
  body: "仅改正文",
  title: "仅改标题",
  topics: "仅改话题",
  imageIdea: "仅改配图方案",
};

function parseTopicsInput(raw: string): string[] {
  return raw
    .split(/[\s,，、]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function isCompletedImage(record: ImageRecord): boolean {
  return (!record.creation || record.creation.status === "SUCCEED") && (!record.remix || record.remix.status === "SUCCEED");
}

export default function NoteWorkspace({
  onLock,
  onSendImageIdea,
  onInspectImage,
}: {
  onLock: (locked: boolean) => void;
  onSendImageIdea: (idea: string) => void;
  onInspectImage: (imageId: string) => void;
}) {
  const [notes, setNotes] = useState<NoteRecord[]>([]);
  const [images, setImages] = useState<ImageRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [imageWarnings, setImageWarnings] = useState<ImageWarning[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [provider, setProvider] = useState<ProviderStatus>({
    state: "loading",
    note: "正在检查服务端文本模型配置……",
  });

  // Input form state
  const [topic, setTopic] = useState("");
  const [feelings, setFeelings] = useState("");
  const [vehicle, setVehicle] = useState(defaultVehicle);
  const [style, setStyle] = useState("自然口语、有真实细节、不要广告腔");
  const [manual, setManual] = useState(true);
  const [entry, setEntry] = useState({ id: "", title: "", body: "", topics: "" });
  const [generating, setGenerating] = useState(false);
  const [formMessage, setFormMessage] = useState("");
  const [formError, setFormError] = useState(false);

  // Editor state synced with current adopted version
  const [titles, setTitles] = useState<string[]>(["", "", ""]);
  const [selectedTitleIndex, setSelectedTitleIndex] = useState(0);
  const [body, setBody] = useState("");
  const [topicsText, setTopicsText] = useState("");
  const [imageIdea, setImageIdea] = useState("");
  const [dirty, setDirty] = useState(false);

  // Image link & export state
  const [chosenImageId, setChosenImageId] = useState("");
  const [linking, setLinking] = useState(false);
  const [linkMessage, setLinkMessage] = useState("");
  const [linkError, setLinkError] = useState(false);

  // Revise & action state
  const [reviseScope, setReviseScope] = useState<NoteReviseScope>("body");
  const [reviseInstruction, setReviseInstruction] = useState("");
  const [acting, setActing] = useState(false);
  const [editorMessage, setEditorMessage] = useState("");
  const [editorError, setEditorError] = useState(false);
  const [copyMessage, setCopyMessage] = useState("");

  const [warnings, setWarnings] = useState<{id: string; reason: string}[]>([]);
  const [storageError, setStorageError] = useState(false);
  const [inputReady, setInputReady] = useState(false);
  const [draftBase, setDraftBase] = useState("");
  const [conflict, setConflict] = useState<NoteVersion | null>(null);
  const busy = acting || generating || linking;
  const locked = busy || (storageError && (dirty || !!entry.body || !!entry.title || !!topic || !!feelings || vehicle !== defaultVehicle || style !== "自然口语、有真实细节、不要广告腔"));
  useLayoutEffect(() => onLock(locked), [locked, onLock]);

  const selected = notes.find((item) => item.id === selectedId) ?? null;
  const adopted = selected?.versions.find((v) => v.id === selected.adoptedVersionId) ?? selected?.versions.at(-1) ?? null;
  const completedImages = images.filter(isCompletedImage);
  const linkedImage = selected?.imageWorkId ? completedImages.find((img) => img.id === selected.imageWorkId) ?? null : null;
  const activeChosenImageId = chosenImageId && completedImages.some((img) => img.id === chosenImageId)
    ? chosenImageId
    : (selected?.imageWorkId && completedImages.some((img) => img.id === selected.imageWorkId)
      ? selected.imageWorkId
      : completedImages[0]?.id ?? "");

  const revision = selected?.pairs?.length ?? 0;
  const stale = dirty && draftBase !== adopted?.id;

  function fillInput(input: NoteRecord["input"]) {
    setTopic(input.topic);
    setFeelings(input.feelings);
    setVehicle(input.vehicle);
    setStyle(input.style);
  }

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(INPUT_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        fillInput(parsed);
        if (parsed.entry) setEntry(parsed.entry);
        setManual(parsed.manual ?? !(parsed.topic || parsed.feelings));
      }
    } catch { setStorageError(true); }
    setInputReady(true);
  }, []);

  useLayoutEffect(() => {
    if (!inputReady) return;
    try {
      sessionStorage.setItem(INPUT_KEY, JSON.stringify({ topic, feelings, vehicle, style, entry, manual }));
      if (dirty && selectedId) {
        sessionStorage.setItem(draftKey(selectedId), JSON.stringify({
          draftBase, titles, selectedTitleIndex, body, topicsText, imageIdea,
        }));
      }
      setStorageError(false);
    } catch { setStorageError(true); }
  }, [inputReady, entry, manual, topic, feelings, vehicle, style, dirty, selectedId, draftBase, titles, selectedTitleIndex, body, topicsText, imageIdea]);

  function syncEditorFromNote(record: NoteRecord, clear = false) {
    const ver = record.versions.find(v => v.id === record.adoptedVersionId)!;
    let draft;
    try {
      const key = draftKey(record.id);
      if (clear) sessionStorage.removeItem(key);
      const saved = sessionStorage.getItem(key);
      if (saved) draft = JSON.parse(saved);
    } catch { setStorageError(true); }
    setTitles(draft?.titles ?? ver.titles);
    setSelectedTitleIndex(draft?.selectedTitleIndex ?? ver.selectedTitleIndex);
    setBody(draft?.body ?? ver.body);
    setTopicsText(draft?.topicsText ?? ver.topics.join(" "));
    setImageIdea(draft?.imageIdea ?? ver.imageIdea);
    setDraftBase(draft?.draftBase ?? ver.id);
    setDirty(!!draft);
    setConflict(null);
    setChosenImageId(record.imageWorkId ?? "");
  }

  function reuseInput(record: NoteRecord) {
    if ((topic || feelings || vehicle !== defaultVehicle || style !== "自然口语、有真实细节、不要广告腔")
      && !window.confirm("用这篇作品的原始素材替换上方输入？来源作品不会改变。")) return;
    setManual(false);
    fillInput(record.input);
    setFormError(false);
    setFormMessage("已带入原始素材，生成时将另存新作品。");
    document.getElementById("note-create-title")?.scrollIntoView();
  }

  function upsertNote(record: NoteRecord) {
    setLinkMessage("");
    setCopyMessage("");
    setNotes((current) => [record, ...current.filter((item) => item.id !== record.id)]);
    window.history.replaceState(null, "", "?note=" + record.id);
    setSelectedId(record.id);
    syncEditorFromNote(record, true);
    setError("");
    try { window.sessionStorage.setItem(SELECTED_NOTE_KEY, record.id); } catch { /* ignore */ }
  }

  function selectNote(record: NoteRecord) {
    if (locked) return;
    window.history.replaceState(null, "", "?note=" + record.id);
    setSelectedId(record.id);
    syncEditorFromNote(record);
    setEditorMessage("");
    setEditorError(false);
    setCopyMessage("");
    setLinkMessage("");
    setLinkError(false);
    try { window.sessionStorage.setItem(SELECTED_NOTE_KEY, record.id); } catch { /* ignore */ }
  }

  useEffect(() => {
    if (!locked) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [locked]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const [notesRes, imagesRes] = await Promise.all([
          fetch("/api/notes", { cache: "no-store", signal: controller.signal }),
          fetch("/api/images", { cache: "no-store", signal: controller.signal }),
        ]);
        const notesData = await notesRes.json();
        if (!notesRes.ok) throw new Error(notesData.error || "文案记录读取失败。");
        if (controller.signal.aborted) return;

        if (imagesRes.ok) {
          const imagesData = await imagesRes.json();
          setImages(imagesData.records ?? []);
          setImageWarnings(imagesData.warnings ?? []);
        } else {
          setImageWarnings([{ id: "图片库", reason: "读取失败，请检查作品目录。" }]);
        }

        const readable = notesData.configStatus === "readable" || notesData.providerConfigured === true;
        setProvider({
          state: readable ? "readable" : "missing",
          model: notesData.model,
          note: notesData.note || (readable
            ? "服务端已读取到魔搭凭据（不代表额度充足）；生成与改稿仅发送文字输入，不触发图片生成。"
            : "未检测到服务端魔搭凭据，请在启动服务时配置 MODELSCOPE_TOKEN_FILE 或 MODELSCOPE_API_KEY。"),
        });
        const list: NoteRecord[] = notesData.notes ?? [];
        setNotes(list);
        setWarnings(notesData.warnings ?? []);
        let storedId: string | null = null;
        try { storedId = window.sessionStorage.getItem(SELECTED_NOTE_KEY); } catch { /* ignore */ }
        const requested = new URLSearchParams(window.location.search).get("note");
        const initial = requested === null
          ? list.find(n => n.id === storedId) ?? list[0]
          : list.find(n => n.id === requested);
        if (requested !== null && !initial) setError("链接中的作品不存在或无法读取。");
        if (initial) {
          setSelectedId(initial.id);
          syncEditorFromNote(initial);
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "文案记录读取失败。");
        setProvider({ state: "error", note: "服务端文本配置检查失败，请刷新重试。" });
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  async function handleGenerate(event: React.FormEvent) {
    event.preventDefault();
    if (busy || (storageError && dirty)) return;
    if (manual) {
      const id = entry.id || crypto.randomUUID();
      setEntry({ ...entry, id });
      setGenerating(true);
      setFormError(false);
      setFormMessage("正在保存到本机……");
      try {
        const response = await fetch("/api/notes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "create", id, titles: [entry.title], body: entry.body, topics: parseTopicsInput(entry.topics) }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "保存未完成。");
        upsertNote(data.note);
        setEntry({ id: "", title: "", body: "", topics: "" });
        setEditorMessage("");
        setLinkMessage("");
        setFormMessage("已保存到本机，可在下方关联配图。");
      } catch (cause) {
        setFormError(true);
        setFormMessage(cause instanceof Error ? cause.message : "保存失败，输入已保留。");
      } finally { setGenerating(false); }
      return;
    }
    if (provider.state === "missing") {
      setFormError(true);
      setFormMessage("服务端尚未配置魔搭凭据，暂时无法生成新文案。");
      return;
    }
    if (!topic.trim() || !feelings.trim()) {
      setFormError(true);
      setFormMessage("请填写创作主题和真实感受。");
      return;
    }
    setGenerating(true);
    setFormError(false);
    setFormMessage("正在基于你的真实感受起草 3 个标题、正文、话题与配图方案……");
    try {
      const response = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate",
          input: { topic: topic.trim(), feelings: feelings.trim(), vehicle: vehicle.trim(), style: style.trim() },
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "文案生成未完成，输入内容已保留。");
      upsertNote(data.note);
      setFormError(false);
      setFormMessage("文案已生成并保存到本机，可直接编辑、关联图片或提出修改要求。本次未触发图片生成。");
      setEditorMessage("");
    } catch (cause) {
      setFormError(true);
      setFormMessage(cause instanceof Error ? cause.message : "文案生成失败，输入内容已保留。");
    } finally {
      setGenerating(false);
    }
  }

  async function handleSaveManual() {
    if (!selected || acting) return;
    setActing(true);
    setEditorError(false);
    setEditorMessage("正在保存新版本（上一版会保留在历史中）……");
    try {
      const response = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save", revision,
          id: selected.id,
          titles,
          selectedTitleIndex,
          body,
          topics: parseTopicsInput(topicsText),
          imageIdea,
          clarifications: adopted?.clarifications ?? [],
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "保存失败，旧版本未受损。");
      upsertNote(data.note);
      setEditorError(false);
      setEditorMessage("已保存为新版本，上一版仍可在下方历史版本中找回；已关联的图片保持不变。");
      return data.note as NoteRecord;
    } catch (cause) {
      setEditorError(true);
      setEditorMessage(cause instanceof Error ? cause.message : "保存失败，旧稿未受损。");
    } finally {
      setActing(false);
    }
  }

  async function handleRevise(event: React.FormEvent) {
    event.preventDefault();
    if (!selected || !adopted || acting) return;
    if (provider.state === "missing") {
      setEditorError(true);
      setEditorMessage("服务端未配置魔搭凭据，暂时无法调用模型改稿；你仍可直接手动编辑并保存。");
      return;
    }
    if (!reviseInstruction.trim()) {
      setEditorError(true);
      setEditorMessage("请输入具体修改要求，例如「再口语一点」「把第二段缩短」。");
      return;
    }
    let base = selected;
    if (dirty) {
      if (!window.confirm("先将手动修改保存为新版本，再基于它改稿？取消将保留草稿。")) return;
      const saved = await handleSaveManual();
      if (!saved) return;
      base = saved;
    }
    setActing(true);
    setEditorError(false);
    setEditorMessage(`正在按要求修改（范围：${SCOPE_LABEL[reviseScope]}），旧版本将完整保留……`);
    try {
      const response = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "revise",
          id: selected.id,
          revision: base.pairs?.length ?? 0,
          baseVersionId: base.adoptedVersionId,
          scope: reviseScope,
          instruction: reviseInstruction.trim(),
        }),
      });
      const data = await response.json();
      if (data.draft) setConflict(data.draft);
      if (!response.ok) throw new Error(data.error || "改稿未完成，旧版本未受影响。");
      upsertNote(data.note);
      setReviseInstruction("");
      setEditorError(false);
      setEditorMessage(`已生成改稿新版本（${SCOPE_LABEL[reviseScope]}），范围外内容与已关联图片保持原样。`);
    } catch (cause) {
      setEditorError(true);
      setEditorMessage(cause instanceof Error ? cause.message : "改稿失败，旧版本已保留。");
    } finally {
      setActing(false);
    }
  }

  async function handleAdoptVersion(versionId: string, pairId?: string) {
    if (dirty && !window.confirm("切换成功会丢弃当前未保存修改。继续切换？")) return;
    if (!selected || acting) return;
    setActing(true);
    setEditorError(false);
    setEditorMessage("正在切换采用版本……");
    try {
      const response = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: pairId ? "restore-pair" : "adopt", id: selected.id, versionId, pairId, revision }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "切换版本失败。");
      upsertNote(data.note);
      setEditorError(false);
      setEditorMessage("已切换当前采用版本，复制与导出将基于此版本。");
    } catch (cause) {
      setEditorError(true);
      setEditorMessage(cause instanceof Error ? cause.message : "切换版本失败。");
    } finally {
      setActing(false);
    }
  }

  async function handleLinkImage(targetImageId: string | null) {
    if (!selected || linking) return;
    setLinking(true);
    setLinkError(false);
    setLinkMessage(targetImageId ? "正在保存图片关联（不重新生图）……" : "正在取消图片关联……");
    try {
      const response = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "link-image", revision, id: selected.id, imageWorkId: targetImageId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "更新图片关联失败。");
      setNotes((current) => [data.note, ...current.filter((item) => item.id !== data.note.id)]);
      setChosenImageId(data.note.imageWorkId ?? "");
      setLinkError(false);
      setLinkMessage(targetImageId ? "已更新作品配图关联，原图与旧文案版本均未改动。" : "已取消当前作品的配图关联。");
    } catch (cause) {
      setLinkError(true);
      setLinkMessage(cause instanceof Error ? cause.message : "更新图片关联失败。");
    } finally {
      setLinking(false);
    }
  }

  async function handleCopyNote() {
    const activeTitle = titles[selectedTitleIndex] ?? titles[0] ?? "";
    const text = formatCopyableNote(activeTitle, body, parseTopicsInput(topicsText));
    if (!text) return;
    setCopyMessage("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setCopyMessage(dirty ? "已复制未保存草稿。" : "已复制采用成稿。");
    } catch {
      setCopyMessage("未能自动复制，请手动选中上方内容复制。");
    }
  }

  const exportUrl = selected && adopted && selected.imageWorkId
    ? `/api/notes/export?id=${encodeURIComponent(selected.id)}&versionId=${encodeURIComponent(adopted.id)}&imageId=${encodeURIComponent(selected.imageWorkId)}&revision=${revision}`
    : null;

  return (
    <>
      <section className="remix-setup" aria-labelledby="note-create-title">
        <div className="panel-header">
          <h2 id="note-create-title">文案创作</h2>
          <div className="status-actions" role="group" aria-label="文案创建方式">
            {["手动新建", "魔搭起草"].map((label, i) => (
              <button type="button" key={label} className="plain-button" disabled={busy}
                aria-pressed={manual === (i === 0)}
                onClick={() => { setManual(i === 0); setFormMessage(""); }}>{label}</button>
            ))}
          </div>
        </div>
        <form onSubmit={handleGenerate}>
          {manual ? <>
            <p className="panel-description">粘贴已有文案或直接写作。保存到本机，不调用模型。</p>
            <label className="field">作品标题
              <input required maxLength={200} value={entry.title} disabled={generating}
                onChange={e => setEntry({ ...entry, id: "", title: e.target.value })} />
            </label>
            <label className="field">作品正文
              <textarea required rows={6} maxLength={8000} value={entry.body} disabled={generating}
                onChange={e => setEntry({ ...entry, id: "", body: e.target.value })} />
            </label>
            <label className="field">话题（可选，空格分隔）
              <input maxLength={400} value={entry.topics} disabled={generating}
                onChange={e => setEntry({ ...entry, id: "", topics: e.target.value })} />
            </label>
            <div className="submit-row">
              <button className="copy-button" type="submit" disabled={busy || loading || (storageError && dirty)}>
                {generating ? "正在保存……" : "保存新作品"}
              </button>
              <button className="plain-button" type="button" disabled={busy}
                onClick={() => { setManual(false); setFormMessage(""); }}>取消</button>
            </div>
          </> : <>
            <p className={`config-note config-${provider.state}`} role="status">{provider.note}</p>
            <label className="field">
              创作主题（必填）
              <input
                required
                maxLength={300}
                disabled={generating}
                value={topic}
                placeholder="例如：周末带理想 L6 湖边露营，装东西和收拾装备的真实感受"
                onChange={(event) => setTopic(event.target.value)}
              />
            </label>
            <label className="field">
              真实感受与经历（必填）
              <textarea
                required
                maxLength={2000}
                rows={4}
                disabled={generating}
                value={feelings}
                placeholder="写下具体发生的事、喜欢或不满意的细节；缺少的事实会单列成待确认项，不会替你编造。"
                onChange={(event) => setFeelings(event.target.value)}
              />
            </label>
            <div className="scene-fields">
              <label className="field">
                车辆信息（默认沿用已核对档案）
                <input
                  maxLength={300}
                  disabled={generating}
                  value={vehicle}
                  onChange={(event) => setVehicle(event.target.value)}
                />
              </label>
              <label className="field">
                表达偏好（可选）
                <input
                  maxLength={300}
                  disabled={generating}
                  value={style}
                  placeholder="例如：口语自然、简短、不夸张"
                  onChange={(event) => setStyle(event.target.value)}
                />
              </label>
            </div>
            <div className="submit-row">
              <button className="copy-button" type="submit" disabled={busy || (storageError && dirty) || loading || provider.state === "missing"}>
                {generating ? "正在生成文案……" : "生成文案"}
              </button>
              <span className="submit-hint">
                使用文本模型 {provider.model ?? "Qwen/Qwen3.5-35B-A3B"}；只保存文字版本，不触发生图。
              </span>
            </div>
          </>}
          {formMessage && (
            <p className={`form-feedback${formError ? " feedback-error" : ""}`} role={formError ? "alert" : "status"} aria-live="polite">
              {formMessage}
            </p>
          )}
        </form>
      </section>

      {storageError && <p role="alert" className="workspace-message">浏览器暂存失败，请先保存或复制内容再离开。</p>}
      <ImageWarnings warnings={imageWarnings} />
      {warnings.length > 0 && <details className="history">
        <summary>有 {warnings.length} 篇记录无法读取，其他作品仍可使用</summary>
        {warnings.map(w => <p key={w.id}>{w.id} · {w.reason}</p>)}
      </details>}
      {loading ? (
        <p className="workspace-message" role="status">正在读取已保存文案……</p>
      ) : error ? (
        <p className="workspace-message" role="alert">{error} <a href="/?tab=notes">返回文案列表</a></p>
      ) : !selected || !adopted ? (
        <p className="workspace-message">{warnings.length ? "暂无可读取的作品，请检查上方异常记录。" : "还没有已保存的文案。可以手动新建或用魔搭起草。"}</p>
      ) : (
        <section className="note-workspace" aria-label="文案编辑、配图关联与导出">
          <div className="prompt-panel">
            <div className="panel-header">
              <h2>当前采用成稿{dirty ? "（有未保存修改）" : ""}</h2>
              <div className="status-actions">
                <button className="copy-button" type="button" onClick={handleCopyNote}>
                  {dirty ? "复制当前草稿" : "复制当前成稿"}
                </button>
                <button className="plain-button" type="button" disabled={busy || stale || !dirty} onClick={handleSaveManual}>
                  {acting ? "正在保存……" : "保存手动修改"}
                </button>
              </div>
            </div>
            <p className="panel-description">
              主题：{selected.input.topic} · 共 {selected.versions.length} 个版本 · 当前采用：{SOURCE_LABEL[adopted.source] ?? adopted.source}（{new Date(adopted.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}）
            </p>
            {stale && <p role="alert">草稿基于旧版，请先复制内容，再切换到最新成稿。
              <button type="button" className="plain-button" onClick={() => {
                if (confirm("已复制需要的内容？切换将丢弃旧草稿。")) syncEditorFromNote(selected, true);
              }}>查看最新成稿</button>
            </p>}
            {conflict && <label className="field">未写入的改稿，请复制保留后再刷新
              <textarea readOnly rows={8} value={[...conflict.titles, conflict.body, conflict.topics.join(" "), conflict.imageIdea].join("\n")} />
            </label>}
            <details className="history">
              <summary>查看原始素材</summary>
              <div className="version-card">
                <p>主题　{selected.input.topic}</p>
                <p style={{whiteSpace: "pre-wrap"}}>真实感受　{selected.input.feelings || "未填写"}</p>
                <p>车辆　{selected.input.vehicle || "未填写"}</p>
                <p>风格　{selected.input.style || "未填写"}</p>
                <button className="plain-button" disabled={busy} onClick={() => reuseInput(selected)}>基于此作品继续创作</button>
              </div>
            </details>
            {copyMessage && <p className="copy-feedback" role="status" aria-live="polite">{copyMessage}</p>}
            {editorMessage && (
              <p className={`form-feedback${editorError ? " feedback-error" : ""}`} role={editorError ? "alert" : "status"} aria-live="polite">
                {editorMessage}
              </p>
            )}

            {adopted.clarifications.length > 0 && (
              <div className="clarification-box" role="note">
                <strong>待确认事实项（不会混入复制或导出成稿）</strong>
                <ul>
                  {adopted.clarifications.map((item, idx) => <li key={idx}>{item}</li>)}
                </ul>
              </div>
            )}

            <div className="title-candidates">
              <span className="field-label">{titles.length} 个标题（可点选或编辑）</span>
              {titles.map((item, idx) => (
                <div className="title-row" key={idx}>
                  <input
                    type="radio"
                    name="adopted-title"
                    aria-label={`选用标题 ${idx + 1}`}
                    disabled={busy} checked={selectedTitleIndex === idx}
                    onChange={() => { setSelectedTitleIndex(idx); setDirty(true); }}
                  />
                  <input
                    type="text"
                    maxLength={200}
                    aria-label={`标题候选 ${idx + 1}`}
                    disabled={busy} value={item}
                    onChange={(event) => {
                      const next = [...titles];
                      next[idx] = event.target.value;
                      setTitles(next);
                      setDirty(true);
                    }}
                  />
                </div>
              ))}
            </div>

            <label className="field">
              正文
              <textarea
                rows={9}
                maxLength={8000}
                disabled={busy} value={body}
                onChange={(event) => { setBody(event.target.value); setDirty(true); }}
              />
            </label>

            <label className="field">
              话题建议（空格分隔）
              <input
                type="text"
                maxLength={400}
                disabled={busy} value={topicsText}
                onChange={(event) => { setTopicsText(event.target.value); setDirty(true); }}
              />
            </label>

            <label className="field">
              同主题配图方案
              <textarea
                rows={3}
                maxLength={2000}
                disabled={busy} value={imageIdea}
                onChange={(event) => { setImageIdea(event.target.value); setDirty(true); }}
              />
            </label>
            <div className="submit-row">
              <button
                className="plain-button"
                type="button"
                disabled={locked || !imageIdea.trim()}
                onClick={() => onSendImageIdea(imageIdea.trim())}
              >
                带入图片创作区（仅填描述，不自动生图）
              </button>
            </div>
          </div>

          <div className="prompt-panel">
            <div className="panel-header">
              <h2>关联配图与图文导出</h2>
            </div>
            <p className="panel-description">
              选用本地已完成图片与当前文案组成一篇完整图文；更换配图不重新生图，修改正文也不影响已选图片。
            </p>

            {linkedImage ? (
              <div className="linked-image-card">
                <img
                  className="reference-preview"
                  src={`/api/images?id=${linkedImage.id}&file=1&variant=result`}
                  alt="当前作品关联配图"
                  width={linkedImage.width}
                  height={linkedImage.height}
                />
                <div className="reference-meta">
                  <p><strong>已关联图片</strong> · {linkedImage.width} × {linkedImage.height}</p>
                  <p>{imageOrigin(linkedImage)} · {linkedImage.model}</p>
                  {linkedImage.review && <p>检查说明　{linkedImage.review}</p>}
                  <div className="reference-links">
                    <button className="plain-button" type="button" disabled={locked} onClick={() => onInspectImage(linkedImage.id)}>
                      查看图片与提示词
                    </button>
                    <button className="plain-button" type="button" disabled={busy} onClick={() => handleLinkImage(null)}>
                      取消关联
                    </button>
                  </div>
                </div>
              </div>
            ) : selected.imageWorkId ? (
              <p className="form-feedback feedback-error" role="alert">
                原关联图片记录（{selected.imageWorkId.slice(0, 8)}）当前不可用或已缺失，请重新选择图片。
              </p>
            ) : (
              <p className="config-note">尚未关联图片，请在下方选择已有已完成图片并保存关联。</p>
            )}

            <div className="field">
              <label htmlFor="note-image-select">选择已完成图片</label>
              <select
                id="note-image-select"
                disabled={busy || !completedImages.length}
                value={activeChosenImageId}
                onChange={(event) => {
                  setChosenImageId(event.target.value);
                  setLinkMessage("");
                }}
              >
                {!completedImages.length && <option value="">暂无可关联的已完成图片</option>}
                {completedImages.map((img) => (
                  <option key={img.id} value={img.id}>
                    {new Date(img.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })} · {img.width}×{img.height} · {(img.reused?.description ?? img.creation?.description ?? img.prompt).slice(0, 24)}
                  </option>
                ))}
              </select>
            </div>
            <div className="status-actions">
              <button
                className="plain-button"
                type="button"
                disabled={busy || !activeChosenImageId || activeChosenImageId === selected.imageWorkId}
                onClick={() => handleLinkImage(activeChosenImageId)}
              >
                {linking ? "正在保存关联……" : "保存图片关联（不生图）"}
              </button>
              {exportUrl && !dirty ? (
                <a className="copy-button export-link" href={exportUrl}>
                  导出图文 ZIP 包
                </a>
              ) : (
                <button className="copy-button" type="button" disabled>
                  导出图文 ZIP 包
                </button>
              )}
            </div>
            <p className="submit-hint">
              {dirty
                ? "检测到未保存的文案修改：请先点击「保存手动修改」，再导出与页面一致的图文 ZIP 包。"
                : exportUrl
                  ? "ZIP 包含 note.md（当前采用文案）、image.png（无水印原图）与 image-prompt.md（提示词与参考来源）。"
                  : "先保存图片关联后即可导出完整图文 ZIP 包。"}
            </p>
            {linkMessage && (
              <p className={`form-feedback${linkError ? " feedback-error" : ""}`} role={linkError ? "alert" : "status"} aria-live="polite">
                {linkMessage}
              </p>
            )}

            <div className="section-divider" />

            <div className="panel-header">
              <h2>自然语言改稿与版本</h2>
            </div>
            <p className="panel-description">
              指定修改范围和要求，改稿后自动保存为新版本，上一版完整保留；不触发图片生成。
            </p>
            <form onSubmit={handleRevise}>
              <label className="field">
                修改范围
                <select value={reviseScope} disabled={busy} onChange={(event) => setReviseScope(event.target.value as NoteReviseScope)}>
                  {(Object.keys(SCOPE_LABEL) as NoteReviseScope[]).map((key) => (
                    <option key={key} value={key}>{SCOPE_LABEL[key]}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                修改要求
                <textarea
                  rows={3}
                  maxLength={600}
                  disabled={busy}
                  value={reviseInstruction}
                  placeholder="例如：再口语一点，不要像广告，把第二段缩短到两句话。"
                  onChange={(event) => setReviseInstruction(event.target.value)}
                />
              </label>
              <button className="copy-button" type="submit" disabled={busy || stale || provider.state === "missing"}>
                {acting ? "正在改稿……" : "按要求改稿（保留上一版）"}
              </button>
            </form>

            <details className="history">
              <summary>图文搭配历史（{selected.pairs?.length ?? 1}）</summary>
              <p className="panel-description">恢复会同时采用当时的标题、文案和图片。旧记录仅保留已知搭配。</p>
              {!selected.pairs && <p>仅当前搭配可核对，较早版本配图未知。</p>}
              <ul>{selected.pairs?.slice().reverse().map((pair, index) => {
                const pos = selected.versions.findIndex(v => v.id === pair.versionId);
                return <li key={pair.id}>
                  <div className="version-card">
                    <div className="history-row">
                      <span>v{pos + 1} · {pair.imageId ? pair.imageId.slice(0, 8) : "无图"}</span>
                      <span>{new Date(pair.createdAt).toLocaleString("zh-CN")}</span>
                    </div>
                    {pair.imageId && <img loading="lazy" className="reference-preview" alt="历史搭配" src={`/api/images?id=${pair.imageId}&file=1&variant=result`} />}
                    <p>{selected.versions[pos].titles[pair.titleIndex]}</p>
                    {index === 0 ? "当前搭配" :
                      <button className="plain-button" type="button" disabled={busy} onClick={() => handleAdoptVersion(pair.versionId, pair.id)}>恢复这套图文</button>}
                  </div>
                </li>;
              })}</ul>
            </details>

            <details className="history" open>
              <summary>本篇历史版本（{selected.versions.length}）</summary>
              <ul>
                {[...selected.versions].reverse().map((ver, reverseIdx) => {
                  const versionNo = selected.versions.length - reverseIdx;
                  const isAdopted = ver.id === selected.adoptedVersionId;
                  return (
                    <li key={ver.id}>
                      <div className={`version-card${isAdopted ? " version-active" : ""}`}>
                        <div className="history-row">
                          <span>v{versionNo} · {SOURCE_LABEL[ver.source] ?? ver.source}</span>
                          <span className="history-tag">{isAdopted ? "当前采用" : new Date(ver.createdAt).toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai" })}</span>
                        </div>
                        {ver.instruction && <p className="version-note">改稿要求（{SCOPE_LABEL[ver.scope ?? "all"]}）：{ver.instruction}</p>}
                        <p className="version-preview">{ver.titles[ver.selectedTitleIndex] ?? ver.titles[0]}</p>
                        {!isAdopted && (
                          <button className="plain-button" type="button" disabled={busy} onClick={() => handleAdoptVersion(ver.id)}>
                            只采用文案 v{versionNo}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </details>

            <details className="history">
              <summary>已保存图文作品（{notes.length}）</summary>
              <ul>
                {notes.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="history-button"
                      aria-pressed={item.id === selectedId}
                      disabled={locked}
                      onClick={() => selectNote(item)}
                    >
                      <div className="history-row">
                        <span>{new Date(item.updatedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}</span>
                        <span className="history-tag">{item.imageWorkId ? "已配图" : "待配图"} · {item.versions.length} 版</span>
                      </div>
                      <span className="history-summary">{item.input.topic}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        </section>
      )}
    </>
  );
}
