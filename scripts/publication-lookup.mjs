import {setTimeout as delay} from "node:timers/promises";

// Serialize requests per origin across imports and manual refreshes.
const services = {
  Crossref: {base:"https://api.crossref.org/works", interval:1000},
  arXiv: {base:"https://export.arxiv.org/api/query", interval:3100},
  OpenReview: {base:"https://api2.openreview.net/notes/search", interval:3200},
};

function request(service, path, fetcher) {
  const host = services[service];
  const run = async () => {
    if (host.blocked > Date.now()) throw new Error(service+" 限流，请稍后重试");
    if (host.next > Date.now()) await delay(host.next-Date.now());
    host.next = Date.now()+host.interval;
    try {
      const res = await fetcher(host.base+path, {
        signal:AbortSignal.timeout(10000), redirect:"error",
        headers:{"User-Agent":"ResearchDesk/1.0 (publication metadata lookup)"},
      });
      if (res.status===404 && service==="Crossref" && path.startsWith("/")) return null;
      if (res.status===429) host.blocked=Date.now()+1000*(Number(res.headers?.get("retry-after"))||60);
      if (!res.ok) throw new Error("HTTP "+res.status);
      return service==="arXiv" ? await res.text() : await res.json();
    } catch (err) {
      throw new Error(service+" 查询失败（"+(err.name==="TimeoutError"?"请求超时":err.message)+"）");
    }
  };
  const result = (host.last ?? Promise.resolve()).then(run);
  host.last = result.then(()=>{},()=>{});
  return result;
}

const clean = s => String(s??"").replace(/<[^>]*>/g," ").replace(/&amp;/g,"&")
  .replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/\s+/g," ").trim();
const key = s => clean(s).normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
const doiOf = s => String(s??"").trim().match(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/[\w.();:/+-]+)$/i)?.[1].toLowerCase();
const arxivOf = s => String(s??"").trim().match(/^(?:https?:\/\/arxiv\.org\/(?:abs|pdf)\/|arxiv:\s*|10\.48550\/arxiv\.)?(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?$/i)?.[1];
const yearOf = s => Number(String(s).match(/\b(?:19|20)\d{2}\b/)?.[0])||null;
const query = args => "?"+new URLSearchParams(args);
const first = authors => clean(Array.isArray(authors)?authors[0]:authors).split(/[,，;；]|\band\b|\bet al\b/i)[0].trim();

function matches(paper, title, author, exactId=false) {
  if (!key(title) || (paper.title && key(paper.title)!==key(title))) return false;
  if (!paper.author) return exactId || paper.longTitle;
  const a=key(paper.author), b=key(author);
  if (a===b) return true;
  const [given,...rest] = clean(author).split(" ");
  const [local,...family] = paper.author.split(" ");
  return !!rest.length && key(rest.join(""))===key(family.join("")) &&
    (key(given).length===1 || key(local).length===1) && a[0]===b[0];
}

const names = [
  [/North American Chapter of the Association for Computational Linguistics/i,"NAACL"],
  [/European Chapter of the Association for Computational Linguistics/i,"EACL"],
  [/Association for Computational Linguistics/i,"ACL"],
  [/Empirical Methods in Natural Language Processing/i,"EMNLP"],
  [/Advances in Neural Information Processing Systems/i,"NeurIPS"],
  [/International Conference on Learning Representations/i,"ICLR"],
  [/International Conference on Machine Learning\b/i,"ICML"],
  [/Conference on Computer Vision and Pattern Recognition/i,"CVPR"],
  [/International Conference on Computer Vision/i,"ICCV"],
  [/European Conference on Computer Vision/i,"ECCV"],
  [/European Conference on Artificial Intelligence/i,"ECAI"],
  [/International Conference on Multimedia\b/i,"ACM Multimedia"],
  [/Human Factors in Computing Systems/i,"CHI"],
  [/Transactions on Machine Learning Research/i,"TMLR"],
  [/Transactions on Audio,? Speech,? and Language Processing/i,"IEEE TASLP"],
  [/Interactive, Mobile, Wearable and Ubiquitous Technologies/i,"ACM IMWUT"],
];
const shortNames = ["NAACL","EACL","AACL","EMNLP","NeurIPS","ICLR","ICML","AAAI","CVPR","ECCV","ICCV","ECAI","ICME","CHI","COLM","IJCAI","AAMAS","MLSys","TMLR","ACL"];

function venueInfo(label, journal=false) {
  const match = shortNames.find(n=>new RegExp("\\b"+n+"\\b","i").test(label)) ??
    names.find(([pattern])=>pattern.test(label))?.[1];
  const venue = match==="ICME" ? "IEEE ICME" : match||label;
  if (/workshops?\b/i.test(label)) return {venue:label,type:"工作坊"};
  if (/\bfindings\b/i.test(label)) return {venue:match==="CVPR"?"CVPR Findings":"Findings of "+venue,type:"Findings"};
  if (/system demonstrations?/i.test(label)) return {venue:venue+" · Demo",type:"系统演示"};
  if (/evaluations? and datasets|E&D\b/i.test(label)) return {venue,type:"评测与数据集赛道"};
  if (/datasets and benchmarks/i.test(label)) return {venue,type:"数据集与基准赛道"};
  return {venue,type:journal?"期刊论文":/long papers/i.test(label)?"主会长文":"主会论文"};
}

function crossref(item, paper, doi) {
  const id=doiOf(item.DOI), title=clean(item.title?.[0]), label=clean(item["container-title"]?.[0]);
  const lead=item.author?.[0], author=lead?.name || [lead?.given,lead?.family].filter(Boolean).join(" ");
  if (!id || (doi && id!==doi) || !label || !["proceedings-article","journal-article","book-chapter"].includes(item.type) ||
      /\barxiv\b|\bcorr\b|preprints?/i.test(label) || !matches(paper,title,author,!!doi)) return null;
  const journal=item.type==="journal-article";
  const year=(!journal && (yearOf(item.event?.start?.["date-parts"]?.[0]?.[0])||yearOf(label))) ||
    yearOf((item.published||item.issued||item["published-online"]||item["published-print"])?.["date-parts"]?.[0]?.[0]);
  if (!year) return null;
  const info=venueInfo(label,journal);
  if (item.type==="book-chapter" && info.venue===label && info.type!=="工作坊") info.type="书籍章节";
  return {...info,status:"已出版",year,source:"https://doi.org/"+id,proof:"Crossref 出版题录",doi:id,publishedTitle:title};
}

function openReview(note, paper) {
  const c=note.content, label=clean(c?.venue?.value), id=c?.venueid?.value;
  const author=c?.authors?.value?.[0], title=clean(c?.title?.value);
  if (!/^[\w-]+$/.test(note.id) || !matches(paper,title,author?.fullname||author) ||
      !label || /submission|reject|withdraw|under review|desk[- ]?reject/i.test(label)) return null;
  // Match only final venue IDs, never a submission, decision, or review referencing a paper.
  const source="https://openreview.net/forum?id="+note.id;
  if (id==="TMLR" && label==="Accepted by TMLR" && note.pdate) {
    const year=yearOf(new Date(note.pdate).getUTCFullYear());
    if (year) return {source,year,status:"已出版",venue:"TMLR",type:"期刊论文",proof:"OpenReview 期刊发表记录",publishedTitle:title};
  }
  const v=id?.match(/^(?:[\w.-]+\/)?([\w.-]+)\/(20\d\d)\/(Conference|Evaluations_and_Datasets_Track|Datasets_and_Benchmarks_Track|Workshop\/[\w.-]+)$/i);
  if (!v || (yearOf(label) && yearOf(label)!==Number(v[2]))) return null;
  const workshop=/^Workshop\//i.test(v[3]);
  const info=workshop ? {venue:v[1].split(".")[0]+" · "+v[3].split("/")[1].replaceAll("_"," "),type:"工作坊"} : venueInfo(label);
  return {...info,source,status:workshop?"工作坊已列出":"会议已列出",year:Number(v[2]),publishedTitle:title,
    proof:workshop?"OpenReview 工作坊记录":"OpenReview 会议记录"};
}

function arxivEntry(xml, paper, arxiv) {
  if (!/<feed\b/.test(xml) || !/<\/feed>/.test(xml)) throw new Error("arXiv 未返回有效题录");
  const candidates=[];
  for (const [,body] of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/g)) {
    const field = tag => clean(body.match(new RegExp("<"+tag+"(?:\\s[^>]*)?>([\\s\\S]*?)</"+tag+">"))?.[1]);
    const id=arxivOf(field("id")),title=field("title"),author=field("name");
    if (title==="Error") throw new Error("arXiv 无法处理查询");
    if (id && (!arxiv || arxiv===id) && matches(paper,title,author,!!arxiv)) {
      candidates.push({title,author,arxiv:id,doi:doiOf(field("arxiv:doi")),
        journal:field("arxiv:journal_ref"),comment:field("arxiv:comment")});
    }
  }
  return candidates.length>1 ? "ambiguous" : candidates[0];
}

function arxivRecord(entry) {
  const {arxiv,title,journal,comment}=entry;
  const source="https://arxiv.org/abs/"+arxiv;
  const label=journal || comment.match(/^(?:accepted (?:to|at|by|for)|published (?:in|at))\s+([^.;\n]+)/i)?.[1];
  if (label && yearOf(label) && !/submit|submission|review|withdraw|reject|preprint/i.test(label)) {
    const info=venueInfo(label);
    return {arxiv,source,status:"作者自述",venue:info.venue,year:yearOf(label),
      type:info.type==="主会论文"?"会议录用自述":info.type,proof:"arXiv 作者填写的发表信息",note:label.slice(0,180)};
  }
  const technical=/\btechnical report\b/i.test(title) || /^technical report\b/i.test(comment);
  return {arxiv,source,year:null,status:technical?"技术报告":"仅查到预印本",type:technical?"技术报告":"预印本",
    venue:"arXiv",proof:"arXiv 题录"};
}

export async function lookupPublication({title,authors,arxiv,doi}, fetcher=fetch) {
  const normal=key(title);
  const longTitle=normal.length>=32 || (normal.match(/\p{Script=Han}/gu)||[]).length>=18;
  const paper={title:clean(title),author:first(authors),longTitle};
  const identifier=doiOf(doi), fromDoi=arxivOf(identifier), aid=arxivOf(arxiv)||fromDoi;
  if ((doi && !identifier) || (arxiv && !arxivOf(arxiv)) || (fromDoi && aid!==fromDoi)) return null;
  if (!aid && !identifier && (normal.length<10 || (!paper.author && !longTitle))) return null;
  const get=(service,path)=>request(service,path,fetcher);
  const errors=[];
  async function optional(fn) {
    try {return await fn()} catch (err) {errors.push(err.message);return null}
  }
  let entry;
  if ((!identifier || fromDoi) && (aid || paper.title)) {
    const args=aid ? {id_list:aid} : {search_query:'ti:"'+paper.title.replace(/["\\]/g," ")+'"',max_results:5};
    const load=async()=>arxivEntry(await get("arXiv",query(args)),paper,aid);
    entry=await optional(load);
    if (entry==="ambiguous" || (aid && !entry && !errors.length)) return null;
    // A failed identifier service may fall back to an independently verifiable
    // exact title. Never query another provider using a missing or short title.
    if (!entry && (normal.length<10 || (!paper.author && !longTitle))) {
      if (errors.length) throw new Error(errors.join("。"));
      return null;
    }
    if (entry) {
      paper.title=entry.title;
      paper.author=entry.author;
    }
  }
  function result(record) {
    if (!record && errors.length) throw new Error(errors.join("。"));
    if (!record) return null;
    if (entry) record.arxiv=entry.arxiv;
    // Some DOI records expose the book series only. Use the linked arXiv
    // journal reference to identify the conference, keeping both sources clear.
    if (record.type==="书籍章节" && entry?.doi===record.doi && yearOf(entry.journal)===record.year) {
      const info=venueInfo(entry.journal);
      if (info.venue!==entry.journal) {
        Object.assign(record,info);
        record.proof="Crossref 出版题录，会议名据 arXiv 同 DOI 的发表信息";
      }
    }
    if (errors.length) record.note=[record.note,...errors].filter(Boolean).join("。");
    return record;
  }
  const exact=fromDoi ? entry?.doi : identifier||entry?.doi;
  const path=exact ? "/"+encodeURIComponent(exact) : query({"query.title":paper.title,rows:8,
    select:"DOI,title,author,container-title,type,published,issued,event"});
  const records=await optional(async()=>{
    const data=await get("Crossref",path);
    if (!data && exact) return [];
    const items=exact ? [data.message] : data.message?.items;
    if (!Array.isArray(items) || !items.every(i=>!!i?.DOI)) throw new Error("Crossref 未返回有效题录");
    return items.map(i=>crossref(i,paper,exact)).filter(Boolean);
  });
  const formal=records?.filter(r=>r.type!=="工作坊")||[];
  if (formal.length===1) {
    const record=formal[0];
    if (record.type==="书籍章节" && identifier && !fromDoi) {
      const args=aid ? {id_list:aid} : {search_query:'ti:"'+record.publishedTitle.replace(/["\\]/g," ")+'"',max_results:5};
      const linked=await optional(async()=>arxivEntry(await get("arXiv",query(args)),paper,aid));
      if (linked?.doi===record.doi) entry=linked;
    }
    return result(record);
  }
  if (formal.length>1 || (identifier && !fromDoi && !records?.length)) return result(null);
  if (!paper.title) return result(records?.length===1 ? records[0] : null);
  const listed=await optional(async()=>{
    const data=await get("OpenReview",query({term:paper.title,content:"title",limit:10}));
    if (!Array.isArray(data?.notes)) throw new Error("OpenReview 未返回有效题录");
    return data.notes.map(n=>openReview(n,paper)).filter(Boolean);
  });
  const conference=listed?.filter(r=>r.type!=="工作坊")||[];
  if (conference.length===1) return result(conference[0]);
  if (conference.length>1) return result(null);
  if (records?.length===1) return result(records[0]);
  if (listed?.length===1) return result(listed[0]);
  return result(entry ? arxivRecord(entry) : null);
}
