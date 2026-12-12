export type CreationReference = {
  file: string; label: string; width: number; height: number; sha256: string;
  source: "upload" | "catalog" | "web-search" | "generated"; sourcePage?: string; originalUrl?: string;
  role: "subject" | "interior-guide" | "view-guide"; view: string; notes: string;
};
export type ImageCreation = {
  status: "PREPARING" | "PREPARED" | "SUBMITTING" | "PENDING" | "SUCCEED" | "FAILED" | "UNKNOWN";
  description: string; uploaded: boolean; references: CreationReference[]; inputHash: string;
  view?: string; taskId?: string; error?: string; submittedAt?: string; regeneratedFrom?: string;
};

export type ImageRecord = {
  source?: "conversation" | "modelscope";
  review?: string;
  sourceWorkId?: string;
  id: string;
  createdAt: string;
  model: string;
  prompt: string;
  width: number;
  height: number;
  parameters: {
    size: string;
    quality: string;
  };
  referenceImages: string[];
  reused?: { sourceId: string; description: string };
  creation?: ImageCreation;
  remix?: {
    status: "PREPARED" | "SUBMITTING" | "PENDING" | "SUCCEED" | "FAILED" | "UNKNOWN";
    scene: { sourceTime: string; sourcePlace: string; targetTime: string; targetPlace: string; details: string };
    bounds: { left: number; top: number; width: number; height: number };
    editPrompt: string;
    taskId?: string;
    error?: string;
    inputHash: string;
  };
};

export function imageOrigin(record: ImageRecord) {
  if (record.source === "conversation" || record.model.startsWith("OpenAI image_gen")) return "对话生图";
  if (record.source === "modelscope" || record.creation?.taskId || record.remix?.taskId) return "网页魔搭";
  return "来源未记录";
}

export function publicImageDetails(record: ImageRecord) {
  return {
    ...(record.source === "conversation" || record.source === "modelscope" ? { source: record.source } : {}),
    ...(typeof record.review === "string" ? { review: record.review.slice(0, 2000) } : {}),
    ...(typeof record.sourceWorkId === "string" && /^[a-f0-9-]{36}$/i.test(record.sourceWorkId)
      ? { sourceWorkId: record.sourceWorkId } : {}),
  };
}

export function publicCreation(value: unknown): ImageCreation | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") throw new Error("Invalid creation metadata");
  const data = value as ImageCreation;
  if (!["PREPARING", "PREPARED", "SUBMITTING", "PENDING", "SUCCEED", "FAILED", "UNKNOWN"].includes(data.status)
    || typeof data.description !== "string" || data.description.length > 2000 || typeof data.uploaded !== "boolean"
    || typeof data.inputHash !== "string" || !/^[a-f0-9]{64}$/.test(data.inputHash)
    || !Array.isArray(data.references) || data.references.length > 3
    || (data.taskId !== undefined && !/^[A-Za-z0-9_-]{1,100}$/.test(data.taskId))
    || (data.regeneratedFrom !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.regeneratedFrom))) throw new Error("Invalid creation metadata");
  const references = data.references.map((item, index) => {
    if (!item || item.file !== `reference-${index}.png` || typeof item.label !== "string" || typeof item.notes !== "string"
      || typeof item.view !== "string" || !["upload", "catalog", "web-search", "generated"].includes(item.source)
      || !["subject", "interior-guide", "view-guide"].includes(item.role) || !/^[a-f0-9]{64}$/.test(item.sha256)
      || ![item.width, item.height].every((n) => Number.isInteger(n) && n > 0 && n <= 1600)) throw new Error("Invalid reference metadata");
    for (const url of [item.sourcePage, item.originalUrl]) if (url !== undefined && (typeof url !== "string" || !url.startsWith("https://"))) throw new Error("Invalid reference URL");
    return { file: item.file, label: item.label, width: item.width, height: item.height, sha256: item.sha256, source: item.source,
      role: item.role, view: item.view, notes: item.notes, ...(item.sourcePage ? { sourcePage: item.sourcePage } : {}), ...(item.originalUrl ? { originalUrl: item.originalUrl } : {}) };
  });
  return { status: data.status, description: data.description, uploaded: data.uploaded, inputHash: data.inputHash, references,
    ...(typeof data.view === "string" ? { view: data.view } : {}), ...(data.taskId ? { taskId: data.taskId } : {}),
    ...(typeof data.error === "string" ? { error: data.error } : {}), ...(typeof data.submittedAt === "string" ? { submittedAt: data.submittedAt } : {}),
    ...(data.regeneratedFrom ? { regeneratedFrom: data.regeneratedFrom } : {}) };
}

export function publicRemix(value: unknown): ImageRecord["remix"] {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") throw new Error("Invalid remix metadata");
  const data = value as NonNullable<ImageRecord["remix"]>;
  if (!["PREPARED", "SUBMITTING", "PENDING", "SUCCEED", "FAILED", "UNKNOWN"].includes(data.status)
    || typeof data.editPrompt !== "string" || typeof data.inputHash !== "string" || !/^[a-f0-9]{64}$/.test(data.inputHash)
    || !data.scene || !data.bounds
    || ![data.scene.sourceTime, data.scene.sourcePlace, data.scene.targetTime, data.scene.targetPlace, data.scene.details].every((item) => typeof item === "string")
    || ![data.bounds.left, data.bounds.top, data.bounds.width, data.bounds.height].every(Number.isFinite)
    || (data.taskId !== undefined && (typeof data.taskId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(data.taskId)))
    || (data.error !== undefined && typeof data.error !== "string")) throw new Error("Invalid remix metadata");
  return {
    status: data.status, editPrompt: data.editPrompt, inputHash: data.inputHash,
    scene: { sourceTime: data.scene.sourceTime, sourcePlace: data.scene.sourcePlace, targetTime: data.scene.targetTime, targetPlace: data.scene.targetPlace, details: data.scene.details },
    bounds: { left: data.bounds.left, top: data.bounds.top, width: data.bounds.width, height: data.bounds.height },
    ...(data.taskId ? { taskId: data.taskId } : {}), ...(data.error ? { error: data.error } : {}),
  };
}

// Bind the review to the exact task, original prompt, model, size and ordered reference bytes.
export function preparationVersion(record: ImageRecord) {
  return JSON.stringify([
    record.id, record.creation?.inputHash, record.model, record.parameters.size,
    record.prompt, record.creation?.references.map(ref => ref.sha256),
  ]);
}
