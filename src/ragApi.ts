import { buildCloudPayload } from "./ragPayload.mjs";
export { RAG_INSTRUCTIONS, buildCloudPayload } from "./ragPayload.mjs";

export interface EmbeddingModel { name: string; digest: string }
export interface RagEvidence { id: number; title: string; page: number; quote: string }
export interface CloudConfig {
  baseUrl: string;
  model: string;
  configured: boolean;
  revision: string;
}

async function request<T>(path: string, signal?: AbortSignal, body?: unknown): Promise<T> {
  const res = await fetch("/api/rag/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "X-Research-Workspace": "rag", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    cache: "no-store",
    signal,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.headers.get("content-type")?.includes("application/json"))
    throw new Error("请重新启动研读台本机服务后再使用文献检索与问答。");
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || "文献检索服务无法完成请求。");
  return result;
}

export async function listEmbeddingModels(signal?: AbortSignal): Promise<EmbeddingModel[]> {
  return (await request<{models: EmbeddingModel[]}>("embedding-models", signal)).models;
}
export async function embedTexts(model: EmbeddingModel, texts: string[], signal?: AbortSignal): Promise<number[][]> {
  return (await request<{vectors:number[][]}>("embed", signal, { model, texts })).vectors;
}
export function getCloudConfig(signal?: AbortSignal) {
  return request<CloudConfig>("cloud-config", signal);
}
export function saveCloudConfig(baseUrl: string, model: string, apiKey: string) {
  return request<CloudConfig>("cloud-config", undefined, { baseUrl, model, apiKey });
}
export function clearCloudConfig() {
  return request<CloudConfig>("cloud-config", undefined, { clear: true });
}
export function buildEvidencePrompt(question: string, evidence: RagEvidence[]) {
  const items = evidence.map(e => "[" + e.id + "] " + e.title + " · 第 " + e.page + " 页\n" + e.quote);
  return "研究问题\n" + question + "\n\n编号原文\n" + items.join("\n\n");
}
export async function askLocal(model: string, material: string, signal?: AbortSignal) {
  return (await request<{answer:string}>("local-answer", signal, { model, material })).answer;
}
export async function askCloud(config: CloudConfig, material: string, signal?: AbortSignal) {
  return (await request<{answer:string}>("cloud-answer", signal, {
    revision: config.revision,
    payload: buildCloudPayload(config.model, material),
  })).answer;
}
