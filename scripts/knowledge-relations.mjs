// Relationships are local, inspectable similarity signals, never citation claims.
function terms(value) {
  return String(value || "").split(/[、，,；;|\n]+/).map(v=>v.trim()).filter(v=>v.length>=2 && v.length<=64 && !/^(?:未知|暂无|不适用|未分类|无依据|未提及)$/i.test(v));
}
function features(card,measures) {
  const all=new Map();
  function add(type,label,weight) {
    if (!label || label==="未分类") return;
    const id=type+"/"+label.normalize("NFKC").toLowerCase().replace(/\s+/g,"");
    if (!all.has(id)) all.set(id,{type,label,weight});
  }
  add("方向",card.category,1);
  for (const tag of [...card.tags,...card.suggestedTags]) add("主题",tag,4);
  for (const s of terms(card.fields.mechanism?.text)) add("机制",s,6);
  for (const s of terms(card.fields.environment?.text)) add("环境",s,2);
  for (const row of measures) for (const s of terms(row.name)) add("评测平台",s,5);
  return all;
}

export function indexRelations(db) {
  const read=db.prepare("SELECT json FROM cards WHERE libraryId=? ORDER BY hash,paperId");
  const benchmarks=db.prepare("SELECT DISTINCT json_extract(json,'$.benchmark') AS name FROM evidence WHERE libraryId=? AND hash=? AND kind='experiment'");
  const insert=db.prepare("INSERT INTO relations VALUES(?,?,?,?,?)");
  let links=0;
  for (const {libraryId} of db.prepare("SELECT DISTINCT libraryId FROM cards").all()) {
    const groups=new Map();
    for(const {json} of read.all(libraryId)){
      const work=JSON.parse(json);
      if(!groups.has(work.hash))groups.set(work.hash,[]);
      groups.get(work.hash).push(work);
    }
    const works=[...groups.values()].map(copies=>copies[0]);
    const ids=hash=>groups.get(hash).map(c=>c.paperId);
    const documents=new Map(), inverted=new Map();
    for (const work of works) {
      const keys=new Map();
      const measures=benchmarks.all(libraryId,work.hash);
      for(const copy of groups.get(work.hash))for(const [k,v] of features(copy,measures))keys.set(k,v);
      documents.set(work.hash,keys);
      for (const key of keys.keys()) {
        if (!inverted.has(key)) inverted.set(key,[]);
        inverted.get(key).push(work);
      }
    }
    for (const work of works) {
      const related=new Map();
      for (const [key,{type,label,weight}] of documents.get(work.hash)) {
        const list=inverted.get(key);
        const value=weight*(1+Math.log((1+works.length)/(1+list.length)));
        for (const candidate of list) {
          if (candidate.hash===work.hash || candidate.id===work.id) continue;
          if (!related.has(candidate.hash)) related.set(candidate.hash,{target:candidate,score:0,signals:[]});
          const relation=related.get(candidate.hash);
          relation.score+=value;
          relation.signals.push({value,reason:"共同"+type+" · "+label});
        }
      }
      // Show the strongest matching edition of each work. Do not count two PDFs as two related works.
      const seen=new Set();
      for (const {target,score,signals} of [...related.values()].sort((a,b)=>b.score-a.score || a.target.hash.localeCompare(b.target.hash))) {
        if (seen.has(target.id)) continue;
        seen.add(target.id);
        const {id,hash,paperId,title}=target;
        const reasons=signals.sort((a,b)=>b.value-a.value).slice(0,6).map(s=>s.reason);
        const row={libraryId,fromId:work.id,fromHash:work.hash,fromPaperIds:ids(work.hash),paperIds:ids(hash),id,hash,paperId,title,reasons,score:+score.toFixed(3),type:"similarity"};
        insert.run(libraryId,work.hash,hash,row.score,JSON.stringify(row));
        links++;
        if (seen.size>=50) break;
      }
    }
  }
  return links;
}

const names={problem:"问题",motivation:"动机",method:"方法",mechanism:"机制",environment:"环境",results:"主要结果",limitations:"局限",opportunity:"研究问题候选"};
const status={matched:"短引唯一命中",page:"仅页码",unverified:"未核查"};
const sourceNames={analysis:"精读",guide:"导读",abstract:"摘要",overview:"概览",classify:"分类",digest:"导读增强（未读全文）",value:"价值分析"};
const md=v=>String(v??"").replace(/\s+/g," ").replace(/([\\|\x60*_~<>\[\]])/g,"\\$1");
function representative(records) {
  const counts={}, selected=[];
  const score=r=> (r.verification==="matched"?6:r.verification==="page"?2:0) +
    (r.result?4:0)+(r.benchmark?2:0)+(r.metric?1:0)+(r.baseline?2:0)+(r.conditions?1:0);
  for (const r of records) counts[r.kind]=(counts[r.kind]||0)+1;
  for (const kind of ["method","experiment","claim","limitation","opportunity"]) {
    const ordered=records.filter(r=>r.kind===kind).sort((a,b)=>score(b)-score(a));
    selected.push(...ordered.slice(0,kind==="experiment"?3:1));
  }
  return {counts,evidence:selected};
}

export function comparePapers(db,library,hashes,generatedAt,paperIds) {
  const card=db.prepare("SELECT json FROM cards WHERE libraryId=? AND hash=?");
  const rows=db.prepare("SELECT json FROM evidence WHERE libraryId=? AND hash=? AND paperId=?");
  const items=hashes.map((hash,i)=>{
    const found=card.all(library,hash).filter(r=>!paperIds||JSON.parse(r.json).paperId===paperIds[i]);
    if (found.length!==1) throw Object.assign(Error("当前库内有附件缺失或重复，请核对版本并用 paperIds 指定副本。"),{status:409});
    const c=JSON.parse(found[0].json);
    const selected=representative(rows.all(library,hash,c.paperId).map(r=>JSON.parse(r.json)));
    return {...c,...selected};
  });
  const lines=["# 论文对比","", "索引日期 "+new Date(generatedAt).toISOString()+" · 文献库 "+library,"",
    "按附件版本并列。字段为空表示未提取到相应材料。差异与共现只供查证，比较数值前请校对模型、样本、预算和评价协议。","",
    "| 维度 | "+items.map(c=>md(c.title)).join(" | ")+" |","| --- |"+" --- |".repeat(items.length)];
  for (const [key,name] of Object.entries(names)) {
    const parts=items.map(({fields})=>{
      const f=fields[key];
      return f ? md(f.text)+"（"+sourceNames[f.source]+(f.page?" · 第 "+f.page+" 页":"")+"）":"—";
    });
    lines.push("| "+name+" | "+parts.join(" | ")+" |");
  }
  lines.push("","## 代表性记录与定位","", "短引唯一命中仅表示文字位置可追溯。不同研究设置下的得分不能直接排名。");
  for (const item of items) {
    lines.push("","### "+md(item.title),"","论文 "+item.id+" · 副本 "+item.paperId+" · SHA-256 "+item.hash,"");
    if (!item.evidence.length) lines.push("没有可用的结构化记录。");
    for (const r of item.evidence) {
      lines.push("- "+md(r.text)+"  ","  "+md([sourceNames[r.source],r.section,r.page?"第 "+r.page+" 页":"",status[r.verification],r.locator].filter(Boolean).join(" · "))+" · "+r.key);
      if (r.quote) lines.push("  > "+md(r.quote));
    }
  }
  return {items,generatedAt,markdown:lines.join("\n")+"\n"};
}
