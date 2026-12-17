import type { Paper, Workspace } from "./model";
import { originalAbstract } from "./summaryPreview";
import { readingChapters } from "./search";

export const shortName = (p:Paper) => p.atlas?.简称 || p.title;
export const category = (p:Paper) => p.category?.trim() || "未分类";
export const guideOrder = [44,50,116,281,74,283,120,243,200,54,89,37,241,165,181,129,45,10,39,55,83,257,286,110,65,75,134,249,41,16,8,9,5];
export const unique = (a:string[])=>[...new Set(a.filter(Boolean))];

export function metadata(p:Paper) {
  const row = p.atlas;
  const applied = Object.values(p.labelReviews ?? {}).map(r=>r.applied);
  const accepted = (field:string)=>applied.flatMap(a=>a[field]||[]).filter(t=>p.tags.includes(t));
  const sub = accepted("细分方向")[0] || (row && p.tags.includes(row.细分方向) ? row.细分方向 : "");
  const env = unique([...(row?.环境||"").split("/").map(t=>t.trim()).filter(t=>p.tags.includes(t)),
    ...accepted("研究环境"), ...p.tags.filter(t=>/^(移动端|桌面端|通用 GUI|网页|邻域研究|Android|iOS|Web|手机端|跨平台)$/i.test(t))]);
  return {sub, env, question:accepted("核心问题")[0] || row?.问题 || "", related:accepted("关联方向")};
}

export function searchText(p:Paper, ws:Workspace) {
  return [p.title,p.authors,p.year,p.category,...p.tags,p.abstract,p.aiSummary?.text,p.manualSummary,
    ...Object.values(p.atlas||{}),
    ...Object.values(p.readings||{}).flatMap(r=>[r.overview,r.abstract,r.analysis]),
    ...ws.notes.filter(n=>n.paperId===p.id).map(n=>n.body)].join("\n").toLowerCase();
}

// Preserve the handbook's distinctions. Only use a named reading section when
// no corresponding field was provided. A generated passage is never a PDF quote.
export function comparison(p:Paper, ws:Workspace) {
  const row = p.atlas;
  const hash = ws.reading[p.id]?.hash || p.files[0];
  const parts = [...readingChapters(p)].filter(r=>r.hash===hash && r.section==="analysis");
  const excerpt = (pattern:RegExp) => {
    const chapter = parts.find(c=>pattern.test(c.heading));
    return chapter ? "研读稿 · " + chapter.snippet.replace(/^#+[^\n]*\n?/,"").trim().slice(0,640) : "";
  };
  return {
    "研究主题":category(p),
    "研究问题":metadata(p).question || excerpt(/研究问题|关键问题|核心问题/),
    "概览与摘要": p.readings?.[hash]?.overview?.replace(/^# .*\n/,"").slice(0,350) ||
      p.manualSummary || p.aiSummary?.text || originalAbstract(p,ws),
    "研究背景":row?.背景解读 || excerpt(/背景|动机/),
    "技术方法":row?.方法 || excerpt(/方法|技术|流程|架构|算法/),
    "创新点":row?.创新点解读 || excerpt(/创新|贡献/),
    "实验条件":row?.实验条件 || excerpt(/实验条件|实验设置|实验设计/),
    "关键结果":row?.作者结果或注明的复算 || excerpt(/结果|实验|消融/),
    "局限性":row?.局限与解释 || excerpt(/局限|不足/),
    "实验设想":row?.["实验设想（待验证）"] || excerpt(/研究机会|研究启发|下一步/),
    "原文定位": [row?.原文定位,row?.核读范围].filter(Boolean).join(" · "),
    "分类与标签":p.tags.join(" · "),
    "个人记录":ws.notes.filter(n=>n.paperId===p.id && n.kind!=="bookmark")
      .map(n=>[n.source && "第 "+n.source.page+" 页",n.body||n.source?.quote].filter(Boolean).join(" · ")).join("\n\n"),
  };
}
export function exportAtlas(papers:Paper[], ws:Workspace) {
  const md = papers.map(p=>[
    "## " + shortName(p),p.atlas?.简称 && p.title,
    [p.year,p.authors,p.atlas?.原文入口].filter(Boolean).join(" · "),
    ...Object.entries(comparison(p,ws)).filter(([,text])=>text).map(([title,text])=>"### "+title+"\n\n"+text),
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
