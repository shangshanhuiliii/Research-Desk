import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { info, knowledgeRoot, uuid } from "./knowledge-catalog.mjs";
import { currentIndex } from "./knowledge-index.mjs";

const decisions = ["待评估", "继续推进", "调整假设", "暂时搁置", "已否决"];
const editable = ["hypothesis","baseline","experiment","metrics","stop"];
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const norm = s => s.normalize("NFKC").toLowerCase().replace(/[-‐‑–—_\s]+/gu, " ").trim();
function fail(message, status = 400) { throw Object.assign(new Error(message), {status}); }
const isId = value => typeof value === "string" && uuid.test(value);

function check(action, opts) {
  if (!["analyze","list","save","read"].includes(action)) fail("未知的想法研究操作。");
  if (!isId(opts?.library) || !isId(opts.idea)) fail("请指定本库和原始想法。");
  const keys = ["library","idea"];
  if (action === "save" || action === "read") {
    if (!isId(opts.run)) fail("请提供有效的研究档案编号。");
    keys.push("run");
  }
  if (action === "analyze") {
    keys.push("title","question","terms");
    if (!Array.isArray(opts.terms) || !opts.terms.length || opts.terms.length > 32 ||
        !opts.terms.every(v => typeof v === "string" && v.length <= 96 && !/[\r\n\0]/.test(v) && /[\p{L}\p{N}]/u.test(v)))
      fail("请提供 1 至 32 个检索词，每个不超过 96 字。");
  }
  if (action === "analyze" || action === "save") keys.push(...editable,"decision","reason");
  for (const [k,v] of Object.entries(opts)) {
    if (!keys.includes(k) || (k !== "terms" && (typeof v !== "string" || v.length > 16000 || v.includes("\0"))))
      fail("想法研究参数无效或超出 16000 字。");
  }
  if (action === "analyze" && !opts.question?.trim() && !opts.title?.trim()) fail("请填写研究问题。");
  if (opts.decision && !decisions.includes(opts.decision)) fail("未知的研究决策。");
}

// These are proposed pilot protocols, not claims from the retrieved papers.
// Each defines one controlled intervention, a denominator and a falsifier.
const plans = [
  [/随机起点|轨迹.{0,12}(?:起点|中间|截断)|random (?:start|initial)|trajectory (?:suffix|start)/i,
    "相同训练步数下，混入可恢复的轨迹中间状态可提升偏航后的完成率。",
    "从初始页训练，与相同采样预算下只重采样困难任务的版本比较。",
    "用 20 条轨迹检查中间快照是否可重放，先剔除依赖遗漏上下文的样本。两组用相同模型和更新步数，一组把一半起点改为快照。另取 20 个未参与训练的任务，从初始状态及相同偏离状态各评一次。",
    "分开记录偏离后成功数和初始页成功数，各除以 20，并记录快照复现率。",
    "先导中不到 18 个快照能重放，先停下修复环境。偏离后多完成不足 2 个或起点成功数减少超过 1 个时不扩训。",
    "快照漏掉历史操作会把不可解状态误当成恢复能力差。"],
  [/情绪|意图|模糊|许愿|不明确|澄清|歧义|intent|ambigu|clarif|emotion/i,
    "遇到隐含或相互冲突的约束时，只追问缺失的关键条件能减少错误执行。",
    "直接执行和固定追问一次，两组共用相同模型与一个追问回合。",
    "准备 12 个可撤销的模拟任务，每个写一个明确版本和一个缺关键约束的版本，配预先封存的真实目标。固定界面和澄清答案，比较三组的首次决策和最终动作。若研究情绪，额外配对仅改语气的改写。",
    "每组按 12 个缺约束任务统计误执行数，按 12 个明确任务统计多余追问数，另记满足真实目标的比例。",
    "较固定追问未减少误执行且未减少多余追问，或同一明确目标仅改语气就触发不可逆操作时，暂停扩展。",
    "语气变化可能夹带新的目标约束。请先盲审配对指令是否保持同一目标。"],
  [/灰度|色调|颜色|黑白|gr[ae]yscale|colour|color/i,
    "保持布局与目标不变时，去除颜色会主要降低依赖颜色区分的定位准确率。",
    "同屏原图与等亮度灰度图配对，再用不改变类别信息的轻微亮度扰动作对照。",
    "标注 30 张截图的目标框，各取 15 张依赖颜色和无需颜色的界面。固定指令、分辨率、模型和解码，每种图像单独重置上下文，仅比较第一次点击。",
    "按组记录目标框内点击数除以 15，同时比较同图从命中变未命中的数量。",
    "依赖颜色组较对照组的净损失差不足 2 个点击，或仅亮度扰动也解释全部差异时，先不增加训练。",
    "灰度可能同时改变文字对比度。分开记录渲染后标签不可读的样本。"],
  [/目标定位|控件定位|元素定位|界面定位|视觉定位|点击定位|grounding|click target/i,
    "在总视觉预算相同时，保留全屏缩略图的局部细看可减少相似控件间的误选。",
    "全屏单次定位与只看局部裁剪，保持两组模型与总输入像素数一致。",
    "各选 15 张含重名控件和单一控件的页面，标注目标框。预先冻结候选区域生成器，禁止根据答案框裁图。逐图比较全屏、裁剪和缩略图加裁剪的首个点击。",
    "分别计算 15 张页面中的目标命中数、同名误点数和漏选区域数，记录每次输入像素数。",
    "重名组比最佳基线多命中不足 2 个，或单一组多错超过 1 个时，先检查区域选择。",
    "若局部裁剪使用了标注答案或额外视觉预算，差异无法归因于上下文保留。"],
  [/提前(?:结束|终止|停止)|未完成|误停|终止|停止判定|premature|early stop|termination/i,
    "结束前独立核对未满足的目标，可以减少错误停止且不引发持续空转。",
    "模型原生停止与允许再操作一步的固定规则，保持总步数上限一致。",
    "冻结 20 个未完成却选择结束的状态与 20 个已完成状态。隐藏验证器标签，仅给模型目标和截图。比较三种策略，回放拒绝结束后的下一步，核对是否推进任务。",
    "误停数除以 20 个未完成状态，错误继续数除以 20 个已完成状态，并记多花步数与真实进展。",
    "比固定规则额外纠正少于 2 个误停，或已完成状态多出超过 1 次错误继续时，调整验证条件。",
    "只从失败轨迹抽样无法估计正常任务的误干预率。"],
  [/接管|恢复|纠错|交接|多轮|下一(?:个)?目标|短命令|逐步指令|反馈|takeover|handoff|recover|multi.turn/i,
    "切换目标或人工干预后，先核对已完成子目标再行动，可减少重复执行。",
    "只看最新页面，与在相同上下文预算下直接拼接最近三步的策略比较。",
    "选 20 个双子目标任务，保存第一个目标完成时的快照。配对构造无干预和人工修改一步两种状态。固定模型与步数，比较基线和只增加已完成状态核对的策略。",
    "在两种状态中分别统计重复执行数、下一入口选对数与最终成功数，各以 20 个任务为分母。",
    "人工干预组比最佳基线少重复不足 2 次，或无干预组成功数减少超过 1 个时，先检查状态核对。",
    "人工干预带来的额外提示可能泄露下一步，应给所有组完全相同的可见信息。"],
  [/记忆|上下文|历史|memory|history|context/i,
    "在相同上下文预算下，按当前子目标保留历史片段优于只保留最近几步。",
    "最近若干步与按词重合度选择历史，两组上下文均限制在 512 个词元以内。",
    "取 20 条必须回忆早期信息的轨迹，另取 10 条无需历史的轨迹。固定模型、当前页面与可见历史前缀，比较两条基线和按子目标筛选的下一动作，屏蔽后续动作。",
    "分组核对正确下一步数除以各组轨迹数，另记实际词元数和误用过期信息的次数。",
    "历史依赖组较最佳基线多选对不足 2 条或无历史组少选对超过 1 条时，暂停扩展。",
    "筛选阶段若看到了未来轨迹，提升可能来自标签泄露。"],
  [/训练|强化学习|能力提升|training|reinforcement/i,
    "相同样本和更新预算下，只加强最常见的首错环节能提升未见应用的成功率。",
    "均匀采样与按任务失败频率重采样，两者训练步数相等。",
    "先把 30 条失败轨迹按首次错误标成定位、规划、执行和终止，双人复核分歧。只替换一个训练子集，保持总步数、模型和数据量一致。在另外 20 个按应用隔离的任务上配对比较。",
    "报告目标首错数和成功数，各除以 20；单列其他环节新增的错误。",
    "首错环节复核不一致超过 6 条时先修订标注，或成功数较最佳基线多出不足 2 个时不扩训。",
    "同一应用的近重复轨迹跨训练和测试会夸大效果。"],
];

function pilot(question,terms) {
  const choose = key => plans.find(([re]) => re.test(key));
  const [,hypothesis,baseline,experiment,metrics,stop,risk] = choose(question) || choose(terms.join(" ")) || [
    null,
    "对「"+question+"」先检验一个可观测差异。在其他条件相同时，只改变候选因素应使目标行为更常出现。",
    "保持现有策略不变，同时比较一次等预算的简单规则修正。",
    "先把「"+terms[0]+"」对应的目标行为和判定规则写清。用 5 个样例调规则后冻结，在另 20 个样例上配对比较原策略、简单规则和单因素改动；每个样例都从同一状态开始，保存失败轨迹。",
    "各组达成目标的样例数除以 20，另列同一样例由失败转成功和由成功转失败的计数。",
    "净增成功少于 2 个样例或消耗明显超出等预算基线时，不扩大试验。",
    "先确认各组使用同一目标和判据，否则差异可能来自评测口径。"
  ];
  return {hypothesis,baseline,experiment,metrics,stop,risk};
}

function termsFor(input) {
  const terms = new Map();
  for (const raw of input) {
    const key = norm(raw);
    if (!terms.has(key)) terms.set(key,raw.trim());
  }
  return [...terms.values()];
}

function screen(db, library, terms, question) {
  const stats = JSON.parse(db.prepare("SELECT value FROM meta WHERE key='stats'").get().value);
  if (stats.evidence == null || stats.cards == null) fail("请先更新全库索引，生成研究卡和证据。",409);
  const patterns = terms.map(term => {
    const key = norm(term);
    const literal = key.replace(/[.*+?^$()|[\]\\]/g,"\\$&");
    return new RegExp((/^[a-z0-9]/.test(key) ? "(?<![a-z0-9])" : "") + literal +
      (/[a-z0-9]$/.test(key) ? "(?![a-z0-9])" : ""));
  });
  const hits = text => {
    const value = norm(text);
    return patterns.flatMap((p,i) => p.test(value) ? [i] : []);
  };
  const focus = new Set(hits(question));
  const records = new Map();
  const scan = new Set();
  function credit(record, words, weight) {
    for (const i of words) record.weights.set(i,Math.max(record.weights.get(i)||0,weight));
  }
  for (const {json} of db.prepare("SELECT json FROM cards WHERE libraryId=? ORDER BY id,paperId,hash").iterate(library)) {
    const card = JSON.parse(json);
    scan.add(card.id);
    const record = {card,weights:new Map()};
    credit(record,hits(card.title),10);
    credit(record,hits([...card.tags,...card.suggestedTags].join("\n")),7);
    credit(record,hits(Object.values(card.fields).map(f => f.text).join("\n")),5);
    records.set(card.paperId+"/"+card.hash,record);
  }
  if (!scan.size && !stats.mirrors?.some(m => m.libraryId===library))
    fail("当前索引中没有此库，请先同步并重建。",409);
  // Evidence is scored within each attachment. Do not let a claim in another
  // version or a proposed experiment become this version's measured result.
  const rows = db.prepare("SELECT json FROM evidence WHERE libraryId=? AND kind!='opportunity' ORDER BY paperId,hash,kind");
  for (const {json} of rows.iterate(library)) {
    const e = JSON.parse(json);
    const item = records.get(e.paperId+"/"+e.hash);
    if (!item || item.card.id !== e.id) continue;
    const matched = hits(e.text+"\n"+e.quote);
    if (!matched.length) continue;
    credit(item,matched,3);
    const score = matched.length*4 + (e.verification==="matched"?3:e.verification==="page"?1:0)
      + Number(!!e.metric) + Number(!!e.result);
    function consider(key) {
      if (!item[key] || item[key].score < score) item[key] = {e,score};
    }
    if (e.kind==="method") consider("method");
    if (e.kind==="experiment" && (e.metric || e.result || e.benchmark)) consider("experiment");
    const adverse = e.kind==="limitation" || e.failure ||
      /没有(?:改善|提升|显著)|无显著|未改善|未提升|下降|劣于|反而|效果有限|未超过|低于|degrad|no improvement|worse/i.test(e.text);
    if (adverse) consider("counter");
    else if (["experiment","claim"].includes(e.kind) && !/[?？]|假设|若能|如果|建议/.test(e.text)
      && (e.result || /提升|优于|改善|提高|显著|超过|improv|outperform/i.test(e.text))) consider("support");
  }
  const sorted = [...records.values()].filter(r=>r.weights.size);
  for (const row of sorted)
    row.score = [...row.weights].reduce((n,[k,v])=>n+v+(focus.has(k)?2:0),0);
  sorted.sort((a,b)=>b.score-a.score);
  const best = new Map();
  for (const row of sorted) if (!best.has(row.card.id)) best.set(row.card.id,row);
  const selected = [...best.values()].slice(0,12);
  const related = selected.map(({card,weights,method,experiment}) => {
    const {id,libraryId,paperId,hash,browserId,title,year,fields} = card;
    const result = experiment?.e;
    const technique = method?.e || fields.method || fields.mechanism;
    return {id,libraryId,paperId,browserId,hash,title,year,terms:terms.filter((_,i)=>weights.has(i)),
      method:technique?.text || "",methodSource:technique?.source || "",methodLocator:technique?.locator || "",
      methodKey:technique?.key || "",benchmark:result?.benchmark||"",metric:result?.metric||"",
      result:result?.result||"",resultKey:result?.key||"",conditions:result?.conditions||""};
  });
  function candidates(kind) {
    return selected.filter(r=>r[kind]).sort((a,b)=>b[kind].score-a[kind].score)
      .slice(0,6).map(r=>({...r[kind].e,browserId:r.card.browserId}));
  }
  const support = candidates("support"), counter = candidates("counter");
  const gaps = [
    "按所选词在本库研究卡和证据中作字面筛查。命中涉及的概念不等于研究设置相同，未命中不能说明无人研究。",
    "未搜索外部数据库、未覆盖未入库成果及未提取到的正文。需对照每篇原文的研究对象、干预方式、对照和评测协议，再决定是否具有新意。",
  ];
  const absent = terms.filter((_,i)=>!sorted.some(r=>r.weights.has(i)));
  if (absent.length) gaps.push("这些检索词没有命中，请补充别名或换检索语言："+absent.join("、")+"。");
  const risks = ["支持与反例均为待核对的词面候选，指标升降可能具有相反含义。短引匹配只能定位原文。"];
  if (!counter.length) risks.push("未提取到反例候选，建议检索失败分析、负结果和消融实验。");
  if (related.length) {
    const first = related[0];
    gaps.push("先对照《"+first.title+"》核查「"+first.terms.join("、")+"」的具体操作和评价对象是否与拟议实验重复。");
    if (related.some(r=>!r.conditions || !r.metric))
      risks.push("部分候选未提取到同条件指标，不能直接比较数值大小，请回查样本、预算和分母。");
  }
  const literals = terms.map(s=>'"'+s.replaceAll('"',"")+'"');
  const or = "("+literals.join(" OR ")+")";
  return {generatedAt:stats.generatedAt,scanned:scan.size,matched:best.size,related,support,counter,gaps,risks,
    queries:[or+' AND ("GUI agent" OR "computer use agent")',or+' AND (ablation OR limitation OR failure)',
      ...(literals.length>1?[literals[0]+" AND "+literals[1]]:[])]};
}

const md = value => String(value).replace(/[\r\n]+/g," ").replace(/([\\<>\[\]\x60*_#|!])/g,"\\$1");
const bullet = items => items.map(s=>"- "+md(s)).join("\n");
function markdown(r) {
  function refs(list) {
    return list.map(e=>[
      "### "+md(e.title), md(e.text),
      "来源 "+md(e.source)+" · "+md(e.section)+" · "+md(e.locator),
      "版本 "+e.hash+" · 证据 "+e.key,
      "定位 "+({matched:"短引可唯一定位",page:"仅有页码",unverified:"未核实"})[e.verification]+
        (e.page?" · PDF 第 "+e.page+" 页":"")+(e.quote?" · "+md(e.quote):""),
    ].join("\n\n")).join("\n\n") || "未提取到相应候选。";
  }
  return [
    "# "+md(r.title),
    "研究问题 · "+md(r.question),
    "想法 "+r.idea+" · 档案 "+r.run+(r.parent?" · 基于 "+r.parent:""),
    "本库 "+r.library+" · 建档 "+new Date(r.created).toISOString()+" · 索引 "+new Date(r.generatedAt).toISOString(),
    "## 本地初筛",
    "检索词 · "+r.terms.map(md).join("、")+"\n\n按论文去重共 "+r.scanned+" 篇，任一词命中 "+r.matched+" 篇，展示 "+r.related.length+" 篇。多版本选取匹配度最高的一份。",
    "## 相关工作与方法对照",
    r.related.map(p=>[
      "### "+md(p.title)+(p.year?" · "+md(p.year):""),
      "匹配 "+p.terms.map(md).join("、")+" · "+p.id+" · "+p.hash,
      p.method && "方法 "+md(p.method)+" · "+md(p.methodSource)+" · "+md(p.methodKey||p.methodLocator),
      p.resultKey && "实验 "+[p.benchmark,p.metric,p.result,p.conditions].filter(Boolean).map(md).join(" · ")+" · "+p.resultKey,
    ].filter(Boolean).join("\n\n")).join("\n\n") || "本库没有命中。",
    "## 支持候选",refs(r.support),"## 反例和边界候选",refs(r.counter),
    "## 差异与查新局限",bullet(r.gaps),"## 风险",bullet(r.risks),
    "## 外部查新检索式（尚未执行）",r.queries.map(q=>"    "+q).join("\n"),
    "## 最小实验草案","以下设计和阈值用于先导验证，需按资源调整。", ...editable.flatMap((key,i)=>[
      "### "+["可检验假设","基线","实验步骤","指标与分母","停止条件"][i],md(r[key]) || "待填写"
    ]),
    "## 决策 · "+r.decision,md(r.reason)||"待填写依据。",""
  ].join("\n\n");
}

async function folder(root, segments, create=false) {
  let dir = root;
  for (const name of ["", ...segments]) {
    dir = join(dir,name);
    if (create && name) await mkdir(dir).catch(e=>{if(e.code!=="EEXIST") throw e;});
    const s = await info(dir);
    if (!s) return;
    if (!s.isDirectory()) fail("想法研究路径必须是普通目录。",409);
  }
  return dir;
}

async function stored(base,library,idea,run) {
  const dir = base && await folder(base,[run]);
  if (!dir) fail("未找到此想法的档案。",404);
  const record = join(dir,"record.json");
  const report = join(dir,"report.md");
  for (const file of [record,report]) {
    const status = await info(file);
    if (!status?.isFile() || status.size>8*1024*1024) fail("研究档案缺失、过大或路径异常。",409);
  }
  const {checksum,...data} = JSON.parse(await readFile(record,"utf8"));
  if (data.library!==library || data.idea!==idea || data.run!==run) fail("档案归属不一致。",409);
  const text = await readFile(report,"utf8");
  // Verify saved bytes, independent of how a later release formats its reports.
  if (checksum!==digest(JSON.stringify(data)+"\n"+text)) fail("档案校验值不一致，已保留现有文件。",409);
  return {...data,markdown:text};
}

async function publish(base,data) {
  const run = randomUUID();
  const record = {...data,run,created:Date.now()};
  const text = markdown(record);
  const json = JSON.stringify({...record,checksum:digest(JSON.stringify(record)+"\n"+text)});
  if ([json,text].some(body=>Buffer.byteLength(body)>8*1024*1024)) fail("档案超过 8 MiB，请缩小研究范围。",413);
  const dir = join(base,".temporary-"+run);
  await mkdir(dir);
  try {
    for (const [name,body] of [["record.json",json],["report.md",text]])
      await writeFile(join(dir,name),body,{flag:"wx",flush:true,mode:0o600});
    await rename(dir,join(base,run));
  } catch (error) {
    for (const name of ["record.json","report.md"]) await unlink(join(dir,name)).catch(()=>{});
    await rmdir(dir).catch(()=>{});
    throw error;
  }
  return {...record,markdown:text};
}

export async function ideaResearch(action,opts,root=knowledgeRoot()) {
  check(action,opts);
  const {library,idea,run} = opts;
  const lib = await folder(root,[library]);
  const segments = [".knowledge","ideas",idea];
  const base = lib && await folder(lib,segments);
  if (action==="list") {
    const items=[],errors=[];
    for (const name of base ? await readdir(base) : []) {
      if (!isId(name)) continue;
      try {
        const {run,created,title,decision,parent,question} = await stored(base,library,idea,name);
        items.push({run,created,title,decision,parent,question});
      } catch { errors.push(name); }
    }
    return {items:items.sort((a,b)=>b.created-a.created),errors};
  }
  if (action==="read") return stored(base,library,idea,run);
  let data;
  if (action==="save") {
    const {markdown, ...prior} = await stored(base,library,idea,run);
    data = {...prior,parent:run};
    for (const key of [...editable,"decision","reason"]) if (opts[key] !== undefined) data[key] = opts[key].trim();
  } else {
    const original = lib && await folder(lib,["ideas"]);
    if (!original || !(await info(join(original,idea+".md")))?.isFile()) fail("请先在当前库保存原始想法。",404);
    const question = opts.question?.trim() || opts.title.trim();
    const title = opts.title?.trim() || question;
    const terms = termsFor(opts.terms);
    const current = await currentIndex(root);
    if (!current) fail("请先更新全库索引。",409);
    const db = new DatabaseSync(current.dbPath,{readOnly:true});
    try {
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
      data = {library,idea,parent:"",title,question,terms,...screen(db,library,terms,question)};
    } finally { db.close(); }
    const draft = pilot(question,terms);
    for (const key of editable) data[key] = opts[key]?.trim() || draft[key];
    data.risks.unshift(draft.risk);
    data.decision = opts.decision || decisions[0];
    data.reason = opts.reason?.trim() || "";
  }
  if (!decisions.includes(data.decision)) fail("未知的研究决策。");
  if (data.decision!==decisions[0] && !data.reason) fail("请填写本次判断的依据。");
  return publish(base || await folder(lib,segments,true),data);
}
