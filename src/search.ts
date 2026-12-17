import type { Jump, Paper, Workspace } from "./model";
export interface Hit extends Jump {
  snippet: string;
  quote: string;
}
export const tokens = (value: string) =>
  value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
export function locate(
  ws: Workspace,
  paper: Paper,
  query: string,
): { matches: boolean; hits: Hit[]; rank: number } {
  const words = tokens(query);
  if (!words.length) return { matches: true, hits: [], rank: 0 };
  const meta = [
    paper.title,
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
  const hits: Hit[] = [];
  let matches = words.every((word) => meta.includes(word));
  const title = paper.title.toLocaleLowerCase();
  const rank =
    title === query.trim().toLocaleLowerCase()
      ? 4
      : words.every((word) => title.includes(word))
        ? 3
        : matches
          ? 2
          : 1;
  for (const hash of paper.files) {
    const attachment = ws.files[hash];
    if (!attachment) continue;
    for (let i = 0; i < attachment.texts.length; i++) {
      const original = attachment.texts[i] || "";
      const content = original.toLocaleLowerCase();
      if (!words.every((word) => meta.includes(word) || content.includes(word)))
        continue;
      const inText = words.filter((word) => content.includes(word));
      if (!inText.length) continue;
      matches = true;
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
  return { matches, hits, rank };
}
