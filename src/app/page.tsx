import ImageWorkspace from "./image-workspace";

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
          <h1 id="page-title">从一个想法，到一张图片。</h1>
          <p className="intro-description">
            描述你想要的画面，参考图可选。也可以沿用已有图片，另存一份作品。
          </p>
          <div className="status">
            <span className="status-dot" aria-hidden="true" />
            图片与对应提示词一起保存在本机
          </div>
        </section>

        <ImageWorkspace />
      </main>

      <footer className="site-footer">
        <span>xhs-lixiang</span>
        <p>支持历史图片另存、提示词复制与下载。文案创作功能待接入。</p>
      </footer>
    </div>
  );
}
