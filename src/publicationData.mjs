// Bibliographic records belong to an attachment, independently of summaries and reading revisions.
const ranks = new Map([
  ["暂未查到", 0], ["仅查到预印本", 1], ["技术报告", 2], ["作者自述", 3],
  ["工作坊已列出", 4], ["会议已列出", 6], ["已出版", 7],
]);
const score = p => p.status === "已出版" && /workshop|工作坊|研讨会/i.test(p.type) ? 5 : ranks.get(p.status);
function safeLink(s) {
  if (!s) return true;
  try { return /^https?:$/.test(new URL(s).protocol); } catch { return false; }
}
export function validPublication(p) {
  return p && ranks.has(p.status) && Number.isSafeInteger(p.checkedAt) && p.checkedAt > 0 &&
    (p.year === null || (Number.isInteger(p.year) && p.year >= 1800 && p.year <= 2200)) &&
    ["venue","type","source","proof"].every(k => typeof p[k] === "string") &&
    Object.entries(p).every(([k,v]) => k === "year" || k === "checkedAt" || (typeof v === "string" && v.length <= 2048)) &&
    [p.source,p.original,p.second].every(safeLink) && (p.status === "暂未查到" || !!p.source);
}

// Keep verified venue and version annotations on misses or weaker matches.
// In particular, a DOI for a workshop must not displace a main conference record.
export function mergePublication(old, next) {
  if (!old) return next;
  if (old.checkedAt > next.checkedAt) return old;
  const before = score(old), after = score(next);
  const conflict = old.doi && next.doi && old.doi.toLowerCase() !== next.doi.toLowerCase();
  if (after < before || (before === after && (conflict || before >= 4 || old.status === "技术报告"))) {
    const kept = {...old, checkedAt:next.checkedAt};
    if (!conflict && before === after && old.venue === next.venue && old.year === next.year &&
        !old.doi && next.doi) kept.doi = next.doi;
    return kept;
  }
  const result = {...next};
  for (const key of ["alias","original","arxiv","inputTitle","firstAuthor"]) {
    if (old[key]) result[key] = old[key];
  }
  if (old.source && old.source !== result.source && !result.second) result.second = old.source;
  if (old.note && !result.note && before === after) result.note = old.note;
  return result;
}
