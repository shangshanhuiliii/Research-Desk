import type { Jump, Paper, Workspace } from "./model";
export interface Hit extends Jump {
  snippet: string;
  quote: string;
}
const sections = { abstract: "摘要稿", overview: "论文概览", analysis: "论文解析" };
export interface ReadingHit {
  hash: string;
  section: keyof typeof sections;
  revision: string;
  chapter: number;
  heading: string;
  snippet: string;
}
export function readingLabel(hit: ReadingHit) {
  return ["研读稿", sections[hit.section], hit.heading].filter(Boolean).join(" · ");
}

// Kept separate from PDF Jump. An interpreted passage is useful for discovery
// but it cannot stand in for a quotation in the evidence picker.
export function* readingChapters(paper: Paper): Generator<ReadingHit> {
  for (const hash of paper.files) {
    const docs = paper.readings?.[hash];
    if (!docs) continue;
    for (const section of Object.keys(sections) as ReadingHit["section"][]) {
      const text = docs[section];
      if (!text) continue;
      let block: string[] = [], chapter = -1, heading = "", fence = "";
      for (const line of text.split(/\r?\n/)) {
        const delimiter = /^\s{0,3}(\x60{3,}|~{3,})/.exec(line)?.[1];
        if (delimiter) {
          if (!fence) fence = delimiter;
          else if (delimiter.startsWith(fence)) fence = "";
        }
        const title = !fence && /^#{1,4}\s+(.+)$/.exec(line);
        if (title) {
          const snippet = block.join("\n").trim();
          if (snippet) yield { hash, section, revision: docs.revision, chapter, heading, snippet };
          heading = title[1].replace(/[*_\x60]/g, "");
          chapter++;
          block = [];
        }
        block.push(line);
      }
      const snippet = block.join("\n").trim();
      if (snippet) yield { hash, section, revision: docs.revision, chapter, heading, snippet };
    }
  }
}

export const tokens = (value: string) =>
  value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
export function titles(p: Paper) {
  const names = [p.title, p.titleZh, p.atlas?.简称, ...(p.titleAliases ?? [])];
  return names.flatMap(name => {
    if (!name) return [];
    const plain = name.toLocaleLowerCase();
    // Keep normal English word boundaries. Many readers omit spaces around 汉字.
    const compact = plain.normalize("NFKC").replace(/(?<=\p{Script=Han})\s+|\s+(?=\p{Script=Han})/gu, "");
    return compact === plain ? [plain] : [plain,compact];
  }).join("\n");
}
export function locate(
  ws: Workspace,
  paper: Paper,
  query: string,
  extra?: Hit[],
): { matches: boolean; hits: Hit[]; readingHits: ReadingHit[]; rank: number } {
  const words = tokens(query);
  if (!words.length) return { matches: true, hits: [], readingHits: [], rank: 0 };
  const meta = metadata(paper);
  const hits: Hit[] = [];
  let matches = words.every((word) => meta.includes(word));
  const title = titles(paper);
  const rank =
    [paper.title, paper.titleZh].some(t => t?.toLocaleLowerCase() === query.trim().toLocaleLowerCase())
      ? 4
      : words.every((word) => title.includes(word))
        ? 3
        : matches
          ? 2
          : 1;
  for (const hash of paper.files) {
    const attachment = ws.files[hash];
    if (!attachment) continue;
    appendPageHits(hits, attachment.texts, hash, words, meta);
  }
  if (extra) for (const hit of extra) hits.push(hit);
  if (hits.length) matches = true;
  const readingHits: ReadingHit[] = [];
  for (const chapter of readingChapters(paper)) {
    const content = chapter.snippet.toLocaleLowerCase();
    if (!words.every(word => meta.includes(word) || content.includes(word))) continue;
    const word = words.find(word => content.includes(word));
    if (!word) continue;
    const at = content.indexOf(word);
    readingHits.push({ ...chapter, snippet: chapter.snippet.slice(Math.max(0, at - 35), at + 95) });
  }
  return { matches: matches || readingHits.length > 0, hits, readingHits, rank };
}

export function metadata(paper: Paper) {
  return [
    titles(paper),
    paper.authors,
    paper.year,
    paper.abstract,
    paper.manualSummary,
    paper.aiSummary?.text,
    paper.category,
    ...paper.tags,
  ]
    .join(" ")
    .toLocaleLowerCase();
}

export function appendPageHits(hits: Hit[], texts: string[], hash: string, words: string[], meta: string) {
    for (let i = 0; i < texts.length; i++) {
      const original = texts[i] || "";
      const content = original.toLocaleLowerCase();
      if (!words.every((word) => meta.includes(word) || content.includes(word)))
        continue;
      const inText = words.filter((word) => content.includes(word));
      if (!inText.length) continue;
      const word = inText[0],
        at = content.indexOf(word);
      hits.push({
        hash,
        page: i + 1,
        snippet: original.slice(Math.max(0, at - 35), at + 95),
        quote: original.slice(at, at + word.length),
      });
    }
}
