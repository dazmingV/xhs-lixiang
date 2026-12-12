export type ImageWarning = { id: string; reason: string };

export default function ImageWarnings({ warnings }: { warnings: ImageWarning[] }) {
  if (!warnings.length) return null;
  return (
    <details className="history">
      <summary>有 {warnings.length} 条图片记录不可读，已单独列出</summary>
      {warnings.map(warning => <p key={warning.id}>{warning.id} · {warning.reason}</p>)}
    </details>
  );
}
