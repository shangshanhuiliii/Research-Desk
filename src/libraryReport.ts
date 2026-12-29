import { withText } from "./pageText";
import type {Paper,Workspace} from "./model";
import type {Evidence} from "./assistantEngine";
import type {Turn} from "./assistantData";
import {atlasHash,metadata,readingComparison,unique} from "./atlasView";
import {directionCatalog} from "./directions";
import {canonical} from "./atlasLabels";
import {diskPaperId,listLocalPdfs} from "./localFiles";
import {readReading,type ReadingDocs} from "./readingFiles";
import {originalAbstract} from "./summaryPreview";
import {checkAnalysis} from "./analysisQuality.mjs";
import {privateBody,guideMeta,loadLinkedIdeas,sourceNames,type KnowledgeSources} from "./noteSources";

export type ReportPlan={title:string;scope:string;keywords:string[];fullReading?:boolean;sources:KnowledgeSources};
const facets:Record<string,RegExp>={
  "澄清与接管":/澄清|求助|接管|控制权交接|用户中断|介入时机|提问策略|主动提问|询问用户|请求确认|用户反馈|clarification|takeover/i,
  "偏好与个性化":/用户偏好|历史偏好|个性化|用户画像|个人偏好|个人上下文|用户历史|personalization/i,
  "授权与副作用":/越权|授权|权限|副作用|有害操作|有害动作|不可逆|附带损害|审批撤销|执行范围控制|authorization/i,
  "状态核验与恢复":/状态验证|终态|最终状态|目标状态|状态检查|状态核验|验证器|回读|误判|恢复|回退|重试|verification|recovery/i,
  "环境与迁移":/模拟器|仿真|跨应用|跨站点|跨网站|未见应用|应用迁移|同类应用|界面变化|界面改版|界面漂移|环境变化|环境漂移|模拟环境|真机迁移|simulator/i,
  "历史与记忆":/记忆|历史截图|历史轨迹|动作历史|历史观测|历史操作|历史屏幕|经验复用|上下文压缩|memory/i,
  "规划与依赖":/规划|子目标|任务分解|任务拆解|子任务依赖|跨任务依赖|任务依赖|planning/i,
  "界面定位":/元素定位|视觉定位|坐标预测|点击定位|控件定位|点击坐标|目标定位|grounding/i,
  "工具与接口":/工具调用|工具选择|工具路由|工具使用|命令行|\b(cli|api|mcp)\b/i,
  "成本与预算":/推理成本|时间成本|交互成本|调用成本|输入成本|提问成本|标注成本|训练成本|预算|词元|时延|延迟|耗时|token/i,
  "训练信号":/奖励|强化学习|信用分配|监督微调|策略优化|GRPO|\bPPO\b|DPO|reward/i,
};

// Keep user text and model prose out of the generated Markdown structure.
function plain(s:string){
  return s.replace(/\[([^\]\n]*)\]\([^\n]*?\)(?=\s|[。，、；）]|$)/g,"$1")
    .replace(/\[([^\]\n]*)\]\(#page=\d+[^)]*\)/g,"$1").replace(/^(?:研读稿 · |#+\s*)/gm,"")
    .replace(/[*\x60]|__/g,"").replace(/\s+/g," ").trim();
}
const esc=(s:string)=>s.replace(/\s+/g," ").replace(/[\\\x60*_[\]<>|$#~]/g,"\\$&").trim();
function excerpt(s:string,n=150) {
  const t=plain(s);
  if(t.length<=n)return esc(t);
  const short=t.slice(0,n);
  const end=Math.max(short.lastIndexOf("。"),short.lastIndexOf("？"));
  return esc(end>n*0.55?short.slice(0,end+1):short+"…");
}
function resultText(overview:string,results:string){
  const paragraphs=overview.split(/\n\s*\n/).map(plain);
  return paragraphs.find(p=>/\d\s*(?:%|％|个百分点|\/\d+|→|次|项|步)/.test(p)) || results || paragraphs[0] || "";
}
const norm=(s:string)=>s.normalize("NFKC").toLowerCase();
function hit(text:string,terms:string[]){
  const t=norm(text);
  const at=terms.map(k=>t.indexOf(k)).filter(v=>v>=0);
  if(!at.length)return "";
  const start=Math.max(0,Math.min(...at)-38);
  return (start?"…":"")+excerpt(text.slice(start),120);
}

// Keep descriptions of new experiments separate from results. Older readings have
// a "证据判断" section instead of an explicit list of limitations.
function studyDetails(markdown:string,terms:string[]){
  const body=markdown.split(/^#{1,4}\s*(?:分类建议|标签建议|双模型复核)/m)[0];
  const [study,ideas=""]=body.split(/^#{1,4}[ \t]+.*?(?:研究机会|潜在选题|研究设想|选题建议|研究启发).*$/m,2);
  const sections=study.split(/^#{1,4}[ \t]+/m).map(s=>{
    const [title,...rest]=s.split("\n");
    return {title,text:rest.join("\n").trim()};
  }).filter(s=>s.text && !/图表解读/.test(s.title));
  const audit=sections.filter(s=>/局限|边界|证据|因果|失败诊断|不足|外推|限制/.test(s.title));
  const caveat=/(?:未(?:能|必|提供|给出|验证|控制|报告|说明|公开|覆盖|排除)|不能|没有|无法|不等于|尚不|难以|不宜|未知|不足以|仍需|局限|不可比|混杂|受限于)/;
  const boundary=(list:typeof sections)=>list.flatMap(s=>plain(s.text).split(/(?<=[。！？])/))
    .find(t=>t.length>14 && !t.includes("|") && caveat.test(t))?.trim();
  const setup=sections.find(s=>/实验重建|实验协议|评价协议|评测设计|数据与评测|数据与协议/.test(s.title))?.text.split(/\n\s*\n/)[0];
  const experiments=ideas.split(/^#{2,6}[ \t]+/m).slice(1).map(block=>{
    const [heading,...lines]=block.trim().split("\n");
    const paragraphs=lines.join("\n").trim().split(/\n\s*\n/).map(plain).filter(Boolean);
    const sentences=paragraphs.flatMap(t=>t.split(/(?<=[。！？])/));
    const stop=sentences.find(t=>/停止|放弃|不再|暂缓|否定|不支持|不值得|搁置|不应继续|不成立/.test(t));
    const design=excerpt(paragraphs[0]||"",320);
    const criterion=excerpt(stop||"",185);
    return {title:excerpt(heading,110),design,stop:design.includes(criterion)?"":criterion,
      score:terms.reduce((n,k)=>n+(norm(heading).includes(k)?3:norm(block).includes(k)?1:0),0)};
  }).filter(e=>e.title&&e.design).sort((a,b)=>b.score-a.score);
  return {boundary:boundary(audit)||boundary(sections),setup,experiment:experiments[0],study};
}

type Ideas = Awaited<ReturnType<typeof loadLinkedIdeas>>;

// Only identify a companion with its original PDF edition after an attachment merge.
function companions(ws:Workspace,p:Paper,hash:string,sources:KnowledgeSources,ideas:Ideas){
  const guides:string[]=[],personal:string[]=[],links:string[]=[];
  if(sources.notes && p.files.length<=1 && p.manualSummary?.trim())personal.push("手写总结 · "+p.manualSummary);
  if(sources.guide||sources.notes)for(const note of ws.notes){
    if(note.paperId!==p.id||note.kind==="bookmark"||!note.body.trim())continue;
    const edition=note.source?.hash || /^md-([a-f0-9]{64})-/.exec(note.id)?.[1];
    if(edition && edition!==hash)continue;
    const guide=guideMeta(note);
    if(guide){
      if(sources.guide&&guide.text){
        guides.push(guide.author+" · "+guide.text);
        links.push("["+esc(guide.author)+" 原帖 "+guides.length+"]("+guide.url+")");
      }
    }
    if(sources.notes && privateBody(note)){
      personal.push((note.source?"第 "+note.source.page+" 页批注 · ":"")+privateBody(note));
    }
  }
  const linked=ideas.filter(i=>i.paperIds.includes(p.id)).map(i=>i.title+" · "+i.body);
  const extra=[
    {label:sourceNames.guide,text:guides.join("\n\n"),limit:1800},
    {label:"导读增强 · 未读全文",text:sources.analysis?p.briefs?.[hash]?.digest?.text||"":"",limit:900},
    {label:"研究价值分析 · 待核",text:sources.analysis?p.briefs?.[hash]?.value?.text||"":"",limit:780},
    {label:sourceNames.notes,text:personal.join("\n\n"),limit:850},
    {label:sourceNames.ideas,text:linked.join("\n\n"),limit:850},
  ].filter(m=>m.text);
  return {extra,links};
}

async function collect(ws:Workspace,library:string,p:Paper,n:number,terms:string[],files:Map<string,string>,
  plan:ReportPlan,ideas:Ideas){
  const {sources,fullReading}=plan;
  const hash=atlasHash(p,ws);
  const file=sources.pdf ? await withText(ws.files[hash],false) : ws.files[hash];
  const folder=await diskPaperId(p.id);
  const filename=files.get(folder+"/"+hash);
  const pdf=filename?"../"+folder+"/"+encodeURIComponent(filename).replaceAll("(","%28").replaceAll(")","%29"):"";
  const notes:string[]=[];
  let docs:ReadingDocs|undefined;
  if(hash && (sources.analysis||sources.abstract)){
    try {
      docs=await readReading(library,p.id,hash);
      if(docs.offline)notes.push(docs.revision?"服务离线，使用本机缓存":"服务离线，未找到缓存稿");
    } catch {notes.push("磁盘读取失败，未采用旧稿");}
    if(!docs?.offline && !docs?.revision && p.readings?.[hash]?.revision)notes.push("磁盘无现稿");
  }
  let analysis=sources.analysis?docs?.analysis.trim()||"":"",overview=sources.analysis?docs?.overview.trim()||"":"";
  const problem=(analysis||overview) && checkAnalysis("## 论文概览\n"+overview+"\n## 论文解析\n"+analysis);
  if(problem && problem.code!=="structure"){
    notes.push("解析异常，已排除解读");analysis="";overview="";
  }
  // Rebuild the per-edition view before extracting labels or matching keywords.
  // In particular, a disabled reading must not surface via a pending AI label.
  const title=sources.abstract?p.title:"文献 "+n;
  const paper:Paper={...p,title,files:hash?[hash]:[],abstract:sources.abstract&&p.files.length<=1?p.abstract:"",
    ...(!sources.analysis&&{atlas:undefined,briefs:undefined,category:undefined,labelReviews:undefined,tags:[]}),
    readings:docs?{[hash]:{overview,analysis,revision:docs.revision,abstract:sources.abstract?docs.abstract:""}}:{}};
  const abs=sources.abstract?originalAbstract(paper,ws):"";
  const {labels,question}=metadata(paper,hash,directionCatalog(ws));
  const fields=labels.fields;
  const draft=readingComparison(paper,hash);
  const detail=studyDetails(analysis,terms);
  const methods=fields.技术机制;
  const classified=new Set(Object.values(fields).flat().map(canonical));
  const topics=unique([...fields.细分方向,...paper.tags.map(canonical).filter(t=>!classified.has(t))]);
  const platforms=fields.评测平台;
  const {extra,links:guideLinks}=companions(ws,p,hash,sources,ideas);
  const section=analysis?"analysis":overview?"overview":sources.abstract&&docs?.abstract&&abs?"abstract":undefined;
  const ref="["+n+"](#source-"+n+")";
  const links=[pdf && "[PDF]("+pdf+")",section && !docs?.offline && "[研读稿](../"+folder+"/readings/"+hash+"/"+section+".md)",...guideLinks].filter(Boolean);
  const pageLink=(v:number)=>pdf?"[p."+v+"]("+pdf+"#page="+v+")":"p."+v;
  const references=unique(Array.from((overview+"\n"+analysis).matchAll(/\]\(#page=(\d+)\b/g),m=>m[1]))
    .filter(v=>+v>0 && +v<=(file?.pages||0)).slice(0,3).map(v=>pageLink(+v));
  const meta=sources.abstract?[title,p.authors,p.year].join("\n"):"";
  const labelsText=sources.analysis?unique([labels.primary,...topics,...methods,question,...fields.关联方向,
    ...fields.研究类型,...fields.核心问题,...platforms,...fields.研究环境]).join("\n"):"";
  const matches:string[]=[];
  const indexed=sources.pdf && file?.indexing==="ready" && file.texts.some(s=>s.trim());
  let pdfHit=false,page:number|undefined,pdfExtract="";
  if(terms.length){
    for(const [label,content] of [["题录",meta],["分类标签",labelsText],["摘要",abs],["研读稿",plain(overview+"\n"+analysis)],
      ...extra.map(m=>[m.label,m.text])]){
      const snippet=hit(content,terms);
      if(snippet)matches.push(label+" · "+snippet);
    }
  }
  if(indexed){
    if(terms.length)for(const [j,content] of file.texts.entries()){
      const snippet=hit(content,terms);
      if(snippet){
        page=j+1;pdfHit=true;pdfExtract=snippet;
        matches.push("PDF "+pageLink(page)+" · "+snippet);break;
      }
    }
    if(!page){
      const results=file.texts.findIndex(t=>/(?:\b(?:results and discussion|experimental results|main results)\b|主要结果|实验结果)/i.test(t));
      page=1+(results>=0?results:file.texts.findIndex(t=>t.trim()));
      pdfExtract=excerpt(file.texts[page-1],430);
    }
  }
  const rawTopics=[...topics,...methods,question||draft.question,sources.abstract?p.title:"",abs,
    ...extra.map(m=>m.text),pdfExtract].join("\n");
  const tracks=Object.keys(facets).filter(k=>facets[k].test(rawTopics));
  const kind=analysis?"深度解析":overview?"仅概览":extra[0]?.label||
    (page?sourceNames.pdf:abs?"仅摘要":sources.abstract?"仅题录":labelsText&&labelsText!=="未分类"?"分类标签":"缺少所选材料");
  const source:Evidence={paperId:p.id,title,kind,hash,section,page,revision:docs?.revision,text:question||kind};
  const finding=resultText(overview,draft.results);
  const boundary=detail.boundary || draft.limits;
  const method=methods.join("、") || draft.method;
  // Only allow explicitly named text fields into the outbound preview. Never
  // serialize a workspace, a paper object or the local Markdown file links.
  const field=(name:string,value:string,limit:number)=>{
    const t=plain(value);
    return t?name+"　"+(t.length<=limit?t:t.slice(0,limit)+"…"):"";
  };
  const card=[
    sources.abstract&&field("论文",title,350),sources.abstract&&field("作者",p.authors,160),sources.abstract&&field("年份",p.year||"",15),
    "材料　"+[kind,...notes].join(" · "),
    sources.analysis&&field("方向与主题"+(labels.preview?"（待审）":""),[labels.primary,...topics].join("、"),160),
    field("摘要",abs,450),
    field("研究问题",question||draft.question,200),
    field("方法",method,230),
    field("评测平台与环境",[...platforms,...fields.研究环境].join("、"),180),
    field("实验条件",draft.setup||detail.setup||"",260),
    field("已有研读稿概览",overview,650),
    field("结果线索",draft.results,420),
    field("证据边界线索",boundary,260),
    field("既有选题设想，待验证",detail.experiment?.title||draft.ideas,180),
    analysis&&!overview&&!draft.results&&field("解析节选",detail.study,720),
    ...extra.map(m=>field(m.label,m.text,m.limit)),
    ...matches.filter(t=>!t.startsWith("PDF ")),
    page&&"PDF 原文第 "+page+" 页节选　"+pdfExtract,
    fullReading&&analysis&&"附加研读稿正文（材料内的引用并非本次论文编号）\n"+analysis,
  ].filter(Boolean).join("\n");
  const extracts=extra.map(m=>[m.label,excerpt(m.text,320)]);
  if(page)extracts.push(["PDF 原文",pageLink(page)+" · "+pdfExtract]);
  const clue=extra[0]?extra[0].label+" · "+excerpt(extra[0].text,180):pdfExtract?"PDF 第 "+page+" 页 · "+pdfExtract:"";
  return {n,source,ref,links,references,tracks,topics,methods,platforms,notes,kind,indexed,pdfHit,matches,experiment:detail.experiment,card,
    extracts,clue,direction:labels.primary,pending:labels.preview,
    question:excerpt(question||draft.question||abs||detail.study,155),method:excerpt(method,120),
    setup:excerpt(draft.setup||detail.setup||[...platforms,...fields.研究环境].join("、"),170),
    result:excerpt(finding,225),limits:excerpt(boundary,180),ideas:detail.experiment?.title || excerpt(draft.ideas,150)};
}
type Row=Awaited<ReturnType<typeof collect>>;
function groups(rows:Row[],keys:(r:Row)=>string[]){
  const index=new Map<string,{key:string;items:Row[]}>();
  for(const r of rows){
    const seen=new Set<string>();
    for(const raw of keys(r)){
      const key=raw.trim(),id=norm(key);
      if(!id||seen.has(id))continue;
      seen.add(id);
      if(!index.has(id))index.set(id,{key,items:[]});
      index.get(id)!.items.push(r);
    }
  }
  return [...index.values()].sort((a,b)=>b.items.length-a.items.length || a.key.localeCompare(b.key,"zh"));
}
function refs(items:Row[],max=6){
  return items.slice(0,max).map(r=>r.ref).join(" ")+(items.length>max?" 等":"");
}
function reportText(rows:Row[],plan:ReportPlan,time:number){
  const out:string[]=[];
  const count=(fn:(r:Row)=>unknown)=>rows.filter(fn).length;
  const byDirection=groups(rows,r=>[r.direction]);
  const byTopic=groups(rows,r=>r.topics);
  const byTrack=groups(rows,r=>r.tracks);
  const byPlatform=groups(rows,r=>r.platforms);
  const byMethod=groups(rows,r=>r.methods);
  const recurring=(entries:typeof byTrack)=>entries.filter(g=>g.items.length>1);
  const recurringMethods=new Set(recurring(byMethod).map(g=>norm(g.key)));
  const read=count(r=>r.kind==="深度解析");
  const focus=rows.filter(r=>r.matches.length);
  const digest=(items:Row[],labels:(r:Row)=>string[])=>groups(items,labels).slice(0,3).map(g=>esc(g.key)+"（"+g.items.length+"）").join("、")||"—";
  const table=(headers:string[],data:string[][])=>{
    out.push("| "+headers.join(" | ")+" |","|"+headers.map(()=>"---").join("|")+"|",
      ...data.map(cells=>"| "+cells.map(c=>c||"—").join(" | ")+" |"),"");
  };
  out.push("# "+esc(plan.title),"",plan.scope+" · "+rows.length+" 篇 · "+new Date(time).toLocaleString("zh-CN")+" · 本地规则分析","",
    "> 按篇统计，采用 Atlas 当前附件版本。未调用模型，未重新验证论文结论。数字与页码需回查，线索不能证明创新性。","",
    "## 研究概览","",
    "覆盖 **"+rows.length+" 篇**，缺少所选材料 "+count(r=>r.kind==="缺少所选材料")+" 篇。各来源可以重叠。","",
    "取材范围 · "+[
      plan.sources.abstract&&"题名与摘要",
      plan.sources.analysis&&("AI 精读（深度解析 "+read+" 篇，仅概览 "+count(r=>r.kind==="仅概览")+" 篇，价值分析 "+count(r=>r.extracts.some(([name])=>name==="研究价值分析 · 待核"))+" 篇，待审核主类 "+count(r=>r.pending)+" 篇）"),
      ...(["guide","pdf","notes","ideas"] as const).map(k=>plan.sources[k]&&
        sourceNames[k]+" "+count(r=>r.extracts.some(([name])=>name===sourceNames[k]))+" 篇"),
    ].filter(Boolean).join("、")+"。导读、AI 精读和价值分析属于二手解读，个人记录和想法只作研究线索。","",
    plan.sources.analysis?"研究方向按人工分类优先、待审分类补充的顺序统计。收录最多的方向为 "+digest(rows,r=>[r.direction])+"。当前分布只描述所选文献。":"未选择精读与分类标签，方向和方法栏可能为空。","",
    "重复出现的技术机制 "+(digest(rows,r=>r.methods.filter(k=>recurringMethods.has(norm(k))))||"—")+"。共 "+recurring(byPlatform).length+" 个评测平台在多篇文献中出现。","",
    "从研读稿提取到结果或概览 "+count(r=>r.result)+" 篇、证据边界或限制表述 "+count(r=>r.limits)+" 篇、选题线索 "+count(r=>r.ideas)+" 篇。限制表述按章节和措辞识别，可能涉及对照工作。缺失项以空栏标出。","");
  if(plan.keywords.length){
    out.push("## 专题检索","", "任一词命中即列出，范围仍为全部入选文献。检索词为 "+plan.keywords.map(esc).join("、")+"。","",
      "共 "+focus.length+" 篇命中。每篇每种材料展示首个片段。"+(plan.sources.pdf?
        count(r=>r.indexed)+" 篇有可搜索的 PDF 索引，"+count(r=>r.pdfHit)+" 篇原文命中。PDF 文本可能含参考文献或识别误差。":""),"");
    for(let i=0;i<focus.length;i+=15){
      if(i)out.push("## 专题检索 · 续 "+(i/15+1),"");
      table(["来源","命中片段"],focus.slice(i,i+15).map(r=>[r.ref+" "+excerpt(r.source.title,52),r.matches.join(" ／ ")]));
    }
  }
  out.push("## 方向与技术路线","");
  table(["方向","篇数","常见主题（篇）","技术机制（篇）","示例"],byDirection.map(({key,items})=>[
    esc(key),String(items.length),digest(items,r=>r.topics),digest(items,r=>r.methods),refs(items,3)]));
  out.push("### 跨方向线索","","按所选材料中的词组匹配，允许交叉。合并同名主题和已知别名，不按语义猜测同义词。","");
  const clusters=[...byTrack,...recurring(byTopic).slice(0,10)];
  if(clusters.length)table(["线索或共同标签","篇数","分布（篇）","示例"],clusters.map(({key,items})=>[
    esc(key),String(items.length),digest(items,r=>[r.direction]),refs(items)]));
  else out.push("当前范围缺少可归组的线索，可补充描述同一问题的标签。","");
  const cross=byTrack.filter(g=>new Set(g.items.map(r=>r.direction)).size>1);
  for(const g of cross.slice(0,3)){
    const a=g.items[0],b=g.items.find(r=>r.direction!==a.direction)!;
    out.push("- "+esc(g.key)+" 同时出现在 "+esc(a.direction)+" "+a.ref+" 与 "+esc(b.direction)+" "+b.ref+"，可比较两者的任务定义。");
  }
  const checks:[string,RegExp,string][]=[
    ["因果归因",/消融|归因|因果|混杂|同时改变|同时变化|隔离|单独贡献/,"是否在同一底座和任务上仅改变一个因素？"],
    ["迁移范围",/外推|泛化|迁移|跨(?:域|平台|应用|环境)|分布外|未见/,"训练、调参与测试是否使用独立任务和环境？"],
    ["样本与统计",/置信|显著|样本|分母|方差|随机种子|重复运行/,"统计单位、重复次数与区间是否可比？"],
    ["成功判定",/误报|漏报|误判|裁判|判定|验证器|评审|评分/,"成功是否经独立状态或人工盲核？"],
    ["资源开销",/成本|开销|预算|耗时|延迟|时延|token|调用次数/i,"固定计算量和尝试次数后，差异是否仍在？"],
  ];
  const recurringChecks=checks.map(([key,pattern,prompt])=>({key,prompt,items:rows.filter(r=>pattern.test(r.limits))}))
    .filter(g=>g.items.length>1).sort((a,b)=>b.items.length-a.items.length);
  if(recurringChecks.length){
    out.push("","### 多篇论文共同涉及的复核问题","","只统计逐篇证据边界摘录中命中关键词的论文，一篇可以涉及多项。命中表示值得复核，不代表论文存在该缺陷。","");
    table(["复核主题","篇数","需要核对的问题","示例"],recurringChecks.map(g=>[g.key,String(g.items.length),g.prompt,refs(g.items,4)]));
  }
  out.push("","## 跨论文对照与待核分歧","",
    "优先对照关键词命中的文献，再按共同评测平台、技术机制和问题线索选取不同论文。展示最多六组。共享标签不代表实验可比，不能据此直接判定结论冲突。","");
  const candidates=[...recurring(byPlatform),...recurring(byMethod),...recurring(byTrack),...recurring(byTopic)];
  const seen=new Set<string>(),pairs:{key:string;a:Row;b:Row}[]=[];
  const priority=(r:Row)=>(r.matches.length?8:0)+(r.result?4:0)+(r.setup?2:0)+(r.limits?1:0);
  for(const {key,items} of candidates){
    const best=items.filter(r=>r.result || r.method || r.setup || r.clue).sort((a,b)=>priority(b)-priority(a));
    const a=best[0],b=best.find(r=>r!==a&&!seen.has([a.n,r.n].sort().join("-")));
    if(!a||!b)continue;
    seen.add([a.n,b.n].sort().join("-"));pairs.push({key,a,b});
  }
  pairs.sort((x,y)=>priority(y.a)+priority(y.b)-priority(x.a)-priority(x.b));
  if(!pairs.length)out.push("缺少至少两篇共享线索且有方法、条件或结果的论文，暂不推断分歧。可对照逐篇材料补齐条件。","");
  for(const {key,a,b} of pairs.slice(0,6)){
    out.push("### "+esc(key),"");
    table(["来源","方法与条件","结果或材料摘录","证据边界线索"],[a,b].map(r=>[r.ref+" "+excerpt(r.source.title,50),
      [r.method,r.setup].filter(Boolean).join(" ／ "),r.result||r.clue,r.limits]));
    const common=a.platforms.filter(t=>b.platforms.some(u=>norm(u)===norm(t)));
    const mixed=[a,b].some((r,i)=>/下降|降低|退化/.test(r.result)&&/上升|提高|提升|增益|增加/.test([b,a][i].result));
    out.push((common.length?"平台同名（"+esc(common.join("、"))+"），请再对齐版本、样本和指标分母。":"未发现完全同名的平台，应先检查任务与输入是否一致。")+
      (mixed?"摘录包含升降两类表述，请核查是否指向同一指标、同一基线。":"请检查对照组是否同时改变了模型、工具或预算。"),"");
  }
  out.push("## 候选问题与最小实验","","以下方案摘自入选研读稿，优先展示与关键词直接相关的设想。对照文献只提供复核线索。假设、资源可得性和创新性均待核实。","");
  const leads=rows.filter(r=>r.ideas).sort((a,b)=>(b.experiment?.score||0)-(a.experiment?.score||0)||priority(b)-priority(a));
  let ideas=0;
  for(const r of leads){
    const e=r.experiment;
    if(!e)continue;
    const peer=pairs.find(p=>p.a===r||p.b===r);
    out.push("### "+e.title,"","研读稿 "+r.ref+" · "+excerpt(r.source.title,85),"",
      "**实验设想摘录**　"+e.design,"");
    if(e.stop)out.push("**反证或停止依据摘录**　"+e.stop,"");
    out.push("**可行性复核**　"+(/训练|微调|权重|检查点/.test(e.design)?"确认基线权重、训练样本和预算是否可用，先用小样本检验指标能否分离。":
      /日志|离线|轨迹|重放|回放/.test(e.design)?"确认逐步记录与结果标签可获得，先重放少量成败案例，检查能否重建判定。":"先确认能复现任务与判据，对齐最简单的强基线，写明什么结果会让你停止。"),"");
    if(peer){
      const other=peer.a===r?peer.b:peer.a;
      out.push("**交叉核对**　与 "+other.ref+" 共享“"+esc(peer.key)+"”线索。"+(other.limits?"对照其证据边界检查方案能否迁移。"+other.limits:"先核对两篇论文的任务、基线和判定标准。"),"");
    }
    if(++ideas===3)break;
  }
  if(!ideas)out.push("未识别出独立的实验提案。可从逐篇材料中核实问题、强基线与停止条件。","");
  if(leads.length)table(["来源","研读稿中的研究机会 · 待验证"],leads.slice(0,8).map(r=>[r.ref,r.ideas]));
  out.push("## 材料覆盖与复核","",
    "每篇只统计选定附件。未使用历史对话。PDF 摘录标注文本层页码。另列的研读稿页码仅供回查，不能证明分析已核实。","",
    "使用缓存、读稿失败或发现异常的记录共 "+count(r=>r.notes.length)+" 篇。逐篇列在后附材料中。"+(plan.sources.pdf?" 未完成索引的 PDF 不参与原文检索。":""),"");
  for(let i=0;i<rows.length;i+=15){
    out.push("## 逐篇材料 · "+(i+1)+"–"+Math.min(i+15,rows.length),"");
    for(const r of rows.slice(i,i+15)){
      out.push('<a id="source-'+r.n+'"></a>',"", "### "+r.n+". "+esc(r.source.title),"",
        [esc(r.direction)+(r.pending?"（待审）":""),r.kind,...r.notes,...r.links,...r.references].join(" · "),"");
      for(const [label,value] of [["问题或摘要",r.question],["方法",r.method],["条件",r.setup],["结果或概览",r.result],["证据边界线索",r.limits],["研究机会",r.ideas]]){
        if(value)out.push("- **"+label+"**　"+value);
      }
      for(const [label,value] of r.extracts)out.push("- **"+label+"**　"+value);
      if(r.source.hash)out.push("- 附件指纹　"+r.source.hash);
      out.push("");
    }
  }
  return out.join("\n");
}
export async function prepareLibraryReport(ws:Workspace,library:string,papers:Paper[],plan:ReportPlan,
  signal:AbortSignal,progress:(n:number)=>void):Promise<{local:Turn;cards:string[]}>{
  if(!papers.length)throw Error("请先选择文献。");
  if(!Object.values(plan.sources).some(Boolean))throw Error("请至少选择一种知识来源。");
  const ideas=plan.sources.ideas?await loadLinkedIdeas(library):[];
  const files=plan.sources.pdf?await listLocalPdfs(library).catch(()=>null):null;
  const paths=new Map(files?.map(f=>[f.paperId+"/"+f.hash,f.name]));
  const terms=plan.keywords.map(norm);
  const rows:Row[]=[];
  for(const paper of papers){
    signal.throwIfAborted();
    rows.push(await collect(ws,library,paper,rows.length+1,terms,paths,plan,ideas));
    progress(rows.length);
    if(rows.length%8===0)await new Promise(resolve=>setTimeout(resolve,0));
  }
  signal.throwIfAborted();
  if(rows.every(r=>r.kind==="缺少所选材料"))throw Error("所选论文没有对应材料，请调整知识来源或文献范围。");
  const time=Date.now();
  return {cards:rows.map(r=>r.card),local:{format:"library",sensitive:plan.sources.notes||plan.sources.ideas,model:"本地规则分析",time,question:plan.keywords.join("、")||plan.title,
    answer:reportText(rows,plan,time),sources:rows.map(r=>r.source)}};
}
