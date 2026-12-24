import { splitAnalysis } from "./analysisMarkdown.mjs";

// Check the opening, not an isolated inaccessible figure in a long review.
function noAttachment(text) {
  const start = text.slice(0, 500).toLowerCase();
  const lead = start.replace(/[\s*_`]/g, "");
  if (lead.includes("[attachmentapplication/pdf]") || /(?:pdf|附件).{0,8}占位|占位.{0,8}(?:pdf|附件)/.test(lead))
    return true;

  const target = /(?:无法|未能|不能|没能)(?:直接|实际|正常)?(?:读取|访问|打开|看到|获取|读到|解析)到?(?:这[份个篇]|所附|上传的|你上传的|该|提供的)?(?:附件|pdf|论文全文|论文正文)(.*)/.exec(lead);
  if (target && !/^(?:中|里)?的?(?:第|部分|某|个别|图|表|附录)/.test(target[1])) return true;

  return /(?:没[有能]?|未)(?:收到|拿到|获取|看到|读到|读出|接收|得到).{0,12}(?:pdf|附件|论文正文)/.test(lead)
    || /(?:附件|pdf).{0,12}(?:未送达|没有传|未传|不可读|无法打开|没有.{0,8}可读|没有正文)/.test(lead)
    || /(?:cannot|can't|unable to|did not|didn't|could not)\s+(?:access|read|open|receive|see)\s+(?:the |your |this |any |attached )*(?:attachment|pdf)\b|no pdf (?:was )?(?:attached|provided)/.test(start);
}

function emptySection(text) {
  return text.split("\n").every(line => {
    const value = line.replace(/^[*+> \-\t]+/, "").replace(/[*_`]/g, "").trim();
    return !value || /^#{1,6}\s/.test(value)
      || /^(?:无法读取|无法获取|不可读|无内容|未提供|待补充|暂无|N\/A|无|[.。\s…-]+)[。.]?$/i.test(value)
      || /^(?:主类|研究主题|细分方向|核心问题|技术机制|研究环境|评测平台|关联方向|研究类型)[：:]\s*$/.test(value);
  });
}

// The new prompt asks for an original title before any Markdown section.
// Older drafts sometimes name the paper explicitly in the opening paragraph.
function declaredTitle(text, analysis, requireTitle) {
  const [first,...lines] = text.trimStart().replace(/^`{3}(?:md|markdown)?\s*/i,"").split(/\r?\n/,4);
  const title = /^(?:#{1,4}\s*)?[*\s]*论文原题[*\s]*[：:](.*)$/.exec(first)
    ?? (!requireTitle && /^(?:#{1,4}[ \t]*)?[* \t]*(?:论文)?(?:题名|标题|题目|title)\**(?:[：:]|为|[ \t]+)[ \t]*([^\n，。]+)/im.exec(analysis.slice(0, 700)));
  if (!title) return "";
  let value = title[1].replace(/[*_`]/g, "").trim();
  if (!value) {
    // A label-only first line may precede the title. Never consume a section
    // heading or skip over it looking for a plausible title in the answer.
    const next=lines.find(line=>line.trim())?.trim() || "";
    if (/^(?:#|>|[-+*]\s|`{3}|~{3})/.test(next)) return "";
    value=next.replace(/[*_`]/g,"").trim();
    if (/^(?:论文概览|论文解析|摘要中译|中文摘要|分类建议)[：:]?$/.test(value))return "";
  }
  return value.match(/^《([^》]+)》/)?.[1] ?? value;
}

const compact = text => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const placeholder = /^(?:论文原题|论文标题|题名|标题|原题|未提供|未知|不详|无|暂无|未识别|unknown|title|na|untitled|paperpdf)$|^(?:无法读取|无法获取|请填写|从pdf首页|待填写|待补充)/;

function conflicts(candidate, source) {
  if (!source || !candidate) return false;
  const page = compact(source.firstPage || "");
  const known = /\.pdf\s*$/i.test(source.title || "") ? "" : compact(source.title || "");
  const chinese = /[\u3400-\u9fff]/.test(candidate);
  const min = chinese ? 5 : 8;
  if (candidate.length < min || page.includes(candidate) || known.includes(candidate)) return false;
  if (known.length >= min && candidate.includes(known)) return false;
  // Restrict fuzzy comparison to the page header. The body often names
  // competing papers. Ignore translations and tolerate OCR and line breaks.
  const header = page.slice(0, 600);
  const similarScript = chinese ? /[\u3400-\u9fff]{4}/ : /[a-z]{5}/;
  const evidence = header.length >= min ? header : known;
  if (evidence.length < min || !similarScript.test(evidence)) return false;
  let hits = 0;
  for (let i=0; i<candidate.length-3; i++) {
    const fragment = candidate.slice(i,i+4);
    if (header.includes(fragment) || known.includes(fragment)) hits++;
  }
  return hits / (candidate.length - 3) < 0.3;
}

export function checkAnalysis(text, source) {
  const {overview,analysis} = splitAnalysis(text);
  const title = compact(declaredTitle(text, analysis, source?.requireTitle));
  const missing = !title || placeholder.test(title);
  if (!missing && conflicts(title, source)) {
    return { code:"identity", reason:"回答中的题名与原论文不符，请核对 PDF 首页和原始回答。" };
  }
  const lead = text.slice(0, 200);
  if (noAttachment(text) || noAttachment(overview) || noAttachment(analysis)
      || (!overview && /(?:pdf|附件)/i.test(lead) && /无法|未收到|看不到|读不到|没|未能|缺少/.test(lead))
      || (overview && emptySection(overview)) || (analysis && emptySection(analysis))) {
    return { code:"unreadable", reason:"模型未读到 PDF 正文或仅返回空框架，请核对附件传递和原始回答。" };
  }
  if (!overview || !analysis) {
    return { code:"structure", reason:"缺少概览或解析，请在调用记录中核对原始回答。" };
  }
  if (source?.requireTitle && missing) {
    return { code:"identity", reason:"未返回可核对的论文原题，请对照 PDF 首页检查回答。" };
  }
  return null;
}
