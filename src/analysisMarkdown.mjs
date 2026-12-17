// The gateway is asked for prose, not a JSON object. Preserve the whole reply
// including its classification notes even when the author customizes headings.
export function splitAnalysis(text, original = "") {
  const draft = text.trim().replace(/^```(?:markdown|md)\s*\n([\s\S]*)\n```$/i, "$1").trim();
  const titles = [...draft.matchAll(/^#{1,4}[\t ]+(摘要中译|中文摘要|论文概览|论文解析)[\t ]*$/gm)];
  function section(...names) {
    const i = titles.findIndex(h => names.includes(h[1]));
    return i < 0 ? "" : draft.slice(titles[i].index + titles[i][0].length, titles[i + 1]?.index).trim();
  }
  const translation = section("摘要中译", "中文摘要");
  const overview = section("论文概览");
  const analysis = section("论文解析") || draft;
  return {
    abstract: [
      original && "## 作者摘要\n\n" + original.trim(),
      translation && "## 摘要中译 · AI 翻译\n\n" + translation,
    ].filter(Boolean).join("\n\n"),
    overview,
    analysis,
    raw: text,
  };
}
