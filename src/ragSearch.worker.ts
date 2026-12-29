import { withText } from "./pageText";
import type { Paper, Workspace } from "./model";
import { embedTexts, type EmbeddingModel } from "./ragApi";
import { rankPapers, searchDataset, unitVector, type RankedPaper, type SearchSource } from "./ragRanking";
import { cachedVectors, openVectorCache, saveVectors } from "./ragVectorCache";

export type WorkerTask =
  | {kind:"start"; library:string; papers:Paper[]; files:Workspace["files"]; model?:EmbeddingModel}
  | {kind:"query"; key:string; ids:string[]; text:string};
export interface SearchReport {
  key: string;
  rows: RankedPaper[];
  indexed: number;
  total: number;
  indexing: boolean;
  asking: boolean;
  queryError: string;
  indexError: string;
}
const endpoint = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerTask>) => void) | null;
  postMessage: (data: SearchReport) => void;
};

let sources: SearchSource[] = [];
let model: EmbeddingModel | undefined;
const vectors = new Map<string, Float32Array>();
let activeQuery: Extract<WorkerTask, {kind:"query"}> | undefined;
let lookup: AbortController | undefined;
let queryVector: Float32Array | undefined;
let embeddedQuery: {text:string; vector:Float32Array} | undefined;
let queryError = "", indexError = "";
let indexing = false, asking = false;
let delayed: ReturnType<typeof setTimeout> | undefined;

function publish() {
  clearTimeout(delayed);
  delayed = undefined;
  if (!activeQuery) return;
  const {key, ids, text} = activeQuery;
  const rows = text ? rankPapers(sources, ids, text, vectors, queryVector) : [];
  endpoint.postMessage({key, rows, indexed:vectors.size, total:sources.length,
    indexing, asking, queryError, indexError});
}

function progress() {
  if (!delayed) delayed = setTimeout(publish, 700);
}

async function buildIndex(library: string, embedding: EmbeddingModel) {
  const scope = JSON.stringify([library, embedding.name, embedding.digest, "page-window-840-v1"]);
  indexing = true;
  let db: IDBDatabase | undefined;
  try {
    db = await openVectorCache();
    for (let i = 0; i < sources.length; i += 256) {
      await cachedVectors(db, scope, sources.slice(i, i + 256), vectors);
      progress();
    }
    const missing = sources.filter((s) => !vectors.has(s.key));
    for (let i = 0; i < missing.length; i += 16) {
      const batch = missing.slice(i, i + 16);
      const result = await embedTexts(embedding, batch.map((s) => s.text));
      if (result.length !== batch.length) throw new Error("本机模型返回的段落数不匹配。");
      const normalized = result.map(unitVector);
      await saveVectors(db, scope, batch, normalized);
      batch.forEach((source, j) => vectors.set(source.key, normalized[j]));
      progress();
    }
  } catch (error) {
    indexError = error instanceof DOMException && error.name === "QuotaExceededError"
      ? "设备空间不足，语义索引已暂停。" : error instanceof Error ? error.message : "语义索引已暂停。";
  } finally {
    db?.close();
    indexing = false;
    publish();
  }
}

async function query(next: Extract<WorkerTask, {kind:"query"}>) {
  lookup?.abort();
  activeQuery = next;
  queryVector = undefined;
  queryError = "";
  asking = false;
  if (!next.text || !next.ids.length || !model) return publish();
  if (embeddedQuery?.text === next.text) {
    queryVector = embeddedQuery.vector;
    return publish();
  }
  asking = true;
  publish();
  const controller = new AbortController();
  lookup = controller;
  try {
    // Qwen3-Embedding is instruction-aware for queries. The indexed paper
    // text stays verbatim (github.com/QwenLM/Qwen3-Embedding).
    const input = /^(?:library\/)?qwen3-embedding(?::|$)/i.test(model.name)
      ? "Instruct: Retrieve research paper passages relevant to this research question.\nQuery: " + next.text
      : next.text;
    const [result] = await embedTexts(model, [input], controller.signal);
    if (controller.signal.aborted) return;
    queryVector = unitVector(result);
    embeddedQuery = {text:next.text, vector:queryVector};
  } catch (error) {
    if (controller.signal.aborted) return;
    queryError = error instanceof Error ? error.message : "无法分析本次想法。";
  } finally {
    if (!controller.signal.aborted) {
      asking = false;
      publish();
    }
  }
}

let ready = Promise.resolve();
async function start(data: Extract<WorkerTask,{kind:"start"}>) {
  // Loading is confined to this disposable search worker.
  const hashes=Object.keys(data.files);
  for (let i=0;i<hashes.length;i+=8) await Promise.all(hashes.slice(i,i+8).map(async h=>{
    data.files[h]=await withText(data.files[h],false);
  }));
  sources = searchDataset(data.papers, data.files);
  model = data.model;
  if (model) void buildIndex(data.library, model);
}
endpoint.onmessage = ({data}) => {
  if (data.kind === "start") {
    ready = start(data).catch(()=>{ indexError="读取本机正文失败，请检查文献库索引。"; });
  } else void ready.then(()=>query(data));
};
