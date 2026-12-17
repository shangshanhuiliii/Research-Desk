import type { Paper, Workspace } from "./model";
import { readingChapters, type ReadingHit, type Hit } from "./search";

export interface RagHit extends Hit {
  offset: number;
  prefix: string;
  suffix: string;
}

export interface IdeaRow {
  paper: Paper;
  readingHits: ReadingHit[];
  hits: RagHit[];
  score: number;
}

export interface SearchSource {
  key: string;
  paperIds: string[];
  text: string;
  hit?: RagHit;
  reading?: ReadingHit;
}

export interface RankedPaper {
  id: string;
  readingHits: ReadingHit[];
  hits: RagHit[];
  score: number;
}

// The offsets in evidence always address the unmodified PDF text, including
// PDF.js line breaks. Tokenisation and case folding are only for ranking.
function* windows(text: string) {
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + 840);
    if (end < text.length) {
      const tail = text.slice(start + 500, end);
      const boundary = [...tail.matchAll(/[。！？!?]\s*|[.]\s+|\n+/g)].pop();
      const space = tail.lastIndexOf(" ");
      if (boundary) end = start + 500 + boundary.index! + boundary[0].length;
      else if (space >= 0) end = start + 500 + space + 1;
    }
    const raw = text.slice(start, end);
    const quote = raw.trim();
    if (quote) {
      const offset = start + raw.indexOf(quote);
      yield { offset, quote };
    }
    if (end === text.length) break;
    // Start the overlap on a word boundary where one is nearby.
    const overlap = text.slice(end - 130, end - 70);
    const blank = overlap.search(/\s/);
    start = end - 130 + (blank < 0 ? 0 : blank + 1);
  }
}

export function searchDataset(papers: Paper[], files: Workspace["files"]): SearchSource[] {
  const sources: SearchSource[] = [];
  const owners = new Map<string, string[]>();
  for (const paper of papers) {
    if (paper.inbox) continue;
    const text = [paper.title, paper.authors, paper.year, paper.category,
      ...paper.tags, paper.abstract, paper.manualSummary, paper.aiSummary?.text]
      .filter(Boolean).join("\n").slice(0, 3800);
    if (text) sources.push({key: "paper:" + paper.id, text, paperIds: [paper.id]});
    for (const chapter of readingChapters(paper)) {
      for (const {offset, quote} of windows(chapter.snippet)) {
        sources.push({
          key: JSON.stringify(["reading-v1", paper.id, chapter.hash, chapter.section, chapter.chapter, offset]),
          text: (offset && chapter.heading ? chapter.heading.slice(0, 160) + "\n" : "") + quote,
          paperIds: [paper.id], reading: { ...chapter, snippet: quote },
        });
      }
    }
    for (const hash of new Set(paper.files)) {
      if (!owners.has(hash)) owners.set(hash, []);
      owners.get(hash)!.push(paper.id);
    }
  }
  for (const [hash, paperIds] of owners) {
    files[hash]?.texts.forEach((text, i) => {
      for (const {offset, quote} of windows(text)) {
        sources.push({
          key: JSON.stringify([hash, i + 1, offset, quote.length]), paperIds, text: quote,
          hit: {
            hash, page: i + 1, quote, offset, snippet: quote,
            prefix: text.slice(Math.max(0, offset - 64), offset),
            suffix: text.slice(offset + quote.length, offset + quote.length + 64),
          },
        });
      }
    });
  }
  return sources;
}

const stopwords = new Set(
  "a an the and or of to for from with in on at as is are it how what do does that papers paper study research 我想 想要 想研 研究 哪些 如何 怎么 这一 一个 论文 有没有 能否 是否 什么 的是 中的".split(" "),
);

function queryTerms(query: string) {
  const words = (query.toLocaleLowerCase().match(/[\p{Script=Han}]+|[\p{L}\p{N}]+/gu) || [])
    .flatMap((word) => {
      if (!/^\p{Script=Han}/u.test(word) || word.length < 2) return [word];
      return Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2));
    });
  return [...new Set(words.filter((word) => !stopwords.has(word)))];
}

export function unitVector(input: ArrayLike<number>) {
  const vector = Float32Array.from(input);
  let norm = 0;
  for (const x of vector) norm += x * x;
  if (!Number.isFinite(norm) || norm <= 0) throw new Error("本机模型返回了无效的语义向量。");
  norm = Math.sqrt(norm);
  for (let i = 0; i < vector.length; i++) vector[i] /= norm;
  return vector;
}

function cosine(a: Float32Array, b: Float32Array) {
  if (a.length !== b.length) return -1;
  let similarity = 0;
  for (let i = 0; i < a.length; i++) similarity += a[i] * b[i];
  return similarity;
}

export function rankPapers(sources: SearchSource[], paperIds: string[], query: string,
  vectors: Map<string, Float32Array>, queryVector?: Float32Array): RankedPaper[] {
  const eligible = new Set(paperIds);
  const terms = queryTerms(query);
  const patterns = terms.map((term) => ({
    term,
    // "UI" shouldn't match "build". Tokenization only emits letters/digits.
    pattern: /^[a-z0-9]+$/.test(term) ? new RegExp("\\b" + term + "s?\\b", "i") : undefined,
  }));
  const rows = sources.filter((s) => s.paperIds.some((id) => eligible.has(id)))
    .map((source) => {
      const text = source.text.toLocaleLowerCase();
      const matches = patterns.filter(({term, pattern}) => pattern ? pattern.test(text) : text.includes(term))
        .map(({term}) => term);
      const vector = queryVector && vectors.get(source.key);
      return {source, matches, lexical: 0, semantic: vector ? cosine(vector, queryVector!) : -1};
    });
  const frequency = new Map<string, number>();
  for (const {matches} of rows) {
    for (const term of matches) frequency.set(term, 1 + (frequency.get(term) ?? 0));
  }
  const semanticScores = rows.map((r) => r.semantic).filter((n) => n >= 0).sort((a,b) => a-b);
  const middle = semanticScores[Math.floor(semanticScores.length / 2)] ?? 0;
  const best = semanticScores[semanticScores.length - 1] ?? 0;
  const threshold = Math.max(0.24, semanticScores.length > 16 ? Math.min(best - 0.04, middle + 0.025) : 0);
  for (const row of rows) {
    const strength = row.matches.reduce((sum, term) =>
      sum + Math.log1p((rows.length + 1) / (0.5 + frequency.get(term)!)), 0);
    row.lexical = strength * (row.source.hit || row.source.reading ? 1 : 1.35);
    if (row.semantic < threshold) row.semantic = 0;
  }
  const grouped = new Map<string, {lexical:number; semantic:number; passages: typeof rows}>();
  for (const row of rows) {
    if (!row.lexical && !row.semantic) continue;
    for (const id of row.source.paperIds) {
      if (!eligible.has(id)) continue;
      const paper = grouped.get(id) ?? {lexical:0, semantic:0, passages:[]};
      paper.lexical = Math.max(paper.lexical, row.lexical);
      paper.semantic = Math.max(paper.semantic, row.semantic);
      if (row.source.hit || row.source.reading) paper.passages.push(row);
      grouped.set(id, paper);
    }
  }
  // Fuse ranks at paper level so a 100-page paper cannot occupy the first
  // page of results merely by contributing many similar passages.
  const fused = new Map<string, number>();
  for (const channel of ["lexical", "semantic"] as const) {
    [...grouped].filter(([, p]) => p[channel] > 0)
      .sort((a,b) => b[1][channel] - a[1][channel])
      .forEach(([id], i) => fused.set(id, (fused.get(id) || 0) + 1 / (12 + i)));
  }
  return [...fused].sort((a,b) => b[1] - a[1]).map(([id, score]) => {
    const {lexical, semantic, passages} = grouped.get(id)!;
    const relevance = (row: typeof passages[number]) =>
      row.lexical / (lexical || 1) + row.semantic / (semantic || 1);
    const hits: RagHit[] = [];
    const readingHits: ReadingHit[] = [];
    for (const {source, matches} of passages.sort((a,b) => relevance(b) - relevance(a))) {
      const hit = source.hit, reading = source.reading;
      if (hit && hits.length < 2 && !hits.some(other => other.quote === hit.quote)) hits.push(hit);
      if (reading && readingHits.length < 2 && !readingHits.some(r =>
        r.hash === reading.hash && r.section === reading.section && r.chapter === reading.chapter)) {
        const at = Math.max(0, reading.snippet.toLowerCase().indexOf(matches[0] ?? ""));
        readingHits.push({ ...reading, snippet: reading.snippet.slice(Math.max(0, at - 45), at + 120) });
      }
      if (hits.length === 2 && readingHits.length === 2) break;
    }
    return {id, score, hits, readingHits};
  });
}
