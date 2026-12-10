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
          <h1 id="page-title">图片与提示词，一起留住。</h1>
          <p className="intro-description">
            查看真实生成结果，带走完整提示词，在其他 AI 中继续创作。
          </p>
          <div className="status">
            <span className="status-dot" aria-hidden="true" />
            接口出图已验证，网页生成入口待接入
          </div>
        </section>

        <ImageWorkspace />
      </main>

      <footer className="site-footer">
        <span>xhs-lixiang</span>
        <p>当前支持图片记录查看、提示词复制与原图下载。文案和网页生成功能待接入。</p>
      </footer>
    </div>
  );
}
