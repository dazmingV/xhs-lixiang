import WorkspaceShell from "./workspace-shell";

export default function Home() {
  return (
    <div className="shell">
      <header className="site-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">L</span>
          <span>理想车主写作助手</span>
        </div>
        <span className="personal-label">个人创作空间</span>
      </header>

      <main>
        <section className="intro" aria-labelledby="page-title">
          <p className="eyebrow">用车日常 · 灵感随行</p>
          <h1 id="page-title">从一段感受，到一篇图文。</h1>
          <p className="intro-description">
            写下真实经历生成并修改文案，或用描述与可选参考图创作配图；文案与图片均保存在本机。
          </p>
          <div className="status">
            <span className="status-dot" aria-hidden="true" />
            本地保存历史版本与实际生图提示词，图片不自动叠加水印
          </div>
        </section>

        <WorkspaceShell />
      </main>

      <footer className="site-footer">
        <span>xhs-lixiang</span>
        <p>支持文案生成改稿、真实参考图编辑、提示词复制、图文关联与 ZIP 导出，单机本地保存。</p>
      </footer>
    </div>
  );
}
