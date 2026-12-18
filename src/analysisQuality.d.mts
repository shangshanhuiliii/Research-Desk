export type AnalysisIssue = {
  code: "unreadable" | "identity" | "structure";
  reason: string;
};
export declare function checkAnalysis(
  text: string, source?: { title?: string; firstPage?: string; requireTitle?: boolean },
): AnalysisIssue | null;
