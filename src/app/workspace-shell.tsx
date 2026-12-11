"use client";

import { useEffect, useState } from "react";
import ImageWorkspace from "./image-workspace";
import NoteWorkspace from "./note-workspace";

type Tab = "notes" | "images";

export default function WorkspaceShell() {
  const [tab, setTab] = useState<Tab>("notes");
  const [incomingImageIdea, setIncomingImageIdea] = useState<{ text: string; seq: number } | undefined>(undefined);
  const [focusImageId, setFocusImageId] = useState<{ id: string; seq: number } | undefined>(undefined);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("tab");
    if (requested === "images" || params.get("id")) setTab("images");
    else if (requested === "notes") setTab("notes");
  }, []);

  function handleSendImageIdea(idea: string) {
    setIncomingImageIdea((prev) => ({ text: idea, seq: (prev?.seq ?? 0) + 1 }));
    setTab("images");
  }

  function handleInspectImage(imageId: string) {
    setFocusImageId((prev) => ({ id: imageId, seq: (prev?.seq ?? 0) + 1 }));
    setTab("images");
  }

  return (
    <>
      <nav className="workspace-nav" aria-label="工作台分区">
        <button
          type="button"
          className="nav-tab"
          aria-pressed={tab === "notes"}
          onClick={() => setTab("notes")}
        >
          图文作品与文案
        </button>
        <button
          type="button"
          className="nav-tab"
          aria-pressed={tab === "images"}
          onClick={() => setTab("images")}
        >
          图片创作与历史
        </button>
      </nav>

      {tab === "notes" ? (
        <NoteWorkspace onSendImageIdea={handleSendImageIdea} onInspectImage={handleInspectImage} />
      ) : (
        <ImageWorkspace incomingDescription={incomingImageIdea} focusImage={focusImageId} />
      )}
    </>
  );
}
