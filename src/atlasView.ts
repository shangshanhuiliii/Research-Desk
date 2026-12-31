import type { Paper, Workspace } from "./model";
import { directionCatalog, directionName } from "./directions";
import { seedDirections } from "./directionRules.mjs";
import { originalAbstract } from "./summaryPreview";
import { readingChapters, titles } from "./search";
import { atlasLabels, labelFields } from "./atlasLabels";

export const shortName = (p:Paper) => p.atlas?.简称 || p.title;
export const guideOrder = [44,50,116,281,74,283,120,243,200,54,89,37,241,165,181,129,45,10,39,55,83,257,286,110,65,75,134,249,41,16,8,9,5];
export const unique = (a:string[])=>[...new Set(a.filter(Boolean))];

// Comparison cells and cards display plain text. Keep page labels without
// printing Markdown navigation targets or the literal quote in a link title.
function plain(value:string) {
  return value.replace(/\[([^\]\n]+)\]\(#page=\d+(?:\s+"(?:\\.|[^"\n])*")?\)/g,"$1")
    .replace(/\*\*|__/g,"").trim();
}
function overviewQuestion(overview="") {
  const lead = plain(overview.replace(/^#+[^\n]*\n?/,"")).split("\n")[0];
  return lead.match(/^(?:.{0,18}(?:研究的是|核心问题|研究问题)[：:]\s*)?([^。！？!?]{4,180}[？?])/)?.[1] || "";
}

export function atlasHash(p:Paper, ws:Workspace) {
  return p.files.find(h=>h===ws.reading[p.id]?.hash) || p.atlas?.SHA256 || p.files[0];
}

export function metadata(p:Paper, hash=p.atlas?.SHA256 || p.files[0], catalog=seedDirections, override?:string) {
  const row = hash === (p.atlas?.SHA256 || p.files[0]) ? p.atlas : undefined;
  const labels = atlasLabels(p,hash,catalog);
  const fields = labels.fields;
  labels.primary=override?.trim() || directionName(labels.primary,catalog);
  if (override?.trim()) labels.preview=false;
  fields.主类=labels.primary==="未分类" ? [] : [labels.primary];
  if(labels.suggested.主类)labels.suggested.主类=labels.suggested.主类.map(v=>directionName(v,catalog));
  // A list of variables is useful for filtering but should not hide a full research question.
  const questions = fields.核心问题;
  const question = questions.find(t=>/[？?]$/.test(t)) || row?.问题 ||
    overviewQuestion(p.readings?.[hash]?.overview) || questions.join("、");
  return {hash,labels,sub:fields.细分方向,env:fields.研究环境,question,related:fields.关联方向};
}

export function libraryClassifications(ws:Workspace, overrides?:Record<string,string>) {
  const catalog=directionCatalog(ws);
  return new Map(ws.papers.map(p=>[p.id,metadata(p,atlasHash(p,ws),catalog,overrides?.[p.id]).labels]));
}

export function searchText(p:Paper, ws:Workspace) {
  return [titles(p),p.authors,p.year,p.category,...p.tags,p.abstract,p.aiSummary?.text,p.manualSummary,
    ...p.files.map(h=>ws.files[h]?.arxiv && "arXiv:"+ws.files[h].arxiv),
    ...Object.values(p.atlas||{}),
    ...Object.values(p.readings||{}).flatMap(r=>[r.overview,r.abstract,r.analysis]),
    ...ws.notes.filter(n=>n.paperId===p.id).map(n=>n.body)].join("\n").toLowerCase();
}

// Extract only text present in the selected reading. A suggestion for a future
// experiment (including its subheadings) is never a result of the paper.
export function readingComparison(p:Paper, hash:string) {
  const sections = [...readingChapters({...p,files:[hash]})].filter(c=>c.section==="analysis");
  const extras = sections.findIndex(c=>/分类建议|标签建议|双模型复核/.test(c.heading));
  if (extras>=0) sections.splice(extras);
  const end = sections.findIndex(c=>/研究机会|研究启发|潜在选题|研究设想|选题建议/.test(c.heading));
  const chapters = (end<0 ? sections : sections.slice(0,end)).map(c=>({
    title:c.heading, text:plain(c.snippet.replace(/^#+[^\n]*\n?/,"")),
  })).filter(c=>c.text);
  const section = (re:RegExp)=>chapters.find(c=>re.test(c.title))?.text || "";
  const paragraphs = chapters.flatMap(c=>c.text.split(/\n\s*\n/)).filter(t=>!/^(?:[|#]|~~~|\x60{3}|\$\$)/.test(t));
  const paragraph = (re:RegExp)=>paragraphs.find(t=>re.test(t)) || "";
  const clause = (re:RegExp)=>paragraph(re).match(re)?.[0] || "";
  const first = (s:string)=>s.split(/\n\s*\n/)[0];
  const quote = (s:string)=>{
    if (!s) return "";
    const limit = s.lastIndexOf("\n\n",640);
    return "研读稿 · " + (s.length>640 ? s.slice(0,limit>0 ? limit : 640)+"…" : s);
  };

  // Older free-form drafts often put protocol, table and commentary together.
  const experiment = section(/主实验|对照设计|实验设计|实验设置|消融实验/);
  const results = experiment.split(/\n\s*\n/).find(t=>/^\|[^\n]*(?:成功|得分|指标|准确|性能|结果)/.test(t));
  const ideas = end<0 ? "" : sections.slice(end).map(c=>c.snippet).join("\n\n");
  const questions = Array.from(plain(ideas).matchAll(/^(?:#{4,6}|\d+[.、])\s+([^？?\n]{4,160}[？?])/gm),m=>m[1]);
  const overview = p.readings?.[hash]?.overview || "";
  const pages = unique(Array.from(overview.matchAll(/\[([^\]\n]+)\]\(#page=(\d+)\b/g),m=>m[1]));
  return {
    question:quote(section(/研究问题|关键问题|核心问题/) || paragraph(/^.{0,40}(?:研究问题|核心问题)[：:]/)),
    background:quote(section(/背景|动机|相关工作/) || paragraph(/^.{0,16}(?:相关工作|最接近的工作)/)),
    method:quote(section(/方法|技术(?:路线|细节|机制|方案)|流程|架构|算法|如何(?:进入|参与|进行)(?:训练|推理)/)),
    contribution:quote(section(/创新|贡献/) || clause(/本文(?:新增的证据|的贡献|的创新).*/)),
    setup:quote(first(section(/实验条件|实验设置|实验设计|对照设计|评测协议/) || paragraph(/^训练(?:集|单位|使用)/))),
    results:quote(section(/关键结果|实验结果|主要结果|主要发现|消融结果/) || results || section(/结果|主实验|消融实验/)),
    limits:quote(section(/局限|不足/) || clause(/作者.{0,10}(?:局限|边界).*/) || section(/证据边界|适用边界/)),
    ideas:quote(questions.join("\n") || plain(ideas.replace(/^#+[^\n]*\n?/,""))),
    location:pages.length ? "概览引用 · "+pages.join("；") : "",
  };
}

export function comparison(p:Paper, ws:Workspace, override?:string) {
  const hash = atlasHash(p,ws);
  const main = hash === (p.atlas?.SHA256 || p.files[0]);
  const row = main ? p.atlas : undefined;
  const draft = readingComparison(p,hash);
  const {labels,question} = metadata(p,hash,directionCatalog(ws),override);
  const summary = plain(p.readings?.[hash]?.overview?.replace(/^# .*\n/,"") || "");
  return {
    "研究方向":labels.primary+(labels.preview?"（AI 待审）":""),
    "研究问题":question || draft.question,
    "概览与摘要": summary.slice(0,350) || (main && (p.manualSummary || p.aiSummary?.text)) ||
      originalAbstract({...p,files:[hash],abstract:main?p.abstract:""},ws),
    "研究背景":row?.背景解读 || draft.background,
    "技术方法":row?.方法 || draft.method,
    "创新点":row?.创新点解读 || draft.contribution,
    "实验条件":row?.实验条件 || draft.setup,
    "关键结果":row?.作者结果或注明的复算 || draft.results,
    "局限性":row?.局限与解释 || draft.limits,
    "实验设想":row?.["实验设想（待验证）"] || draft.ideas,
    "原文定位": [row?.原文定位,row?.核读范围].filter(Boolean).join(" · ") || draft.location,
    "分类与标签":p.tags.join(" · "),
    "AI 分类建议（待审）":labelFields.filter(k=>labels.suggested[k]?.length)
      .map(k=>(k==="细分方向"?"研究主题":k)+" · "+labels.suggested[k]!.join(k==="关联方向"?"；":"、")).join("\n"),
    "个人记录":ws.notes.filter(n=>n.paperId===p.id && n.kind!=="bookmark" && (!n.source || n.source.hash===hash))
      .map(n=>[n.source && "第 "+n.source.page+" 页",n.body||n.source?.quote].filter(Boolean).join(" · ")).join("\n\n"),
  };
}
export function exportAtlas(papers:Paper[], ws:Workspace, overrides?:Record<string,string>) {
  const md = papers.map(p=>[
    "## " + shortName(p),p.atlas?.简称 && p.title,
    [p.year,p.authors,p.atlas?.原文入口].filter(Boolean).join(" · "),
    ...Object.entries(comparison(p,ws,overrides?.[p.id])).filter(([,text])=>text).map(([title,text])=>"### "+title+"\n\n"+text),
  ].filter(Boolean).join("\n\n")).join("\n\n---\n\n");
  const link = document.createElement("a");
  link.href=URL.createObjectURL(new Blob(["# GUI Atlas · 文献笔记\n\n"+md],{type:"text/markdown;charset=utf-8"}));
  link.download="GUI-Atlas-"+papers.length+"篇.md";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),3000);
}

export async function restoreAtlasNotes(file:File, change:import("./model").Change) {
  const backup=JSON.parse(await file.text());
  if(!Array.isArray(backup?.saved) || !backup.notes || typeof backup.notes!=="object" || Array.isArray(backup.notes))
    throw Error("请选择原版 GUI Atlas 导出的 JSON 备份。");
  const number=(v:unknown)=>String(v).padStart(3,"0");
  const saved=new Set(backup.saved.map(number));
  const compared=Array.isArray(backup.compare) ? backup.compare.map(number) : [];
  let stars=0,notes=0;
  await change(d=>{
    const ids=new Map(d.papers.filter(p=>p.atlas?.编号).map(p=>[p.atlas!.编号,p.id]));
    if (!ids.size) throw Error("请先切换到含原手册编号的 Atlas 库。");
    for (const p of d.papers) {
      const k=p.atlas?.编号;
      if(!k) continue;
      if (saved.has(k) && !p.favorite) {p.favorite=true;stars++}
      const text=backup.notes[k] ?? backup.notes[String(Number(k))];
      if (typeof text==="string" && text.trim() && !d.notes.some(n=>n.paperId===p.id && n.body===text)) {
        d.notes.unshift({id:crypto.randomUUID(),kind:"note",paperId:p.id,body:text,updated:Date.now()});
        notes++;
      }
    }
    d.atlasCompare=unique([...(d.atlasCompare??[]),...compared.map((key:string)=>ids.get(key)||"")]).slice(0,4);
  });
  return "已合并 "+stars+" 条收藏和 "+notes+" 条笔记。";
}
