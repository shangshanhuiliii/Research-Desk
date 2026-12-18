// Local prompts for human review. A PDF text match does not verify the claim.
const decimal = String.raw`\d+(?:\.\d+)?`;
const ratio = String.raw`(?:\((?<a>${decimal})-(?<b>${decimal})\)|(?<n>${decimal}))\/(?<d>${decimal})`;
const difference = String.raw`(?<x>${decimal})%?-(?<y>${decimal})%?`;
const operation = new RegExp(
  String.raw`(?<![\d./+\-*×(])(?:${ratio}|${difference})[=≈](?<result>[+-]?${decimal})\$?(?<unit>个百分点|百分点|点(?![击位])|%)`, "g"
);

// Displayed decimal inputs may already be rounded. Treat integer counts as exact.
const halfStep = s => 0.5 * 10 ** -(s.split(".")[1]?.length || 0);
const rounding = s => s?.includes(".") ? halfStep(s) : 0;

function checkArithmetic(text, warn) {
  // Match whole simple expressions, never evaluate arbitrary model text.
  const compact = text.replace(/\s+/g, "").replace(/(\d)(?:\{,\}|,)(?=\d{3}(?!\d))/g,"$1")
    .replace(/\\(?:approx|simeq)/g,"≈").replace(/\\(?:times|cdot)/g,"×").replace(/\\%/g,"%")
    .replace(/\\d?frac\{(\d+)\}\{(\d+)\}/g,"$1/$2")
    // The last of two adjoining equations can supply the unit for both.
    .replace(/(\d)\$(?=(?:和|、|与)\$\d+\/\d+[=≈][+-]?[\d.]+\$个百分点)/g,"$1个百分点");
  for (const match of compact.matchAll(operation)) {
    const {a,b,n,d,x,y,result,unit} = match.groups;
    if (d && !Number(d)) continue;
    const raw = d ? (n ? Number(n) : a - b) / d : x - y;
    const expected = d ? raw * 100 : raw;
    if (!Number.isFinite(expected)) continue;
    const tolerance = halfStep(result) + 1e-9;
    if (unit !== "%" && Math.abs(raw - result) <= tolerance) continue; // average of percentage points
    const drift = d ? 100 * (rounding(a)+rounding(b)+rounding(n)+Math.abs(raw)*rounding(d)) / (+d-rounding(d))
      : rounding(x)+rounding(y);
    const excerpt = match[0].replace("$"," ");
    if (Math.abs(expected - result) > tolerance + drift) {
      warn("number",excerpt,"按式中数字复算约为 "+Number(expected.toFixed(4))+unit+"，请核对分母、舍入和单位。");
    } else if (d && unit !== "%" && Math.abs(expected-result)<=tolerance) {
      warn("unit",excerpt,"结果按百分点计算，分式未显式乘 100。建议在分式前补上 100 ×，舍入时用约等号。");
    }
  }
  const change = /(\d+(?:\.\d+)?)%(?:→|升至|降至)(\d+(?:\.\d+)?)%[，,（(]?(提高|上升|增加|提升|下降|降低|减少|[+-])(\d+(?:\.\d+)?)(?:个)?百分点/g;
  for (const m of compact.matchAll(change)) {
    const delta = m[2]-m[1];
    const reported = /下降|降低|减少|-/.test(m[3]) ? -m[4] : +m[4];
    if (Math.abs(delta-reported)>halfStep(m[1])+halfStep(m[2])+halfStep(m[4])+1e-9)
      warn("number",m[0],"末值减去起始值为 "+Number(delta.toFixed(4))+" 个百分点，请核对差值和方向。");
  }
}

const digits = "零一二三四五六七八九十";
const count = s => /^\d+$/.test(s) ? Number(s) : digits.indexOf(s.replace("两","二"));

// Compare win counts only for a named comparator or a matching model size,
// the same number of metrics and, where supplied, the same source table.
function winClaims(text) {
  const claims = [];
  const pattern = /(?:相比于?|对比?|相较于?)\s*(?:该|这款|这个)?\s*([a-zA-Z\d][\w.-]*)([^。，；：、,%]{0,22}?)(\d{1,2}|[一二两三四五六七八九十])项(?:上|里|中|指标|任务|基准|测试|的| )*(?:赢了?(\d{1,2}|[一二两三四五六七八九十])项|(?:均|全|都|全部)(?:领先|胜出?|获胜|更优))/g;
  for (const m of text.matchAll(pattern)) {
    const before = text.slice(0,m.index);
    const table = [...before.matchAll(/表\s*(\d+)/g)].at(-1)?.[1] ?? text.slice(m.index).match(/表\s*(\d+)/)?.[1];
    const total=count(m[3]);
    const model=m[1].toLowerCase();
    if (total < 2 || /^\d+$/.test(model) || /并非|没有|不能/.test(m[2])) continue;
    claims.push({model,total,wins:m[4]?count(m[4]):total,table,quote:m[0]});
  }
  return claims;
}

function checkDirection(text,warn) {
  const pattern=/(落后|领先)[^。！？；，]{0,32}?\d+(?:\.\d+)?%\s*对\s*\d+(?:\.\d+)?%[，,][^。！？；，]{0,16}?(领先|落后)/g;
  for (const m of text.matchAll(pattern)) {
    if (m[1]!==m[2] && !/并非|不是|不再|没有|未能/.test(text.slice(Math.max(0,m.index-2),m.index+m[0].length)))
      warn("baseline",m[0],"同一组数值附近同时出现「领先」和「落后」。请核对比较对象、顺序及指标方向。");
  }
}

// A comparison of reported scores in the overview is worth checking when
// one endpoint is supported, the other is absent and the source is cited.
// Omit standalone numbers, derived gains and pages with no useful text layer.
function checkScores(text,scores,source,warn) {
  if (!source || !/(?:成功率|正确率|准确率|命中率|完成率|通过率)/.test(text)) return;
  const pattern=/(\d{1,3}\.\d{1,3})%\s*(?:→|对|升至|降至|提升到|提高到|下降到)\s*(\d{1,3}\.\d{1,3})%/g;
  for (const m of text.matchAll(pattern)) {
    if (+m[1]>100 || +m[2]>100 || /复算|折算|估算|举例|假设|示例/.test(text)) continue;
    const [left,right]=[m[1],m[2]].map(v=>scores.has(v));
    if (left===right) continue;
    warn("number",m[0],"对照中 "+(left?m[2]:m[1])+"% 未在 PDF 文本层匹配。请检查表格、图中文字或复算依据。");
  }
}

function pdfNumbers(pages) {
  let values;
  return {has(value) {
    if (!values) {
      values=new Set();
      for (const page of pages) {
        for(const m of page.replace(/(\d)[ \t]*\.[ \t]*(?=\d)/g,"$1.").matchAll(/\b\d{1,3}(?:\.\d+)?\b/g)) {
          const n=Number(m[0]);
          if (n<=100) values.add(n);
          if (n<=1) values.add(n*100);
        }
      }
    }
    const margin=halfStep(value)+1e-9;
    for(const n of values) if(Math.abs(n-Number(value))<=margin) return true;
    return false;
  }};
}

export function evidenceChecks(docs,pages = []) {
  const findings=[], overview=[], scores=pdfNumbers(pages);
  for (const part of ["overview","analysis"]) {
    let fence="";
    for (const [i,raw] of (docs[part] || "").split("\n").entries()) {
      const marker=raw.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
      if (marker) {
        if (!fence) fence=marker;
        else if (marker.startsWith(fence)) fence="";
        continue;
      }
      if (fence || !raw.trim()) continue;
      const targets=[...raw.matchAll(/\[([^\]\n]*)\]\((?:[^():#?\n]*\.pdf)?#page=(\d+)/gi)]
        .filter(m=>+m[2]>0 && +m[2]<=pages.length);
      const text=raw.replace(/`[^`]*`|\]\([^()\n]*\)|\*\*/g,"").replace(/[−–]/g,"-").replace(/＝/g,"=");
      function warn(kind,excerpt,message) {
        const table=excerpt.match(/表\s*\d+/)?.[0];
        const target=table && targets.find(m=>m[1].includes(table));
        const page=target ? +target[2] : targets.length===1 ? +targets[0][2] : undefined;
        findings.push({part,line:i+1,page,kind,message,excerpt:excerpt.slice(0,150)});
      }
      checkArithmetic(text,warn);
      checkDirection(text,warn);
      if (part==="overview") checkScores(text,scores,targets.length,warn);
      for(const claim of winClaims(text)) {
        if (part==="overview") { overview.push({...claim,line:i+1}); continue; }
        const other=overview.find(v=>v.model===claim.model && v.total===claim.total && v.wins!==claim.wins
          && (!claim.table || !v.table || claim.table===v.table));
        if (other) warn("baseline",(claim.table ? "表 "+claim.table+" · " : "")+claim.quote,
          "概览第 "+other.line+" 行写「"+other.quote+"」，此处胜出项数不同。请核对基线、实验组和指标范围。");
      }
    }
  }
  return findings;
}
