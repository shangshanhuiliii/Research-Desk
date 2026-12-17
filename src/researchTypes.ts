import type { Workspace } from "./model";

export const researchFields = {
  question: "研究问题",
  motivation: "研究动机",
  hypothesis: "核心假设",
  experiment: "最小实验",
  baseline: "强基线",
  metrics: "评价指标",
  resources: "资源需求",
  risks: "潜在风险",
  stop: "停止条件",
} as const;

export type ResearchQuestion = Record<keyof typeof researchFields, string> & {
  id: string;
  updated: number;
  origin: string;
  paperIds: string[];
  projectIds: string[];
  sourceIds: string[];
};

export function validQuestion(ws: Workspace, q: ResearchQuestion) {
  return Boolean(q && typeof q.id === "string" && q.id && Number.isFinite(q.updated) &&
    typeof q.origin === "string" && Object.keys(researchFields).every(k =>
      typeof q[k as keyof typeof researchFields] === "string") && q.question.trim() &&
    Array.isArray(q.paperIds) && q.paperIds.length &&
    q.paperIds.every(id => ws.papers.some(p => p.id === id)) &&
    Array.isArray(q.projectIds) && q.projectIds.every(id => ws.projects.some(p => p.id === id)) &&
    Array.isArray(q.sourceIds) && q.sourceIds.every(id => ws.notes.some(n =>
      n.id === id && n.source && n.paperId && q.paperIds.includes(n.paperId))));
}

export function validateResearch(ws: Workspace) {
  const rows = ws.research;
  return rows === undefined || (Array.isArray(rows) && rows.every(q => validQuestion(ws, q))
    && new Set(rows.map(q => q.id)).size === rows.length);
}
