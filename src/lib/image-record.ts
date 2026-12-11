export type ImageRecord = {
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
