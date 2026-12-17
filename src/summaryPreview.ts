import type { Paper, Workspace } from "./model";

// Require a labelled abstract. Opening paragraphs, figure captions and references
// are poor substitutes when a document has no identifiable abstract.
const heading =
  /(?:^|\n)[ \t]*(?:[Aa][ \t]*[Bb][ \t]*[Ss][ \t]*[Tt][ \t]*[Rr][ \t]*[Aa][ \t]*[Cc][ \t]*[Tt]\b\.?|摘[ \t]*要)(?:[ \t]*[:：—–-][ \t]*|[ \t]*\n[ \t]*|[ \t]+(?=[A-Z\u3400-\u9fff]))/m;
const nextSection =
  /(?:^|\n)[ \t]*(?:(?:[1I一][.、)]?[ \t]+)?introduction\b|(?:[1一][.、)]?[ \t]*)?引言|key[ -]?words?\b|index\s+terms\b|关键词|关键字|CCS\s+Concepts\b|(?:[2-9]\.|[2-9][ \t]+)[ \t]*[A-Z])|[ \t]+(?:1\.?[ \t]+Introduction\b|Keywords?[ \t]*[:：]|Index Terms[ \t]*[—–:-]|关键词[ \t]*[:：])/im;
// Stop before a chart or a page furniture block mixed into a column.
const chartText = /(?:^|\n)\s*(?:[A-Za-z][^\n]{1,60}\((?:SR|%|Accuracy)\)\s*\n|(?:[\d.%+−–-]+[ \t\n]+){6,}|(?:fig(?:ure)?\.?|table)\s+\d+\s*[:.]|(?:https?:\/\/)?arxiv\.org\/abs\/)/im;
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
        ...[nextSection, frontMatter, chartText].map((boundary) => {
          const position = after.search(boundary);
          return position < 0 ? after.length : position;
        }),
      );
      const paragraph = after
        .slice(0, stop)
        .replace(/(\p{L})-\r?\n[ \t]*(\p{Ll})/gu, "$1$2")
        .replace(/(\p{Ll})-\s*\n\s*(\p{Ll})/gu, "$1$2")
        .replace(/(\p{L})-[ \t]*\r?\n[ \t]*(?=\p{Lu})/gu, "$1-")
        .replace(/\s+/g, " ")
        .trim();
      if (paragraph.length < 20) continue;
      // Keep the entire abstract. Only the card view clamps its visible lines.
      if(stop === after.length && paragraph.length > 3600) continue;
      return paragraph;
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
