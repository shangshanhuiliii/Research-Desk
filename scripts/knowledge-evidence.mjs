// Local, extractive candidates only. A quotation can locate a passage, never
// establish that the model's interpretation or a comparison is correct.
import { createHash } from "node:crypto";
import { unified } from "unified";
import parse from "remark-parse";
import gfm from "remark-gfm";
import math from "remark-math";

const parser = unified().use(parse).use(gfm).use(math);
const allowed = new Set(["analysis", "overview", "guide", "abstract", "classify", "value", "digest"]);
const fields = {
  method: /^(?:本文)?(?:方法|策略|系统|算法|框架|技术机制|技术方法|method|approach)$/i,
  model: /^(?:基础模型|基座模型|模型|基座|骨干模型|model|backbone)$/i,
  benchmark: /^(?:评测平台|评测基准|基准|平台|benchmark)$/i,
  dataset: /^(?:数据集|训练集|测试集|dataset)$/i,
  metric: /^(?:评价指标|评估指标|评测指标|指标|metric)$/i,
  result: /^(?:本文|实验结果|结果|数值|得分|差值|变化|收益|增益|报告值|result|ours|score|delta|Δ)$/i,
  baseline: /^(?:基线|强基线|基线模型|对照|对照组|对照方法|baseline|control)$/i,
  conditions: /^(?:条件|实验条件|实验设置|设置|样本|样本量|评测条件|预算|场景|任务|任务数|环境|setting|conditions?)$/i,
  intervention: /^(?:干预|干预项|变更|改动|改变项|实验组|intervention)$/i,
  ablation: /^(?:消融|消融实验|消融项|ablation)$/i,
  cost: /^(?:开销|成本|训练成本|推理成本|耗时|时延|cost|latency)$/i,
  training: /^(?:训练|训练方法|训练方式|训练设置|训练策略|training)$/i,
  reproducibility: /^(?:复现|可复现性|复现条件|开源情况|reproducibility)$/i,
  assumption: /^(?:前提|假设|核心假设|研究假设|assumption)$/i,
  failure: /^(?:失败|失败模式|失败原因|失败案例|错误类型|failure)$/i,
};
const keys = Object.keys(fields);
const metric = /(?:任务)?(?:成功率|准确率|正确率|命中率|完成率|召回率|通过率|胜率|错误率|平均步数|精度|耗时)|\b(?:SR|Acc(?:uracy)?|F1|pass@\d+|recall|precision|success rate)\b/i;
const bench = /\b(?:WebArena(?:-Lite)?|VisualWebArena|Mind2Web|AndroidWorld|MobileGym|OSWorld(?:-G)?|ScreenSpot(?:-Pro)?|GUI-Odyssey|MiniWoB|WorkArena|BrowserGym|[A-Z][\w-]+Bench)\b(?:\+\+)?/gi;
const modelName = /\b(?:Qwen|GPT|Llama|Gemini|Claude|DeepSeek|UI-TARS)[-\d][\w.-]*\b/gi;

const fold = text => text.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
export function referenceCheck(pages) {
  const available = new Map(pages.map(p => [Number(p.locator), p.text]));
  const cache = new Map();
  return ({page, quote, conflicting}) => {
    if (conflicting || !available.get(page)?.trim()) return "unverified";
    if (!quote) return "page";
    const needle = fold(quote);
    const letters = needle.replace(/[^\p{L}\p{N}]/gu, "");
    if (!/\p{L}/u.test(letters) || letters.length < (/\p{Script=Han}/u.test(letters) ? 6 : 12)) return "unverified";
    if (!cache.has(page)) {
      const value = available.get(page);
      cache.set(page, [fold(value), fold(value.replace(/[-‐\u00ad][ \t]*\r?\n[ \t]*/gu, ""))]);
    }
    const occurrences = cache.get(page).map(value => {
      const first = value.indexOf(needle);
      return first < 0 ? 0 : first === value.lastIndexOf(needle) ? 1 : 2;
    });
    return Math.max(...occurrences) === 1 ? "matched" : "unverified";
  };
}

// The temporary markers attach links to the right sentence. They come from
// parsed Markdown links only, never from raw text, code or a remote URL.
const marker = /\ue000(\d+)\ue001/g;
function plain(node, links) {
  if (node.type === "break") return "\n";
  if (["text","inlineMath","inlineCode"].includes(node.type)) return node.value.replace(/[\ue000\ue001]/g, "");
  const text = node.children?.map(c => plain(c, links)).join("") || "";
  if (node.type === "link" && links) {
    const target = /^#page=(\d{1,6})$/i.exec(node.url);
    if (target) {
      const page = +target[1];
      const shown = /第\s*(\d+)\s*页/.exec(text);
      const index = links.push({page, quote:node.title?.trim() || "", conflicting:!!shown && +shown[1] !== page}) - 1;
      return "\ue000" + index + "\ue001";
    }
  }
  return text;
}
const clean = s => s.replace(marker, "").replace(/\s+/g, " ").trim();
const citations = (s, links) => [...s.matchAll(marker)].map(m => links[+m[1]]);
const identify = name => keys.find(k => fields[k].test(name.trim()));
function set(fields, key, value) {
  if (!key || !value || /^(?:[-—–]+|n\/a|未知|无依据|未报告|未提供|不详)$/i.test(value)) return;
  fields[key] = fields[key] ? fields[key] + "；" + value : value;
}

function glean(text) {
  const found = {};
  for (const m of text.matchAll(/(?:^|[，,；;。！？]\s*)([^：:，,；;。！？\n]{1,10})[：:]\s*([^，,；;。！？\n]+)/g))
    set(found, identify(m[1]), m[2].trim());
  for (const [name, pattern] of [["benchmark", bench], ["model", modelName]]) {
    const terms = new Set(text.match(pattern));
    if (!found[name] && terms.size === 1) found[name] = [...terms][0];
  }
  const measures = [...text.matchAll(new RegExp(metric.source, "gi"))];
  if (!found.metric && measures.length === 1) {
    const hit = measures[0];
    found.metric = hit[0];
    const value = text.slice(hit.index+hit[0].length).match(
      /^\s*((?:[：:]|约?为|达到|约|从|由|升至|降至|提高|提升|降低|下降)?\s*[+\-−]?\d+(?:\.\d+)?(?:\s*[%％]|个百分点|分|秒|步)?(?:\s*(?:→|至|到|提升到|升至|降至|下降到|提高到)\s*\d+(?:\.\d+)?(?:[%％]|个百分点|分|秒|步)?)?)(?![\d./])/);
    if (!found.result && value) found.result = value[1].trim().replace(/^[：:]\s*/,"");
  }
  // For narrative prose keep the complete statement, including qualifications
  // and negations. Never invent an entity or a value from a nearby paragraph.
  const cues = {
    baseline:/作为(?:对照|基线)|(?:与|和).{1,42}相比|(?:相较于|对比基线|基线(?:是|为|采用)|对照组(?:是|为))|compared (?:with|to)/i,
    conditions:/\d+\s*(?:个|项|次|条|名|位|组|轮|种)?(?:任务|样本|用户|参与者|志愿者|轨迹|回合|重复实验|次运行)|(?:相同|同一|固定|控制)(?:模型|任务|预算|样本|环境|评测协议)|\d+\s+(?:tasks|participants|episodes)\b/i,
    dataset:/数据集(?:是|为|来自|包含)|[a-zA-Z0-9]+\s*数据集|训练数据来自|测试集(?:为|有|包含|来自)|\bon the [\w-]+ dataset/i,
    intervention:/仅改变|只(?:改变|替换|保留|移除|修改)|(?:把|将).{1,42}(?:更换为|替换为|改为|换成)|分别控制/,
    ablation:/消融(?:结果|显示|表明|对照|实验|分析|中|了)|(?:去掉|移除|关闭).{1,35}后|ablation study/i,
    training:/训练(?:了|采用|使用|策略|方式|阶段|时|过程|成本)|不(?:用|需|再)?训练|无需训练|免训练|强化学习|监督微调|微调(?:了|时|阶段)|冻结(?:了|模型|参数)|fine-tun(?:ing|ed)|trained (?:with|on|using)/i,
    cost:/(?:耗时|耗费|推理成本|训练成本|计算成本|时间开销|推理延迟|总费用|调用成本)|\d+\s*(?:GPU.?小时|卡时|美元|美分|毫秒|GPU.?hours?\b)/i,
    reproducibility:/(?:代码|权重|模型|数据|仓库|脚本).{0,18}(?:公开|开源|发布|未提供|未放出|可用性)|(?:难以|无法|独立|不能|能否|复现所需|可)复现|可复现性|code (?:is )?available/i,
    assumption:/核心假设|隐含假设|(?:假设|前提)(?:是|为|在于)|依赖的前提|we hypothesize/i,
    failure:/失败(?:案例|模式|原因|来自|集中|主要|表现|发生)|错误(?:类型|来源|集中|主要)|陷入循环|重复点击|误点击|提前终止|未能(?:识别|找到|恢复|完成)/,
  };
  for (const [key,pattern] of Object.entries(cues)) if (!found[key] && pattern.test(text)) found[key] = text;
  if (!found.method && /(?:本文|作者|论文|团队)?(?:提出了|采用了|引入了|采用的是|设计了一|主要通过)|we (?:propose|introduce)\b/i.test(text))
    found.method = text;
  return found;
}

const opportunity = /(?:潜在)?研究机会|选题建议|未来工作|研究设想|未来方向|future work/i;
const limit = /局限|泛化边界|适用边界|证据边界|限制条件|失败案例|失败模式|不足之处|limitations?/i;
const experiment = /实验|消融|评测|结果|实证|对照|定量|分数|评估|比较|experiments?|results?|evaluation/i;
const method = /技术|方法|算法|机制|架构|策略|训练|实现|流程|核心思路|推理过程|框架|方案设计|approach|method/i;
const insight = /发现|证据|贡献|判断|结论|主张|观察|总结|主要观点|conclusion|finding/i;
function classify(section, text, found, cited, source) {
  if (opportunity.test(section)) return "opportunity";
  if (limit.test(section) || found.failure || /未能|尚未验证|尚不清楚|无法证明|未覆盖|不能说明|缺乏|没有验证|未报告|未验证|无法区分|不等于|不意味着|不代表|还不能|不能直接|不能证明|不足以|证据不足|没有给出|不能据此|无法排除|局限在于|尚未解决|没有对照/.test(text)) return "limitation";
  if (found.result || found.metric || found.baseline || found.ablation || found.intervention || found.conditions
    || /消融|实验表明|评测中|测试中|成功率|准确率/.test(text)
    || experiment.test(section) && (cited || /\d|对照|比较|显著|效果|结果|评估|优于|低于|超过|测量/.test(text))) return "experiment";
  if (found.method || found.training || method.test(section) && (cited || text.length>=20)
    || /(?:提出|采用|引入|设计)[了的]?|训练时|推理时|模块|we propose/i.test(text)) return "method";
  if (cited || found.reproducibility || found.assumption || found.cost || insight.test(text)
    || text.length>=18 && (insight.test(section) || source === "overview")) return "claim";
}

function tableEvidence(node, emit) {
  const [header,...rows] = node.children;
  const columns = header.children.map(c => clean(plain(c)));
  for (const row of rows) {
    const links = [];
    const cells = row.children.map(c => plain(c, links));
    const values = cells.map(clean);
    const text = columns.map((name,i) => values[i] && (name ? name + "：" : "") + values[i]).filter(Boolean).join("；");
    if (!text) continue;
    const found = {}, scores = [], refs = [];
    columns.forEach((name,i) => {
      const value = values[i];
      const rowRefs = citations(cells[i] || "",links);
      const key = identify(name);
      if (!key && value && /\d/.test(value) && (metric.test(name) || name.match(bench)?.[0] === name)) {
        scores.push({name,value,rowRefs});
      } else {
        if (key) set(found,key,value);
        if (/^(?:来源|引用|出处|证据|原文|页码|参考|source|reference)$/i.test(name) || !value)
          refs.push(...rowRefs);
      }
    });
    if (scores.length) {
      for (const {name,value,rowRefs} of scores) {
        const axis = metric.test(name) ? "metric" : "benchmark";
        emit(text, { ...found, [axis]:name, result:value }, rowRefs.length ? rowRefs : refs);
      }
    } else {
      emit(text,found,links);
    }
  }
}

function sentences(raw) {
  // Keep following page links with the previous sentence, e.g. “结论。[表 2](#page=4)”。
  return raw.replace(/([。！？.!?])([ \t]*(?:\ue000\d+\ue001[ \t]*)+)/g,"$2$1")
    .split(/(?<=[。！？])|(?<=[!?])\s+|(?<=\.)\s+(?=[A-Z])|\n+/);
}

export function extractEvidence(copy, materials, pages) {
  const verify = referenceCheck(pages);
  const records = new Map();
  for (const {source,locator,text:markdown} of materials) {
    if (!allowed.has(source) || !markdown?.trim()) continue;
    const path = [];
    const section = () => path.filter(Boolean).join(" › ");
    const skip = () => /分类建议|参考文献|^\s*References\b/i.test(section());

    function emit(text, found, links, forcedKind) {
      const heading = section();
      if (!text || skip() || !/[\p{L}\p{N}]/u.test(text)) return;
      const kind = forcedKind || classify(heading, text, found, links.length > 0, source);
      if (!kind) return;
      for (const link of links.length ? links : [{page:null,quote:""}]) {
        const {page,quote} = link;
        const row = {kind,text,source,locator,section:heading,page,quote, ...Object.fromEntries(keys.map(k => [k,found[k] || ""]))};
        // Keys survive a text-layer rebuild or a changed global identity alias.
        const key = createHash("sha256").update(JSON.stringify([copy.libraryId,copy.paperId,copy.hash,row])).digest("hex");
        records.set(key,{key, ...row, verification:source==="digest"?"unverified":verify(link)});
      }
    }
    // Keep one coherent proposal per heading instead of treating its suggested
    // measurements as dozens of experiments that have already happened.
    const proposal = [];
    function flushProposal() {
      if (proposal.length) {
        const body = proposal.join("\n");
        const details = Object.assign({}, ...proposal.map(glean));
        emit(body,details,[],"opportunity");
        proposal.length = 0;
      }
    }
    function paragraph(node) {
      const links = [];
      const raw = plain(node,links);
      if (opportunity.test(section()) && source !== "guide") {
        if (clean(raw)) proposal.push(clean(raw));
        // The citation only applies to its own sentence, not the proposed experiment.
        if (!links.length) return;
      }
      for (const part of sentences(raw)) {
        const text = clean(part);
        if (source === "guide" && /^[^\p{L}\p{N}]*(?:研究背景|核心思路|技术方法|实验结果|局限性|总结|研究机会)$/u.test(text)) {
          path.length = 0;
          path.push(text);
          continue;
        }
        const refs = citations(part,links);
        if (opportunity.test(section()) && source !== "guide" && !refs.length) continue;
        if (/^(?:论文原题|作者|机构|链接|代码地址|发表时间|版本)[：:]/.test(text)) continue;
        if (!refs.length && (/^(?:本节|下面|下文|如下|详见|接下来|如图|如表|见图|见表)/.test(text) || /^[^，。；]{1,28}[：:]$/.test(text))) continue;
        const found = glean(text);
        if (text.length < 6 && !refs.length && !Object.keys(found).length) continue;
        emit(text,found,refs);
      }
    }
    function visit(node) {
      if (node.type === "heading") {
        flushProposal();
        path.length = node.depth-1;
        const text = clean(plain(node));
        path.push(text);
        if (opportunity.test(section()) && /[?？]$/.test(text)) proposal.push(text);
      } else if (node.type === "paragraph" && !skip()) {
        paragraph(node);
      } else if (node.type === "table" && !skip()) {
        tableEvidence(node, emit);
      } else if (["root","list","listItem","blockquote"].includes(node.type)) {
        node.children.forEach(visit);
      }
    }
    visit(parser.parse(markdown));
    flushProposal();
  }
  return [...records.values()];
}
