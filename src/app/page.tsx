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
          <h1 id="page-title">同一辆车，换一种氛围。</h1>
          <p className="intro-description">
            上传照片，保留车辆主体，换个时间与地点。图片与完整提示词一起保存。
          </p>
          <div className="status">
            <span className="status-dot" aria-hidden="true" />
            先检查主体，再生成换景背景
          </div>
        </section>

        <ImageWorkspace />
      </main>

      <footer className="site-footer">
        <span>xhs-lixiang</span>
        <p>支持主体换景、原图对比与提示词复制。文案创作功能待接入。</p>
      </footer>
    </div>
  );
}
