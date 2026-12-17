// Keep the raw answer intact even when Markdown headings are incomplete.
// Ignore examples inside code fences so they cannot fabricate a required section.
export function splitAnalysis(text, original = "") {
  const draft = text.trim().replace(/\r\n?/g, "\n")
    .replace(/^```(?:markdown|md)\s*\n([\s\S]*)\n```$/i, "$1").trim();
  const sections = new Map();
  let current = "", fence = "";
  for (const line of draft.split("\n")) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = "";
    }
    const title = !fence && /^ {0,3}#{1,4}\s+(?:\*\*)?(摘要中译|中文摘要|论文概览|论文解析)(?:\*\*)?[：:]?\s*#*\s*$/.exec(line);
    if (title) {
      current = title[1];
      if (!sections.has(current)) sections.set(current, []);
    } else if (current) sections.get(current).push(line);
  }
  const section = name => sections.get(name)?.join("\n").trim() || "";
  const translation = section("摘要中译") || section("中文摘要");
  return {
    abstract: [
      original.trim() && "## 作者摘要\n\n" + original.trim(),
      translation && "## 摘要中译 · AI 翻译\n\n" + translation,
    ].filter(Boolean).join("\n\n"),
    overview: section("论文概览"),
    analysis: sections.size ? section("论文解析") : draft,
    raw: text,
  };
}
