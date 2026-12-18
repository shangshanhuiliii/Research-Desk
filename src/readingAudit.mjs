import { unified } from "unified";
import parse from "remark-parse";
import gfm from "remark-gfm";
import math from "remark-math";
import rehype from "remark-rehype";
import katex from "rehype-katex";
import { checkAnalysis } from "./analysisQuality.mjs";

// Keep the same plugins and options as Markdown.tsx. Count links only after
// math parsing, since an unclosed block can hide the rest of a document.
const renderer = unified().use(parse).use(gfm).use(math).use(rehype)
  .use(katex, { trust:false, strict:false, maxSize:20 });
const pageLink = /^(?:[^:#?]*\.pdf)?#page=(\d+)$/i;

function render(text) {
  const tree = renderer.runSync(renderer.parse(text));
  const links = [], lines = [], ignored = [];
  function walk(node) {
    if (node.tagName === "a") {
      const page = pageLink.exec(node.properties.href);
      if (page) links.push({page:+page[1], quote:String(node.properties.title || "").trim(), line:node.position?.start.line});
    }
    if (node.properties?.className?.includes("katex-error")) lines.push(node.position?.start.line || 0);
    if (node.tagName === "code" && node.position)
      ignored.push([node.position.start.offset,node.position.end.offset]);
    node.children?.forEach(walk);
  }
  walk(tree);
  const unmatched = [];
  const byLine = new Map();
  for (const link of links) byLine.set(link.line,(byLine.get(link.line)||0)+1);
  for (const m of text.matchAll(/\]\((?:[^\n():#?]*\.pdf)?#page=\d+/gi)) {
    if (ignored.some(([a,b])=>m.index>=a && m.index<b)) continue;
    const line = text.slice(0,m.index).split("\n").length;
    if (byLine.get(line)) byLine.set(line,byLine.get(line)-1);
    else unmatched.push(line);
  }
  return {links, lines, unmatched, ignored};
}

// Only propose mechanical repairs. Never rewrite prose, page numbers or a
// quote to force a match. Raw model answers are not passed through this step.
export function repairMarkup(text) {
  const before=render(text);
  if (!before.lines.length && !before.unmatched.length) return text;
  // Keep source code examples and inline code completely intact.
  if (before.ignored.length) return text;
  const fixed=text.replace(/^\$\$([^\n$][^\n$]*\r?\n[^\n$]+)\$\$[ \t]*\r?$/gm, (_,expr)=>"$$\n"+expr+"\n$$")
    .replace(/(^|[\s，。；])((?:https?:\/\/)[\w./:%?&=#~-]+)(?=[，。；][^\s]*\[[^\n\]]+\]\(#page=)/gm, "$1<$2>")
    .replace(/(\]\(#page=\d+ +"[^"\n()]+)\)(?=\s*(?:[；，。]|$|\[))/gm,'$1")')
    .replace(/\$((?:\\\$|[^$\n])+)\$/g,(whole,expr)=>expr.includes("\\$")?
      "$"+expr.replace(/\\\$(?=\d)/g,"\\text{USD }")+"$":whole);
  if (fixed===text) return text;
  const after=render(fixed);
  return !after.unmatched.length && !after.lines.length && after.links.length>=before.links.length ? fixed : text;
}

const fold = s => s.normalize("NFKC").toLowerCase().replace(/\s+/gu,"");
const loose = s => s.replace(/[^\p{L}\p{N}]/gu,"");
function pageIndex(text) {
  const strict = fold(text);
  const joined = fold(text.replace(/[-‐\u00ad][ \t]*\n[ \t]*/gu,""));
  return {strict,joined,soft:loose(strict)};
}

export function auditReading(docs, pages, title="") {
  const result = {issues:[], format:[], refs:[], links:0, quotes:0, matched:0, loose:0, repeated:0};
  if (!docs.analysis.trim()) {
    result.issues.push("未找到论文解析正文");
    return result;
  }
  if (!docs.overview.trim()) result.issues.push("缺少论文概览");
  if (!docs.raw?.trim()) result.issues.push("未保存模型原始回答");
  const issue = checkAnalysis(docs.raw || "## 论文概览\n"+docs.overview+"\n## 论文解析\n"+docs.analysis,
    {firstPage:pages[0],title});
  if (issue) result.issues.push(issue.reason);
  const indexed=pages.map(pageIndex);
  const available=indexed.some(p=>p.soft);
  if (!available) result.issues.push("没有可搜索的 PDF 正文，无法核实短引");
  for (const part of ["abstract","overview","analysis"]) {
    const {links,lines,unmatched}=render(docs[part]);
    if (lines.length) result.format.push(part+".md　公式渲染错误 "+lines.length+" 处"+(lines[0]?"，第 "+lines[0]+" 行":""));
    if (unmatched.length) result.format.push(part+".md　第 "+[...new Set(unmatched)].slice(0,5).join("、")+" 行等有 "+unmatched.length+" 个页码标记未显示");
    result.links+=links.length;
    for (const link of links) {
      const {page,quote}=link;
      const target=indexed[page-1];
      if (quote) result.quotes++;
      if (!target) {result.refs.push({...link,part,why:"页码超出范围",other:[]}); continue;}
      if (!quote || !available) continue;
      const q=fold(quote), soft=loose(q);
      const exact=target.strict.includes(q)?target.strict:target.joined;
      if (exact.includes(q)) {
        result.matched++;
        if (exact.indexOf(q)!==exact.lastIndexOf(q)) result.repeated++;
      } else if (soft && target.soft.includes(soft)) {
        result.matched++; result.loose++;
      } else {
        const other=indexed.flatMap((p,i)=>p.strict.includes(q)||p.joined.includes(q)||(soft&&p.soft.includes(soft))?[i+1]:[]);
        result.refs.push({...link,part,why:other.length?"短引在别页":"未连续匹配",other});
      }
    }
  }
  return result;
}
