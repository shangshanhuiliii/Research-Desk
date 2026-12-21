// Match a complete modern identifier. Never take the first number in prose.
export function arxivId(input) {
  if (typeof input !== "string") return "";
  const m = input.trim().match(/^(?:(?:https?:\/\/)?(?:www\.)?arxiv\.org\/(?:abs|pdf|html)\/|arxiv\s*:\s*|(?:(?:https?:\/\/)?doi\.org\/)?10\.48550\/arxiv\.)?(\d{2}(?:0[1-9]|1[0-2])\.(\d{4,5}))(?:v[1-9]\d*)?(?:\.pdf)?(?:[?#]\S*)?$/i);
  if (!m) return "";
  const month = Number(m[1].slice(0,4));
  return month >= 704 && m[2].length === (month < 1501 ? 4 : 5) && Number(m[2]) ? m[1] : "";
}

export function filenameArxiv(name) {
  const stem = name.replace(/\.pdf$/i,"").replace(/\s*\(\d+\)$/,"");
  // Plain arXiv downloads and the identifier suffix of a literature export.
  const tail = stem.match(/(?:^|[\s_-])(?:arxiv[\s_.-]*)?(\d{4}\.\d{4,5}(?:v\d+)?)$/i);
  return arxivId(tail?.[1]);
}

export function frontArxiv(lines) {
  const ids = new Set();
  for (const line of lines) {
    const m = line.trim().match(/^arxiv\s*:\s*(\d{4}\.\d{4,5}(?:v\d+)?)(?:\s*\[[\w.-]+\](?:\s+\d{1,2}\s+[a-z]{3,9}\s+\d{4})?)?$/i);
    const id = arxivId(m?.[1]);
    if (id) ids.add(id);
  }
  return ids.size === 1 ? [...ids][0] : "";
}
