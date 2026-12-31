import { labelLines } from "../src/directionRules.mjs";

// Extract only source text. Keep empty dimensions empty rather than infer a result.
function clean(value) {
  return value.replace(/!\[[^\]]*\]\([^)]*\)/g,"").replace(/\[([^\]]+)\]\([^)]*\)/g,"$1")
    .replace(/\*\*|__|\x60|\\+$/g,"").replace(/^(?:[-*>•]\s*|\d+[.)、]\s*)/u,"")
    .replace(/^(?:一句话(?:概述|概括)?|问题与答案)[：:]\s*/,"").replace(/\s+/g," ").trim();
}
function sections(doc) {
  const rows = [];
  let section="", fence="";
  for (const line of doc.text.split(/\r?\n/)) {
    const raw = line.trim();
    const marker = /^(\x60{3,}|~{3,})/.exec(raw)?.[1];
    if (marker) { fence = fence && marker.startsWith(fence) ? "" : fence || marker; continue; }
    if (fence || !raw || raw.startsWith("|")) continue;
    const h = raw.match(/^#{1,6}\s+(.+)/u) ||
      raw.match(/^(?:[📌🧠💡📊🔬🎯⚙️💬🔍💭📝✨🏆✅]+\s*)?(?:\*\*)?(研究背景|核心思路|技术方法|方法介绍|实验结果|主要贡献|研究问题|局限性|总结|潜在研究机会)(?:\*\*)?[：:]?\s*$/u);
    if (h) {
      section = clean(h[1]);
      if (/[？?]$/.test(section)) rows.push({doc,section,text:section});
      continue;
    }
    if (/^(?:分类|标签)建议/.test(section)) continue;
    for (const sentence of raw.split(/(?<=[。！？])|(?<=[.!?])\s+(?=[A-Z])/u)) {
      const text=clean(sentence);
      if (text.length < 8 || /^(?:无法读取|不适用|暂无|https?:|!\[)/.test(text)) continue;
      const pages=[...sentence.matchAll(/#page=(\d+)|第\s*(\d+)\s*页/g)].map(m=>Number(m[1]||m[2]));
      rows.push({doc,section,text,...(pages.length && new Set(pages).size===1 ? {page:pages[0]} : {})});
    }
  }
  return rows;
}

const rules = {
  problem:[/问题|定位|背景/,/能否|如何|为什么|目标|要解决|旨在|[?？]$/],
  results:[/实验结果|主结果|实验重建|关键比较|比较|实验证据|结果|总结/,/\d(?:[\d.]*\s*[%％]|[\d.]*\s*(?:个)?百分点)|提高了|提升了|下降了|优于|(?:\b(?:F1|BLEU(?:-\d+)?|ROUGE(?:-[\w]+)?|[A-Z]+@[\d]+|score)\b|得分|分数|指标|成功率|准确率)\s*从\s*\d+(?:\.\d+)?\s*(?:升|降|提高|提升|上升|下降|降低|增长|减少)(?:至|到)\s*\d/i],
  method:[/技术|方法|机制|思路|构造|框架|基准设计/,/提出|采用|设计|引入|通过|利用|构建|构造|实现/],
  limitations:[/边界|局限|不足|证据|失败|讨论|限制|反思/,/不能|无法|尚未|局限|缺少|不足以|未能|未验证|不代表|受限|缺乏|没有|只在|未报告/],
  motivation:[/背景|定位|问题|动机|引言/,/现有|困难|瓶颈|难以|成本|挑战|导致|仍然|往往|然而|容易|通常/],
  mechanism:[/技术|机制|思路|方法|原理|训练/,/首先|具体|分为|通过|输入|输出|模块|训练|策略|步骤/],
  environment:[/实验|基准|评测|数据|环境/,/数据集|平台|评测|基准|环境|benchmark|dataset/i],
  opportunity:[/潜在研究机会|未解决|未来|展望|[?？]$/,/能否|如何|值得|进一步|尚待|未来|[?？]$/],
};

export function makeCard(copy,materials) {
  const {id,libraryId,paperId,hash,title,authors,year,category,browserId} = copy;
  const fields={}, used=new Set();
  function put(key,row) {
    if (!row || fields[key] || used.has(row.text)) return;
    const {doc,section,text,page}=row;
    const chars=Array.from(text);
    const cap=key==="results" ? 124 : 88;
    fields[key]={text:chars.length>cap ? chars.slice(0,cap).join("")+"…" : text,
      source:doc.source,locator:doc.locator,section,...(page ? {page} : {})};
    used.add(text);
  }
  const docs = materials.filter(m=>m.text?.trim() && ["analysis","overview","guide","abstract","value","classify","digest"].includes(m.source));
  for (const doc of docs.filter(d=>["analysis","classify","digest"].includes(d.source))) {
    const labels = new Map(labelLines(doc.text));
    for (const [key,name] of [["problem","核心问题"],["mechanism","技术机制"],["environment","研究环境"]]) {
      const text = clean(labels.get(name)||"");
      if (text && !/^(?:暂无|无|不适用|无依据|未提及|无法读取|未知|N\/A)[。.]?$/i.test(text))
        put(key,{doc,section:"分类建议 · "+name,text});
    }
  }
  const rows = docs.flatMap(sections);
  for (const [key,[heading,phrase]] of Object.entries(rules)) {
    if (fields[key]) continue;
    let best=null, score=0;
    for (const row of rows) {
      const {section,text,doc}=row;
      if (used.has(text) || /^(?:论文身份|文献身份|论文信息)/.test(section)) continue;
      const titleHit=heading.test(section), contentHit=phrase.test(text);
      // A one-sentence overview may contain a score only. Keep it for the results field.
      if (key==="problem" && !titleHit && !contentHit && rules.results[1].test(text)) continue;
      if (key==="opportunity" && (!(titleHit && contentHit) || /以下|下述|查新|仅为|后续均/.test(text))) continue;
      if (key==="results" && /图表解读|研究机会|^[\[(]?表\s*\d/.test(section)) continue;
      if (key!=="opportunity" && /潜在研究机会|未来工作|[?？]$/.test(section)) continue;
      if (key==="limitations" && !contentHit && !/局限|限制/.test(section)) continue;
      if (key==="results" && !contentHit && !/实验结果|主结果/.test(section)) continue;
      if (key==="motivation" && !contentHit && !/背景|动机/.test(section)) continue;
      if (!titleHit && !contentHit && !(key==="problem" && doc.source==="overview")) continue;
      if (doc.source==="abstract" && !contentHit) continue;
      const n = (titleHit?7:0)+(contentHit?5:0)+(doc.source==="overview" && ["results","problem"].includes(key)?9:0)
        +(doc.source==="analysis"?2:0)+(text.length<=95?1:0)-(text.length<15?2:0);
      let weight=n;
      if (key==="opportunity" && text===section && /[?？]$/.test(text)) weight+=16;
      if (key==="results") {
        if (/提高|提升|下降|降低|成功率|优于|准确率|达[到成]|百分点|相比|相差|对照|从.{1,28}(?:到|至)/.test(text)) weight+=8;
        if (/(\d+(?:\.\d+)?\s*[%％]).*\d+(?:\.\d+)?\s*[%％]/.test(text)) weight+=6;
        if (/占比|比例|数据集构成|所占/.test(text)) weight-=4;
      }
      if (key==="method" && /提出|设计|构建|采用|框架|核心|方案|机制/.test(text)) weight+=4;
      if (key==="method" && doc.source==="overview" && !/\d[%％]/.test(text) && contentHit) weight+=6;
      if (text.length>130) weight-=3;
      if (weight>score) {score=weight;best=row;}
    }
    put(key,best);
  }
  return {id,libraryId,paperId,hash,title,authors,year,category,browserId,analysisProfile:copy.analysisProfile,
    titleZh:copy.titleZh,titleAliases:copy.titleAliases,
    tags:copy.tags || [],suggestedTags:copy.suggestedTags || [],categorySuggested:!!copy.categorySuggested,
    sources:[...new Set(docs.map(d=>d.source))],fields};
}
