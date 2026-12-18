// Use PDF text only. PDF.js sometimes joins a graph or a new column to
// the last sentence of a paragraph without marking the line break.
const heading = /^(?:a\s*b\s*s\s*t\s*r\s*a\s*c\s*t\b\.?|摘\s*要)(?:\s*[:：—–|\-]\s*|\s+|$)/i;
const introduction = /^(?:[1I一][.、)]?\s*)?(?:i\s*n\s*t\s*r\s*o\s*d\s*u\s*c\s*t\s*i\s*o\s*n\b|引言|绪论)/i;
const section = /^(?:key[ -]?words?\b|index\s+terms\b|关键词|关键字|CCS\s+Concepts\b|ACM\s+Reference\s+Format\b)/i;
const decoration = /^(?:[§#●•]?\s*(?:correspondence|project(?:\s+page)?|date|author e-?mails?|code(?:\s*&\s*model)?|github|page|data\s*&\s*model)\s*[:：—§]|project page\s+§|(?:figure|fig\.?|table)\s*\d+\s*[:.|]|(?:https?:\/\/)?arxiv\.org\/abs\/|[A-Za-z][^\n]{1,60}\((?:SR|%|Accuracy)\)$|(?:[\d.%+−–-]+\s+){5,}[\d.%+−–-]+$)/i;
const foot = /^(?:[∗*†‡]\s*(?:correspond|equal|these authors|work\b)|permission to make\b|preprint\.\s*|©|(?:\d+\s*)?arxiv\s*:)/i;
const control = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/;
const ends = /(?:[.?!。！？]["'’”）)\]]?(?:\s+\d{1,2})?|https?:\s*\/\/\S+|[§])$/;
const boundary = text => introduction.test(text) || section.test(text) || decoration.test(text) || foot.test(text);

function linesOf(items) {
  const lines = [];
  let line;
  for (const item of items) {
    if (!("str" in item)) continue;
    const x = item.transform[4], y = item.transform[5];
    if (item.str.trim()) {
      if (!line || Math.abs(line.y - y) > Math.max(6, line.size * 0.85)) {
        line = {x, y, size: item.height, text: ""};
        lines.push(line);
      }
      line.size = Math.max(line.size, item.height);
      line.text += (line.text ? " " : "") + item.str.trim();
    }
    if (item.hasEOL) line = undefined;
  }
  return lines;
}

// A few front pages use an unlabelled, inset summary between the author
// block and Introduction. Require layout, prose and an independent end
// cue; a block of text at the top of a regular page is not enough.
function frontSummary(lines) {
  for (let i = 2; i < Math.min(22, lines.length - 5); i++) {
    const a = lines[i];
    const before = lines.slice(0,i);
    if (before.some(l => introduction.test(l.text) || heading.test(l.text))) break;
    if (!before.slice(0,4).some(l => l.size > a.size * 1.44) ||
        !before.some(l => l.size < a.size * 1.44 && /@|\bUniversity\b|\b[A-Z]\w+ [A-Z]\w+/.test(l.text)) ||
        before.at(-1).y - a.y < a.size * 1.75 ||
        !/^[A-Z]/.test(a.text) || a.text.length < 40) continue;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j], last = lines[j - 1];
      const gap = last.y - line.y;
      if (boundary(line.text) || gap > 2.4*a.size || gap < 0) {
        if (j-i >= 6 && ends.test(last.text) && (boundary(line.text) || gap > a.size*5)) {
          const block = lines.slice(i,j).map(l=>l.text).join("\n");
          if (block.length >= 400 && /[.?!]\s+[A-Z]/.test(block) && !/@\w+\.\w+/.test(block)) return block;
        }
        break;
      }
      if (Math.abs(a.x - line.x) > 20 || Math.abs(a.size - line.size) > 2) break;
    }
  }
  return "";
}

// Layout hints are for abstract detection only, never the PDF text index
// used by search and citation matching.
export function abstractPage(items) {
  const lines = linesOf(items);
  if (!lines.some(line => heading.test(line.text))) {
    const summary = frontSummary(lines);
    if (summary) return "Abstract\n"+summary;
  }
  const output = [];
  let skip = false;
  for (let i = 0; i < lines.length; i++) {
    const {text,y,size} = lines[i];
    const last = lines[i-1];
    const gap = last ? last.y-y : 0;
    if (i === 0 && /^\d+\s+.*\bet al\./i.test(text)) continue;
    if (gap < -35) skip = false; // next column
    const affiliation = size < 9.5 && /^1\b.*\b(?:university|institute|laboratory)\b/i.test(text);
    if (y < 250 && (foot.test(text) || affiliation || (/^[∗*†‡]/.test(text) && size < 9))) skip = true;
    if (/^arxiv\s*:/i.test(text) || skip || (/^\d{1,3}$/.test(text) && y < 90)) continue;
    if (last && ends.test(last.text) && (gap < -35 || gap > 2.25*last.size ||
        size < last.size*0.72 || (gap > size*1.75 && text.length < 30))) output.push("");
    output.push(text);
  }
  return output.join("\n");
}

function paragraph(lines) {
  return lines.join("\n")
    .replace(/\b(cross|task|real|long|high|low|non|end|in|out|off|on|user|model|data|rule|open|zero|few|one|language|human|tool|screen|self)-\s*\n\s*/gi, "$1-")
    .replace(/(\p{L})-\s*\n\s*(\p{Ll})/gu, "$1$2")
    .replace(/(\p{L})-\s*\n\s*(?=[\p{Lu}\d])/gu, "$1-")
    .replace(/\s+/g, " ").replace(/\s+([,.;:!?])/g, "$1")
    .replace(/(https?):\s*\/\//g, "$1://")
    .replace(/(https?:\/\/[^\s]*[./])\s+([\w-]+\/|[\w-]+[./]?(\s*$))/g, "$1$2")
    .replace(/([.?!])\s+\d{1,2}$/,"$1").trim();
}

export function extractAbstract(pages) {
  const first = pages.slice(0,3);
  for (let p = 0; p < first.length; p++) {
    const rows = first[p].split(/\r?\n/).map(t=>t.trim());
    const i = rows.findIndex(row => heading.test(row));
    if (i<0) continue;
    const block = [];
    const inline = rows[i].replace(heading,"");
    if (inline) block.push(inline);
    const tail = rows.slice(i+1);
    // Only cross a physical page if a sentence visibly continues and
    // there's a section boundary early on the following page.
    const next = first[p+1]?.trim().split(/\r?\n/).map(t=>t.trim()) || [];
    if (next.length && /^\p{Ll}/u.test(next[0]) && next.slice(0,32).some(boundary))
      tail.push("", ...next);
    for (const text of tail) {
      if (!text) {
        if (block.length>=4 && ends.test(block.at(-1))) break;
        continue;
      }
      if (boundary(text) || control.test(text)) break;
      const chunks = text.split(/\s+(?=1\.?\s+I\s*ntroduction\b|Keywords?[ \t]*[:：]|Index Terms[ \t]*[—–:-]|关键词[ \t]*[:：])/i);
      block.push(chunks[0]);
      if (chunks.length>1) break;
    }
    const result = paragraph(block);
    if (result.length >= 20 && ends.test(result) && !abstractIssue(result)) return result;
  }
  return "";
}

export function abstractIssue(original) {
  const s = original.trim();
  if (!s) return "缺少作者原文摘要";
  if (/^(?:Proceedings of\b|CCS Concepts\b|[-•]\s+[^\n]*\s->\s)/i.test(s)) return "元数据误作摘要";
  if (/\b[1I]\.?\s+I\s*NTRODUCTION\b/i.test(s)) return "混入引言";
  if (control.test(s)) return "含控制字符";
  if (/arxiv\s*:\s*\d{4}\.|[∗*†‡]\s*(?:correspond|equal|these authors|work\b)/i.test(s)) return "混入页脚或脚注";
  if (/[.!?] Figure \d+ [A-Z]|\(SR\)\s*\+\d| 1 [^.!?]{0,45}\bUniversity of\b| 1 [^.!?]{0,30}University(?:,| \d)/.test(s)) return "混入图表或单位信息";
  if (s.length>100 && !ends.test(s)) return "摘要可能截断或混入图表";
  return "";
}

export function inspectAbstract(markdown, pages) {
  const marker = /^##[ \t]+(?:摘要中译|中文摘要)(?:[ \t]*·[ \t]*AI[ \t]*翻译)?[ \t]*\r?$/m.exec(markdown);
  const prefix = markdown.slice(0,marker?.index).trim();
  const label = /^##[ \t]+作者摘要[ \t]*\r?\n/;
  const original = prefix.replace(label,"").trim();
  const issue = abstractIssue(original);
  // Offer edits only for a recognized generated document. Preserve the
  // translation's exact bytes and leave custom Markdown sections alone.
  const replacement = issue && marker && (!prefix || label.test(prefix)) &&
    !/^#/m.test(original) ? extractAbstract(pages) : "";
  return {issue,original,replacement,markdown: replacement
    ? "## 作者摘要\n\n" + replacement + "\n\n" + markdown.slice(marker.index)
    : markdown};
}
