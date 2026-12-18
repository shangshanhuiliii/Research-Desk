import type { Change, Workspace } from "./model";
import { originalAbstract } from "./summaryPreview";
import { getLibraryFile } from "./storage";
import { indexReading } from "./readingIndex";
import { readReading, writeReading } from "./readingFiles";
import { proposedDirection } from "./directionRules.mjs";
import { checkAnalysis, type AnalysisIssue } from "./analysisQuality.mjs";
import { splitAnalysis } from "./analysisMarkdown.mjs";

export type FilePlan = {
  hash: string; pages: number; previous?: string;
  blocked: boolean; running?:boolean; retryable?:boolean; status?: Receipt["status"];
};
export type Preview = {
  directions?:string[];
  ticket: string; endpoint: string; model: string; prompt: string;
  version: string; limit: number; timeoutMinutes: number; files: FilePlan[];
};
export type Receipt = {
  id: string; started: number; hash: string; model: string; version: string;
  status: "completed" | "review" | "failed"; hasText?: boolean;
  issue?: AnalysisIssue["code"] | "timeout" | "network"; halted?: boolean; timeoutMinutes?: number;
  addedDirection?:string; directions?:string[];
  error?: string; seconds: number; text?: string;
  usage?: { input_tokens?: number; output_tokens?: number };
};

export async function analysisApi<T>(route: string, data?: object): Promise<T> {
  const pdf = data instanceof Blob;
  const response = await fetch("/api/analysis/" + route, {
    method: !data ? "GET" : pdf ? "PUT" : "POST",
    cache: "no-store",
    headers: {
      "X-Research-Workspace": "analysis",
      "Content-Type": pdf ? "application/pdf" : "application/json",
    },
    body: pdf ? data : JSON.stringify(data),
  });
  if (!response.headers.get("content-type")?.startsWith("application/json"))
    throw new Error("请启动新版研读台本机服务。");
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "解析服务无法处理请求。");
  return result;
}

// The API returns newest first. A valid later result supersedes older failures.
export function problemReceipts(history:Receipt[], papers:Workspace["papers"]) {
  const attached = new Set(papers.flatMap(p=>p.files));
  const latest = new Set<string>();
  return history.filter(row=>{
    if (latest.has(row.hash)) return false;
    latest.add(row.hash);
    return attached.has(row.hash) && row.status !== "completed";
  });
}

export function localSource(ws: Workspace, paperId: string, hash: string) {
  const paper = ws.papers.find(p => p.id === paperId);
  return {
    title: paper?.files.length === 1 ? paper.title.slice(0,400) : "",
    firstPage: (ws.files[hash]?.texts?.[0] || "").slice(0,1000),
  };
}

// Keep the revision read before contacting the model. Editors can update notes
// while the PDF is being read, in which case the raw reply remains recoverable.
export async function saveAnalysis(
  library: string, ws: Workspace, change: Change, hash: string, paperId: string,
  source: { ticket: string } | { receipt: string; missingOnly?: boolean },
  onHalt?: () => void,
) {
  const paper = ws.papers.find(p => p.id === paperId && p.files.includes(hash));
  if (!paper) throw new Error("此版本的附件已不在原文献库中。");
  const previous = await readReading(library, paperId, hash);
  if (previous.offline) throw new Error("请先恢复研读服务。");
  const missingOnly = "receipt" in source && source.missingOnly;
  if (missingOnly && previous.revision) {
    // A page may have closed between the disk write and the browser index update.
    // Never overwrite an externally edited or partial draft during bulk recovery.
    if (!previous.analysis.trim()) return {status:"待核查", reason:"存在部分稿件，请手动核对。"};
    await indexReading(change, paperId, hash, previous);
    return {status:"已同步", reason:""};
  }
  const record = "ticket" in source
    ? await analysisApi<Receipt>("run/" + source.ticket + "/" + hash, await getLibraryFile(library, hash))
    : await analysisApi<Receipt>("history/" + library + "/" + source.receipt);
  if (record.halted) onHalt?.();
  if (record.status !== "completed" || record.hash !== hash || !record.text?.trim())
    return { status: record.status === "failed" ? "失败" : "待核查", reason: record.error, issue: record.issue };
  // A manual restore can come from an older gateway without identity checks.
  const issue = checkAnalysis(record.text, localSource(ws, paperId, hash));
  if (issue) return { status: "待核查", reason: issue.reason, issue: issue.code };
  const original = originalAbstract({
    ...paper,
    abstract: paper.files.length === 1 ? paper.abstract : "",
    files: [hash],
  }, ws);
  const data = splitAnalysis(record.text, original);
  const docs = await writeReading(library, paperId, hash, {
    ...data, revision: previous.revision,
    abstract: data.abstract || previous.abstract,
  });
  // A prior request may have proposed this name but failed to save its Markdown.
  const enroll=record.directions && proposedDirection(data.analysis,[]);
  await indexReading(change, paperId, hash, docs, enroll);
  return { status: "已完成", reason: record.addedDirection ? "新增研究方向 · "+record.addedDirection : "" };
}

// Use a shared cursor. A pause stops dispatch but lets already paid calls settle.
export async function dispatchAnalysis<T>(
  jobs: T[], concurrency: number,
  paused: () => boolean, perform: (job: T) => Promise<void>,
) {
  let i = 0;
  async function worker() {
    while (!paused() && i < jobs.length) await perform(jobs[i++]);
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
}
