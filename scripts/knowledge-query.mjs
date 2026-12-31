import { profileLabel } from "../src/analysisProfiles.mjs";
import { comparePapers } from "./knowledge-relations.mjs";
import { DatabaseSync } from "node:sqlite";
import { knowledgeRoot, sha, uuid } from "./knowledge-catalog.mjs";
import { currentIndex } from "./knowledge-index.mjs";

const sources = ["abstract","overview","analysis","guide","classify","value","digest","pdf"];
const actions = {
  related:["hash"], compare:["hashes","paperIds"],
  evidence:["id","hash","key","category","tag","year","venue","q","topic","source","kind","verification","method","benchmark","metric","model"],
  cards:["id","hash","source","q","category","tag","year","venue"],
  stats:[], list:["category","tag","year","source","missing","venue"],
  paper:["id","hash"], read:["id","hash","source","page"],
  search:["q","category","tag","source","year","venue","hash"],
  duplicates:["kind"], issues:[],
};
function fail(message,status=400) { throw Object.assign(new Error(message),{status}); }
function count(v,min,max,def) {
  if (v === undefined) return def;
  if (!/^\d+$/.test(v) || +v < min || +v > max) fail("分页或页码参数超出范围。");
  return +v;
}
function validate(action,opt) {
  if (!Object.hasOwn(actions,action)) fail("未知的查询。",404);
  for (const [k,v] of Object.entries(opt)) {
    if (!["library","offset","limit","generatedAt",...actions[action],...(["read","paper","evidence","cards","search"].includes(action)?["paperId"]:[])].includes(k) ||
        typeof v !== "string" || !v.trim() || v.length > (k==="hashes" ? 520 : k==="paperIds"?1024:256) || v.includes("\0")) fail("不支持的查询参数或参数值。");
  }
  if (opt.library && !uuid.test(opt.library)) fail("文献库 ID 格式错误。");
  if (opt.hash && !sha.test(opt.hash)) fail("需要完整附件 SHA-256。");
  if ((opt.id || ["paper","read"].includes(action)) && !/^(?:rd-)?[0-9a-f]{64}$/.test(opt.id)) fail("请提供完整论文 ID 或附件 SHA-256。");
  if (action === "search" && !opt.q) fail("请输入检索词。");
  if (action === "read" && !opt.source) fail("请选择要读取的来源。");
  if (action==="related" && !(opt.hash && opt.library)) fail("关联论文需要指定库和 PDF 指纹。");
  if (action==="compare") {
    const hashes=opt.hashes?.split(",") || [];
    if(opt.paperIds && (opt.paperIds.split(",").length!==hashes.length||opt.paperIds.split(",").some(x=>!x.trim())))fail("请逐一指定副本。");
    if (!opt.library || hashes.length<2 || hashes.length>8 || new Set(hashes).size!==hashes.length ||
        !hashes.every(h=>sha.test(h))) fail("请指定同库 2 至 8 个不同的附件指纹。");
  }
  if (opt.page && opt.source !== "pdf") fail("页码仅适用于 PDF。");
  if (opt.page) count(opt.page,1,1000000);
  for (const source of [opt.source,opt.missing]) {
    if (source && !sources.includes(source) && !(action === "search" && source === "metadata")) fail("来源无效。");
  }
  if (action === "evidence") {
    if (opt.kind && !["method","experiment","claim","limitation","opportunity"].includes(opt.kind)) fail("证据类型无效。");
    if (opt.verification && !["matched","page","unverified"].includes(opt.verification)) fail("核验状态无效。");
    if (opt.key && !sha.test(opt.key)) fail("请输入完整证据编号。");
    if (opt.source === "pdf") fail("要查看论文正文请使用 read 命令。");
    return;
  }
  if (opt.kind && !["exact","title","doi","arxiv"].includes(opt.kind)) fail("重复依据无效。");
}

function decode(row) {
  const result = {...row};
  for (const k of ["tags","suggestedTags","publication","titleAliases"]) if (row[k]) result[k] = JSON.parse(row[k]);
  for (const k of ["categorySuggested","primaryVersion"]) if (k in row) result[k] = !!row[k];
  return result;
}
function rowsPage(rows, offset, limit) {
  const items = rows.slice(offset,offset+limit);
  return {total:rows.length,items,next:offset+limit < rows.length ? offset+limit : null};
}

export function query(db,action,opt) {
  const offset = count(opt.offset,0,100000000,0);
  const limit = count(opt.limit,1,action === "read" ? 10 : 200,action === "read" ? 1 : 20);
  const all = (sql,...params) => db.prepare(sql).all(...params);
  const one = (sql,...params) => db.prepare(sql).get(...params);
  const stats = JSON.parse(one("SELECT value FROM meta WHERE key='stats'").value);
  if(opt.generatedAt!==undefined&&String(stats.generatedAt)!==opt.generatedAt)fail("索引已更新，请从第一页重新读取。",409);
  const scope = {generatedAt:stats.generatedAt,library:opt.library ?? null};
  if (opt.library && !stats.mirrors.some(m => m.libraryId === opt.library) &&
      !one("SELECT 1 FROM copies WHERE libraryId=? LIMIT 1",opt.library) &&
      !one("SELECT 1 FROM issues WHERE json_extract(json,'$.libraryId')=? LIMIT 1",opt.library))
    fail("本次索引没有该库。",404);
  if (action==="compare" || action==="related") {
    if (stats.relations==null) fail("请更新全库索引以生成论文关系。",409);
    if (action==="compare") return comparePapers(db,opt.library,opt.hashes.split(","),stats.generatedAt,opt.paperIds?.split(","));
    if (!one("SELECT 1 FROM copies WHERE libraryId=? AND hash=?",opt.library,opt.hash)) fail("本库没有该版本。",404);
    const rows=all("SELECT json FROM relations WHERE libraryId=? AND fromHash=? ORDER BY score DESC,hash",opt.library,opt.hash);
    return {...scope,...rowsPage(rows.map(r=>JSON.parse(r.json)),offset,limit)};
  }
  function groups(table) {
    const rows = [];
    for (const {json} of all("SELECT json FROM "+table)) {
      const d = JSON.parse(json);
      if (table === "issues") {
        if (!opt.library || opt.library === d.libraryId) rows.push(d);
        continue;
      }
      if (opt.kind && opt.kind !== d.kind) continue;
      if (opt.library) {
        d.copies = d.copies.filter(c => c.libraryId === opt.library);
        d.ids = [...new Set(d.copies.map(c => one("SELECT id FROM copies WHERE libraryId=? AND paperId=? AND hash=?",
          c.libraryId,c.paperId,c.hash).id))];
        if (d.kind === "exact" ? d.copies.length < 2 : d.ids.length < 2) continue;
      }
      rows.push(d);
    }
    return rows;
  }
  if (action === "issues" || action === "duplicates")
    return {...scope,...rowsPage(groups(action),offset,limit)};
  const columns=new Set(all("PRAGMA table_info(copies)").map(col=>col.name));
  const hasProfiles=columns.has("analysisProfile");
  // Old index generations remain readable until the next rebuild.
  const hasTitles=columns.has("titleZh") && columns.has("titleAliases");
  const titleText=hasTitles
    ? "c.title||' '||c.titleZh||' '||coalesce((SELECT group_concat(value,' ') FROM json_each(c.titleAliases)),'')"
    : "c.title";
  if (action === "stats") {
    const analysisProfiles=hasProfiles ? Object.fromEntries(all(
      "SELECT analysisProfile,count(distinct id) n FROM copies WHERE analysisProfile!=''"+
      (opt.library?" AND libraryId=?":"")+" GROUP BY analysisProfile",...(opt.library?[opt.library]:[])
    ).map(r=>[r.analysisProfile,r.n])) : undefined;
    const libraries = all("SELECT libraryId, count(*) AS copies, count(distinct hash) AS versions, count(distinct id) AS papers FROM copies GROUP BY libraryId");
    const coverage = Object.fromEntries(all("SELECT source,count(distinct id) AS n FROM documents"+
      (opt.library ? " WHERE libraryId=?" : "")+" GROUP BY source",...(opt.library ? [opt.library] : [])).map(r => [r.source,r.n]));
    if (coverage.digest && analysisProfiles) analysisProfiles[profileLabel("digest")]=coverage.digest;
    if (!opt.library) return {...stats,coverage,analysisProfiles,byLibrary:libraries};
    const counts = libraries.find(l => l.libraryId === opt.library) || {libraryId:opt.library,copies:0,versions:0,papers:0};
    const sourceCounts = Object.fromEntries(all("SELECT source,count(*) n FROM documents WHERE libraryId=? GROUP BY source",opt.library).map(r => [r.source,r.n]));
    return {...scope,...counts,coverage,analysisProfiles,sourceCounts,documents:Object.values(sourceCounts).reduce((a,b) => a+b,0),
      mirrors:stats.mirrors.filter(m => m.libraryId === opt.library),issues:groups("issues").length,duplicates:groups("duplicates").length};
  }

  const terms = ["1=1"], values = [];
  function where(sql,...args) { terms.push(sql); values.push(...args); }
  if (opt.library) where("c.libraryId=?",opt.library);
  if (opt.category) where("c.category=?",opt.category);
  if (opt.year) where("CAST(coalesce(json_extract(c.publication,'$.year'),c.year) AS TEXT)=?",opt.year);
  if (opt.venue) where("json_extract(c.publication,'$.venue')=? COLLATE NOCASE",opt.venue);
  if (opt.tag) where("(EXISTS (SELECT 1 FROM json_each(c.tags) WHERE value=? COLLATE NOCASE) OR EXISTS (SELECT 1 FROM json_each(c.suggestedTags) WHERE value=? COLLATE NOCASE))",opt.tag,opt.tag);
  if(opt.paperId)where("c.paperId=?",opt.paperId);
  if (opt.hash) where("c.hash=?",opt.hash);
  if (opt.id) {
    if (sha.test(opt.id)) where("c.hash=?",opt.id);
    else where("(c.id=? OR c.id IN (SELECT p.id FROM papers p,json_each(p.aliases) a WHERE a.value=?))",opt.id,opt.id);
  }
  const by = "c.id,c.libraryId,c.paperId,c.hash";
  const filter = () => terms.join(" AND ");
  if (action === "evidence") {
    if (stats.evidence == null) fail("请更新全库索引以生成证据。",409);
    for (const field of ["key","kind","verification","source"])
      if (opt[field]) where("t."+field+"=?",opt[field]);
    for (const field of ["benchmark","metric","model","method"]) if (opt[field]) {
      const match="instr(lower(coalesce(json_extract(t.json,'$."+field+"'),'')),lower(?))";
      if (field==="method") where("("+match+" OR (t.kind='method' AND instr(lower(json_extract(t.json,'$.text')),lower(?))))",opt[field],opt[field]);
      else where(match,opt[field]);
    }
    for (const word of [opt.q,opt.topic]) if (word)
      where("instr(lower(json_extract(t.json,'$.text')||' '||json_extract(t.json,'$.section')||' '||json_extract(t.json,'$.quote')),lower(?))",word);
    const sql=" FROM evidence t JOIN copies c USING(libraryId,paperId,hash) WHERE "+filter();
    const {total,papers}=one("SELECT count(*) AS total,count(distinct c.id) AS papers"+sql,...values);
    const items=all("SELECT t.json"+sql+" ORDER BY "+by+",CASE t.verification WHEN 'matched' THEN 0 WHEN 'page' THEN 1 ELSE 2 END,t.rowid LIMIT ? OFFSET ?",...values,limit,offset).map(r=>JSON.parse(r.json));
    return {...scope,total,papers,items,next:offset+limit<total ? offset+limit : null};
  }
  if (action === "cards") {
    if (!stats.cards && stats.cards!==0) fail("请先更新全库索引以生成知识卡。",409);
    if (opt.source) where("EXISTS (SELECT 1 FROM json_each(t.json,'$.sources') WHERE value=?)",opt.source);
    if (opt.q) where("instr(lower("+titleText+"||' '||c.authors||' '||c.category||' '||c.tags||' '||c.suggestedTags),lower(?)) OR EXISTS (SELECT 1 FROM json_each(t.json,'$.fields') f WHERE instr(lower(json_extract(f.value,'$.text')),lower(?)))",opt.q,opt.q);
    const sql=" FROM cards t JOIN copies c USING(libraryId,paperId,hash) WHERE "+terms.map(t=>"("+t+")").join(" AND ");
    const total=one("SELECT count(*) AS n"+sql,...values).n;
    const items=all("SELECT t.json"+sql+" ORDER BY "+by+" LIMIT ? OFFSET ?",...values,limit,offset).map(r=>JSON.parse(r.json));
    return {...scope,total,items,next:offset+limit<total ? offset+limit : null};
  }
  if (action === "list") {
    // A requested source must exist on the exact copy returned. A missing source
    // means that no version of this work has that material within the scope.
    if (opt.source) where("EXISTS (SELECT 1 FROM documents d WHERE d.libraryId=c.libraryId AND d.paperId=c.paperId AND d.hash=c.hash AND d.source=?)",opt.source);
    if (opt.missing) where("NOT EXISTS (SELECT 1 FROM documents d WHERE d.id=c.id AND d.source=?"+
      (opt.library ? " AND d.libraryId=c.libraryId" : "")+")",opt.missing);
    // Rank only lightweight keys. Fetch bodies for this page, never for all copies.
    const base=" FROM copies c WHERE "+filter();
    const total=one("SELECT count(DISTINCT c.id) AS n"+base,...values).n;
    const sql="WITH page AS (SELECT DISTINCT c.id"+base+" ORDER BY c.id LIMIT ? OFFSET ?) "+
      "SELECT c.* FROM page p JOIN copies c ON c.rowid=(SELECT c.rowid FROM copies c WHERE c.id=p.id AND "+filter()+
      " ORDER BY (c.browserId!='') DESC,(c.titleSource!='filename') DESC,c.primaryVersion DESC,"+by+" LIMIT 1) ORDER BY p.id";
    const items=all(sql,...values,limit,offset,...values).map(({abstract,...r})=>decode(r));
    return {...scope,total,items,next:offset+limit<total?offset+limit:null};
  }
  if (action === "paper") {
    const copies = all("SELECT c.* FROM copies c WHERE "+filter()+" ORDER BY "+by,...values);
    if (!copies.length) fail("当前范围内没有这篇文献。",404);
    for (const copy of copies) copy.sources = all(
      "SELECT source,count(*) AS count FROM documents WHERE libraryId=? AND paperId=? AND hash=? GROUP BY source",
      copy.libraryId,copy.paperId,copy.hash);
    return {...scope,id:copies[0].id,...rowsPage(copies.map(decode),offset,limit)};
  }
  const ref = "c.id,c.libraryId,c.paperId,c.hash,c.title"+(hasProfiles?",c.analysisProfile":"");
  const from = " FROM copies c JOIN documents d USING(libraryId,paperId,hash) WHERE ";
  if (action === "read") {
    where("d.source=?",opt.source);
    if (opt.page) where("d.locator=?",String(+opt.page));
    const total = one("SELECT count(*) AS n"+from+filter(),...values).n;
    const items = all("SELECT "+ref+",d.source,d.locator,d.text"+from+filter()+
      " ORDER BY "+by+",CAST(d.locator AS INTEGER),d.locator LIMIT ? OFFSET ?",...values,limit,offset);
    return {...scope,total,items,next:offset+limit<total ? offset+limit : null};
  }

  // Location and source travel with every hit. Do not import notes or raw model receipts.
  const phrase = opt.q.trim();
  const queries=[],args=[];
  const find=(text,columns,relation)=>{
    queries.push("SELECT "+ref+(hasTitles?",c.titleZh,c.titleAliases":"")+","+columns+","+text+" AS body,instr(lower("+text+"),lower(?)) AS pos"+relation+filter());
    args.push(phrase,...values);
  };
  if (!opt.source || opt.source === "metadata") {
    const text = titleText+"||' '||c.authors||' '||c.category||' '||c.tags||' '||c.suggestedTags||' '||c.arxiv||' '||c.doi||' '||coalesce(json_extract(c.publication,'$.venue'),'')";
    find(text,"'metadata' AS source,'catalog' AS locator"," FROM copies c WHERE ");
  }
  if (opt.source !== "metadata") {
    if (opt.source) where("d.source=?",opt.source);
    find("d.text","d.source,d.locator",from);
  }
  const fromHits=" FROM ("+queries.join(" UNION ALL ")+") WHERE pos>0";
  const counts=one("SELECT count(*) total,count(DISTINCT id) papers"+fromHits,...args);
  const items=all("SELECT id,libraryId,paperId,hash,title,"+(hasTitles?"titleZh,titleAliases,":"")+(hasProfiles?"analysisProfile,":"")+
    "source,locator,substr(body,max(1,pos-80),320) AS excerpt"+fromHits+
    " ORDER BY id,source,libraryId,hash,CASE WHEN source='pdf' THEN CAST(locator AS INTEGER) END,locator,paperId LIMIT ? OFFSET ?",...args,limit,offset).map(decode);
  return {...scope,...counts,items,next:offset+limit<counts.total?offset+limit:null};
}

export async function queryIndex(action,opt={},root=knowledgeRoot()) {
  validate(action,opt);
  const current = await currentIndex(root);
  if (!current) fail("尚未建库，请先在研读台设置里更新全库索引。",409);
  const db = new DatabaseSync(current.dbPath,{readOnly:true});
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
    const result=query(db,action,opt);
    if (["search","read","evidence"].includes(action)) {
      for(const hit of result.items) {
        if (hit.source==="digest") hit.sourceProfile=profileLabel("digest");
        if (hit.source==="analysis" || hit.source==="overview") hit.sourceProfile=hit.analysisProfile || "legacy";
        delete hit.analysisProfile;
      }
    }
    return result;
  } finally { db.close(); }
}
