// Deterministic Chinese typography helpers: preserve line breaks and user phrasing,
// normalize spacing between CJK and Latin/digits, and unify em-dash to `--`.

const CJK = "\\u4e00-\\u9fff";

export function normalizeLineTypography(line: string): string {
  if (!line) return line;
  let result = line.replace(/——/g, " -- ");
  // Collapse excessive spaces around `--` while keeping single spaces when adjacent to text.
  result = result.replace(/[ \t]+--[ \t]+/g, " -- ");
  // Add half-width space between CJK and ASCII letters/digits (skip #hashtag prefix).
  result = result.replace(new RegExp(`([${CJK}])([A-Za-z0-9])`, "g"), "$1 $2");
  result = result.replace(new RegExp(`([A-Za-z0-9])([${CJK}])`, "g"), "$1 $2");
  // Convert ASCII punctuation tightly adjacent to CJK characters to full-width,
  // avoiding decimals (7.5), URLs (https://), and English-only segments.
  result = result.replace(new RegExp(`([${CJK}]),`, "g"), "$1，");
  result = result.replace(new RegExp(`([${CJK}])\\?(?!\\S)`, "g"), "$1？");
  result = result.replace(new RegExp(`([${CJK}])!(?!\\S)`, "g"), "$1！");
  // Remove spaces immediately adjacent to full-width punctuation.
  result = result.replace(/[ \t]+([，。！？；：、）】》」])/g, "$1");
  result = result.replace(/([（【《「])[ \t]+/g, "$1");
  return result.trimEnd();
}

export function normalizeTextTypography(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => normalizeLineTypography(line))
    .join("\n")
    .trim();
}

export function normalizeTopics(topics: string[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const raw of topics) {
    const cleaned = raw.trim().replace(/^#+/, "").replace(/\s+/g, "");
    if (!cleaned || cleaned.length > 30) continue;
    const formatted = `#${cleaned}`;
    if (!seen.has(formatted)) {
      seen.add(formatted);
      output.push(formatted);
    }
    if (output.length >= 10) break;
  }
  return output;
}

export function formatCopyableNote(title: string, body: string, topics: string[]): string {
  const parts = [title.trim(), body.trim(), normalizeTopics(topics).join(" ")].filter(Boolean);
  return parts.join("\n\n");
}
