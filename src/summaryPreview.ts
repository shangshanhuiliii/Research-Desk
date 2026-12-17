import type { Paper, Workspace } from "./model";

// Require a labelled abstract. Opening paragraphs, figure captions and references
// are poor substitutes when a document has no identifiable abstract.
const heading =
  /(?:^|\n)[ \t]*(?:[Aa][Bb][Ss][Tt][Rr][Aa][Cc][Tt]\b|摘[ \t]*要)(?:[ \t]*[:：—–-][ \t]*|[ \t]*\n[ \t]*|[ \t]+(?=[A-Z\u3400-\u9fff]))/m;
const nextSection =
  /(?:^|\n)[ \t]*(?:(?:[1I一][.、)]?[ \t]+)?introduction\b|(?:[1一][.、)]?[ \t]*)?引言|key[ -]?words?\b|index\s+terms\b|关键词|关键字|CCS\s+Concepts\b|(?:[2-9]\.|[2-9][ \t]+)[ \t]*[A-Z])|[ \t]+(?:1\.?[ \t]+Introduction\b|Keywords?[ \t]*[:：]|Index Terms[ \t]*[—–:-]|关键词[ \t]*[:：])/im;
const frontMatter =
  /(?:^|\n)[ \t]*(?:Permission to make\b|ACM\s+Reference\s+Format\b|arXiv\s*:|©|Preprint\.\s|(?:figure|fig\.)\s*\d+\s*[:.]|[∗†]\s*(?:correspond|equal))/im;

export function originalAbstract(paper: Paper, ws: Workspace): string {
  if (paper.abstract.trim()) return paper.abstract.trim();
  for (const hash of paper.files) {
    const pages = ws.files[hash]?.texts;
    if (!pages) continue;
    for (const page of pages.slice(0, 3)) {
      const match = heading.exec(page);
      if (!match) continue;
      const after = page.slice(match.index + match[0].length);
      const stop = Math.min(
        ...[nextSection, frontMatter].map((boundary) => {
          const position = after.search(boundary);
          return position < 0 ? after.length : position;
        }),
      );
      const paragraph = after
        .slice(0, stop)
        .split(/\n\s*\n/)[0]
        .replace(/(\p{Ll})-\s*\n\s*(\p{Ll})/gu, "$1$2")
        .replace(/\s+/g, " ")
        .trim();
      if (paragraph.length < 20) continue;
      return paragraph.length > 1800
        ? paragraph.slice(0, 1800).trimEnd() + "…"
        : paragraph;
    }
  }
  return "";
}

export function getSummaryPreview(
  paper: Paper,
  ws: Workspace,
): { label: string; text: string } {
  if (paper.manualSummary?.trim())
    return { label: "手写总结", text: paper.manualSummary.trim() };
  const current = ws.reading[paper.id]?.hash || paper.files[0];
  const overview = paper.readings?.[current]?.overview;
  if(overview?.trim())return {label:"论文概览",text:overview.replace(/^#+.*$/gm,"").replace(/[*_`]/g,"").trim()};
  if (paper.aiSummary?.text.trim())
    return { label: "AI 总结", text: paper.aiSummary.text.trim() };
  const text = originalAbstract(paper, ws);
  return { label: text ? "原文摘要" : "", text };
}
