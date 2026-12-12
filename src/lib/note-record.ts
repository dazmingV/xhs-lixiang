export type NoteVersionSource = "generate" | "revise" | "manual" | "conversation";
export type NoteReviseScope = "all" | "title" | "body" | "topics" | "imageIdea";

export type NoteInput = {
  topic: string;
  feelings: string;
  vehicle: string;
  style: string;
};

export type NoteVersion = {
  id: string;
  createdAt: string;
  source: NoteVersionSource;
  instruction?: string;
  scope?: NoteReviseScope;
  model?: string;
  titles: string[];
  selectedTitleIndex: number;
  body: string;
  topics: string[];
  imageIdea: string;
  clarifications: string[];
};

export type NotePair = {
  id: string;
  createdAt: string;
  versionId: string;
  titleIndex: number;
  imageId: string | null;
};

export type NoteRecord = {
  pairs?: NotePair[];
  id: string;
  createdAt: string;
  updatedAt: string;
  input: NoteInput;
  adoptedVersionId: string;
  versions: NoteVersion[];
  imageWorkId?: string;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validSources = new Set<NoteVersionSource>(["generate", "revise", "manual", "conversation"]);
const validScopes = new Set<NoteReviseScope>(["all", "title", "body", "topics", "imageIdea"]);

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

export function publicNoteRecord(value: unknown, expectedId: string): NoteRecord {
  if (!value || typeof value !== "object") throw new Error("Invalid note record");
  const data = value as Partial<NoteRecord>;
  if (
    data.id !== expectedId
    || typeof data.createdAt !== "string" || !Number.isFinite(Date.parse(data.createdAt))
    || typeof data.updatedAt !== "string" || !Number.isFinite(Date.parse(data.updatedAt))
    || !data.input || typeof data.input !== "object"
    || typeof data.input.topic !== "string" || !data.input.topic.trim() || data.input.topic.length > 300
    || typeof data.input.feelings !== "string" || data.input.feelings.length > 2000
    || typeof data.input.vehicle !== "string" || data.input.vehicle.length > 300
    || typeof data.input.style !== "string" || data.input.style.length > 300
    || !isUuid(data.adoptedVersionId)
    || !Array.isArray(data.versions) || data.versions.length === 0 || data.versions.length > 100
    || (data.imageWorkId !== undefined && !isUuid(data.imageWorkId))
  ) {
    throw new Error("Invalid note record fields");
  }

  const versions: NoteVersion[] = data.versions.map((raw) => {
    if (!raw || typeof raw !== "object") throw new Error("Invalid note version");
    const item = raw as Partial<NoteVersion>;
    if (
      !isUuid(item.id)
      || typeof item.createdAt !== "string" || !Number.isFinite(Date.parse(item.createdAt))
      || !item.source || !validSources.has(item.source)
      || !Array.isArray(item.titles) || item.titles.length < 1 || item.titles.length > 5
      || !item.titles.every((t) => typeof t === "string" && t.trim().length > 0 && t.length <= 200)
      || typeof item.selectedTitleIndex !== "number" || !Number.isInteger(item.selectedTitleIndex)
      || item.selectedTitleIndex < 0 || item.selectedTitleIndex >= item.titles.length
      || typeof item.body !== "string" || !item.body.trim() || item.body.length > 8000
      || !Array.isArray(item.topics) || item.topics.length > 12
      || !item.topics.every((t) => typeof t === "string" && t.length <= 50)
      || typeof item.imageIdea !== "string" || item.imageIdea.length > 2000
      || !Array.isArray(item.clarifications) || item.clarifications.length > 10
      || !item.clarifications.every((c) => typeof c === "string" && c.length <= 400)
      || (item.instruction !== undefined && (typeof item.instruction !== "string" || item.instruction.length > 600))
      || (item.scope !== undefined && !validScopes.has(item.scope))
      || (item.model !== undefined && (typeof item.model !== "string" || item.model.length > 120))
    ) {
      throw new Error("Invalid note version fields");
    }
    return {
      id: item.id,
      createdAt: item.createdAt,
      source: item.source,
      titles: [...item.titles],
      selectedTitleIndex: item.selectedTitleIndex,
      body: item.body,
      topics: [...item.topics],
      imageIdea: item.imageIdea,
      clarifications: [...item.clarifications],
      ...(item.instruction ? { instruction: item.instruction } : {}),
      ...(item.scope ? { scope: item.scope } : {}),
      ...(item.model ? { model: item.model } : {}),
    };
  });

  if (!versions.some((v) => v.id === data.adoptedVersionId)) {
    throw new Error("Adopted version not found in note record");
  }

  const pairs = data.pairs;
  if (pairs !== undefined) {
    if (!Array.isArray(pairs) || !pairs.length || new Set(pairs.map(p => p.id)).size !== pairs.length) {
      throw new Error("Invalid pairing history");
    }
    for (const pair of pairs) {
      const version = versions.find(v => v.id === pair.versionId);
      if (!version || !isUuid(pair.id) || !Number.isInteger(pair.titleIndex)
        || pair.titleIndex < 0 || pair.titleIndex >= version.titles.length
        || (pair.imageId !== null && !isUuid(pair.imageId))
        || typeof pair.createdAt !== "string" || !Number.isFinite(Date.parse(pair.createdAt))) {
        throw new Error("Invalid note pairing");
      }
    }
    const last = pairs[pairs.length - 1];
    if (last.versionId !== data.adoptedVersionId || last.imageId !== (data.imageWorkId ?? null)
      || last.titleIndex !== versions.find(v => v.id === last.versionId)?.selectedTitleIndex) {
      throw new Error("Inconsistent current pairing");
    }
  }

  return {
    id: data.id,
    ...(pairs ? { pairs } : {}),
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
    input: {
      topic: data.input.topic,
      feelings: data.input.feelings,
      vehicle: data.input.vehicle,
      style: data.input.style,
    },
    adoptedVersionId: data.adoptedVersionId,
    versions,
    ...(data.imageWorkId ? { imageWorkId: data.imageWorkId } : {}),
  };
}
