import type { Paper, Workspace } from "./model";
import { abstractIssue, extractAbstract } from "./abstractQuality.mjs";
import { abstractParts } from "./readingContext";

export function originalAbstract(paper: Paper, ws: Workspace): string {
  // An edition's saved author abstract can include corrections made since
  // import. Never use an AI translation as a substitute for the original.
  const current = ws.reading?.[paper.id]?.hash;
  const hash = current && paper.files.includes(current) ? current : paper.files[0];
  const markdown = paper.readings?.[hash]?.abstract;
  if (markdown && /^##[ \t]+作者摘要\s/m.test(markdown)) {
    const { original } = abstractParts(markdown);
    if (original) return original;
  }
  const original = paper.abstract.trim();
  if (!abstractIssue(original)) return original;
  for (const key of paper.files) {
    const pages = ws.files[key]?.texts;
    const text = ws.files[key]?.pageIndex?.abstract ?? (pages && extractAbstract(pages));
    if (text) return text;
  }
  // The metadata field is editable. Leave unrecognized user text intact.
  return original;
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
