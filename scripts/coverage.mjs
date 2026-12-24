// Local, explicit batches over one frozen library. No model calls or background worker.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ensureDir, info, knowledgeRoot, sha, uuid } from "./knowledge-catalog.mjs";
import { currentIndex } from "./knowledge-index.mjs";

function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
const digest = data => createHash("sha256").update(data).digest("hex");
const normalize = value => value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
function integer(value, fallback, min, max) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) fail("批量或分页参数超出范围。");
  return value;
}

function plan({ library, topic, terms, hashes }) {
  if (typeof topic !== "string" || !topic.trim() || topic.length > 500) fail("请输入 500 字以内的研究题目。");
  if (terms === undefined || (Array.isArray(terms) && !terms.length))
    terms = topic.trim().split(/[\s,，。；;、?？!！]+/u).filter(Boolean);
  if (!Array.isArray(terms) || !terms.length || terms.length > 64 ||
      terms.some(t => typeof t !== "string" || !t.trim() || t.length > 500)) fail("请填写 1 至 64 个检索词。");
  if (hashes !== undefined && (!Array.isArray(hashes) || !hashes.length ||
      hashes.some(h => typeof h !== "string" || !sha.test(h)))) fail("选择部分论文时需提供非空的完整 PDF 指纹清单。");
  const created = Date.now();
  return {
    task: randomUUID(), library, topic: topic.trim(), terms: [...new Map(terms.map(t => [normalize(t),t.trim()])).values()],
    scope: hashes ? "selection" : "library", created, updated: created,
    total: 0, processed: 0, relevant: 0, matched: 0, missing: 0, support: 0, counter: 0, completed: false,
  };
}

async function taskFolder(root, library, create) {
  let dir = root;
  for (const part of ["", library, ".knowledge", "tasks"]) {
    dir = join(dir, part);
    const stat = await info(dir);
    if (stat && !stat.isDirectory()) fail("任务路径必须是普通目录。",409);
    if (!stat) {
      if (!create) return null;
      if (part !== ".knowledge" && part !== "tasks") fail("文献库不存在。",404);
      await ensureDir(dir);
    }
  }
  return dir;
}

const schema = `
  CREATE TABLE state(json TEXT);
  CREATE TABLE papers(n INTEGER PRIMARY KEY, id TEXT UNIQUE, paperId TEXT, hash TEXT, direction TEXT,
                      digest TEXT, finding TEXT, relevant INTEGER, matched INTEGER, missing INTEGER, support INTEGER, counter INTEGER);`;

// Iterate in ID order so that only one work and its versions are considered at once.
// Restrict to the requested PDF versions before ranking. Never substitute a different hash.
function* versions(index, library, hashes) {
  const selected = hashes && new Set(hashes);
  const unmatched = new Set(hashes);
  const rows = index.prepare(`SELECT c.id,c.paperId,c.hash,c.title,c.year,c.category,c.primaryVersion,a.json
    FROM copies c LEFT JOIN cards a USING(id,libraryId,paperId,hash)
    WHERE c.libraryId=? ORDER BY c.id,c.paperId,c.hash`);
  const count = index.prepare("SELECT count(*) n FROM evidence WHERE id=? AND libraryId=? AND paperId=? AND hash=?");
  let best, score;
  for (const { id, paperId, hash, title, year, category, primaryVersion, json } of rows.iterate(library)) {
    if (selected && !selected.has(hash)) continue;
    unmatched.delete(hash);
    if (best && best.id !== id) { yield best; best = null; }
    const card = json ? JSON.parse(json) : { id, libraryId:library, paperId, hash, title, year, category, sources:[], fields:{} };
    if (card.id !== id || card.libraryId !== library || card.paperId !== paperId || card.hash !== hash)
      fail("卡片与附件标识不一致，请重建索引。",409);
    const rank = [Number(card.sources.includes("analysis")), Object.keys(card.fields).length,
      count.get(id,library,paperId,hash).n, card.sources.length, primaryVersion];
    const diff = best ? rank.findIndex((v,i) => v !== score[i]) : -1;
    if (!best || (diff >= 0 && rank[diff] > score[diff])) { best = card; score = rank; }
  }
  if (unmatched.size) fail("当前库的索引缺少所选 PDF 共 " + unmatched.size + " 份，请更新索引再创建任务。",409);
  if (best) yield best;
}

async function createTask(root, base, task, hashes) {
  const current = await currentIndex(root);
  if (!current) fail("请先建立知识索引。",409);
  const dir = join(base,task.task);
  const building = join(dir,"building.sqlite");
  const index = new DatabaseSync(current.dbPath, { readOnly:true });
  try {
    index.exec("PRAGMA trusted_schema=OFF; BEGIN");
    if (index.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table' AND name IN ('cards','evidence')").get().n !== 2)
      fail("当前索引还没有卡片和证据表，请先重建。",409);
    task.generatedAt = JSON.parse(index.prepare("SELECT value FROM meta WHERE key='stats'").get().value).generatedAt;
    const evidence = index.prepare("SELECT json FROM evidence WHERE id=? AND libraryId=? AND paperId=? AND hash=? ORDER BY rowid");
    await mkdir(dir);
    try {
      const db = new DatabaseSync(building);
      try {
        db.exec("BEGIN;" + schema);
        const insert = db.prepare("INSERT INTO papers(n,id,paperId,hash,direction,digest) VALUES(?,?,?,?,?,?)");
        for (const card of versions(index,task.library,hashes)) {
          const { id, paperId, hash, category } = card;
          const records = evidence.all(id,task.library,paperId,hash).map(e => JSON.parse(e.json));
          const data = JSON.stringify({ card, evidence:records });
          const n = ++task.total;
          await writeFile(join(dir,n + ".json"),data,{ flag:"wx", mode:0o600 });
          insert.run(n,id,paperId,hash,category || "未分类",digest(data));
        }
        if (!task.total) fail("索引中没有可纳入的论文。",409);
        db.prepare("INSERT INTO state VALUES(?)").run(JSON.stringify(task));
        db.exec("COMMIT");
      } finally { db.close(); }
      // Publishing progress last keeps a partially created snapshot out of the task list.
      await rename(building,join(dir,"progress.sqlite"));
      return task;
    } catch (e) {
      for (let n=1; n<=task.total; n++) await unlink(join(dir,n + ".json")).catch(() => {});
      await unlink(building).catch(() => {});
      await rmdir(dir).catch(() => {});
      throw e;
    }
  } finally { index.close(); }
}

const stats = ["relevant","matched","missing","support","counter"];
const comparison = ["method","benchmark","conditions","metric","baseline","result","model","training","dataset",
  "intervention","ablation","cost","reproducibility","assumption","failure"];
const negative = /局限|未能|无法|不显著|无显著|未显著|不支持|失效|恶化|退化|下降|低于|失败|未改善|\b(?:fails?|failed|worse|lower|decline|underperform\w*|no improvement|not significant)\b/i;
function classify({kind,text,result}) {
  if (kind === "limitation" || kind === "limitations") return "counter";
  if (!["results","experiment","claim"].includes(kind)) return "context";
  return negative.test(text + " " + (result || "")) ? "counter" : "support";
}

function examine(n, { card, evidence }, terms) {
  const { id, libraryId, paperId, hash, title, year, category, fields, sources } = card;
  const clues = [], hits = new Set(), gaps = [];
  function inspect(row) {
    const text = normalize([row.text,row.quote,...comparison.map(k => row[k])].filter(Boolean).join("\n"));
    const found = terms.filter(t => text.includes(normalize(t)));
    if (!found.length) return;
    for (const t of found) hits.add(t);
    clues.push({ ...row, role:classify(row), terms:found });
  }
  inspect({kind:"metadata",source:"catalog",text:[title,category,...(card.tags || []),...(card.suggestedTags || [])].filter(Boolean).join(" · ")});
  for (const [kind,field] of Object.entries(fields)) inspect({ ...field,kind });
  for (const row of evidence) inspect(row);
  const relevant = hits.size > 0;
  const matched = clues.some(quoteMatch);
  if (!Object.keys(fields).length && !evidence.length) gaps.push("仅有题录或缺少可提取的卡片及证据");
  else if (relevant && !clues.some(c => c.kind !== "metadata")) gaps.push("仅题录或分类标签命中");
  const missing = gaps.length > 0;
  if (relevant && !matched) gaps.push("缺少与命中线索对应的 PDF 短引匹配");
  return {n,id,libraryId,paperId,hash,title,year,category:category || "未分类",sources,relevant,matched,missing,hits:[...hits],clues,gaps};
}

function quoteMatch(c) {
  return c.verification === "matched" && Number.isInteger(c.page) && c.page > 0 && !!c.quote?.trim();
}

// Render excerpts as text only. Complete unabridged evidence remains accessible via items.
function md(text, limit = 220) {
  const value = String(text || "").replace(/\s+/gu," ").trim();
  const shown = value.length > limit ? value.slice(0,limit) + "…" : value;
  return shown.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replace(/([\\|*_\x60\[\]~$])/g,"\\$1");
}
const labels = {support:"支持候选",counter:"反例候选",context:"线索"};
const sourceNames = {analysis:"研读解析",overview:"概览",abstract:"摘要",guide:"外部导读",catalog:"题录及分类",digest:"导读增强（未读全文）",classify:"分类稿",value:"价值分析"};
function excerpt(n,c) {
  const proof = quoteMatch(c) ? "PDF 短引命中，待人工核实" : c.verification === "page" ? "仅定位到页" : "未核实";
  const ref = [sourceNames[c.source] || c.source,c.section,c.page ? "第 " + c.page + " 页" : "",proof].filter(Boolean);
  const quote = c.quote ? " · 引文「" + md(c.quote,120) + "」" : "";
  return "P" + n + " · " + md(c.text) + quote + "（" + md(ref.join(" · ")) + "）";
}
function comparisonHint(a,b) {
  const axes = [
    ["benchmark","评测平台"],["conditions","实验条件"],["metric","指标"],
    ["baseline","基线"],["method","方法"],["result","结果"],
  ];
  const diff = axes.filter(([k]) => a[k] && b[k] && a[k] !== b[k])
    .map(([k,label]) => label + "分别为「" + md(a[k],60) + "」与「" + md(b[k],60) + "」");
  return diff.length ? diff.join("，") + "。需核对这些差异是否影响可比性。" :
    "两条线索没有可直接对照的字段差异，请回查原文中的任务、样本与指标口径。";
}
function report(db,t) {
  const groups = new Map();
  for (const row of db.prepare("SELECT direction,count(*) total FROM papers GROUP BY direction ORDER BY direction").iterate())
    groups.set(row.direction,{total:row.total,processed:0,relevant:0,matched:0,missing:0,support:0,counter:0,examples:[]});
  const lines = [
    "# " + md(t.topic,500), "",
    (t.completed ? "全量筛查已完成" : "阶段报告，尚未完成全量筛查") + " · 已处理 " + t.processed + " / " + t.total +
      " 篇，主题命中 " + t.relevant + " 篇，其中 PDF 短引命中 " + t.matched + " 篇。材料不足 " + t.missing + " 篇。",
    "", "任务 " + t.task + " · 文献库 " + t.library + " · " + (t.scope === "library" ? "全库" : "指定论文"),
    "", "索引快照 " + new Date(t.generatedAt).toISOString() + " · 进度更新 " + new Date(t.updated).toISOString(),
    "", "检索词 " + t.terms.map(term => md(term,500)).join(" / "), "",
    "每项工作按论文 ID 去重，优先选有解析且材料丰富的版本。逐篇检查题录、标签、卡片与证据，任一检索词按字面命中即纳入线索。未逐页检索 PDF，未调用模型。未命中也可能源自同义词、语言差异或材料缺失。",
    "", "结果、实验和主张列为支持候选，局限和含负向措辞的结果列为反例候选。两类可重叠，方向需结合研究假设人工判读。材料不足包括无可用卡片正文和证据，或仅题录与分类标签命中。",
    "", "PDF 短引命中只表示已在对应页面匹配引文。此流程未记录人工核实结果，不能据此确认论证、数字或因果关系。",
    "", "## 方向覆盖", "", "| 研究方向 | 处理 / 总篇数 | 主题命中 | 支持候选 | 反例候选 | PDF 短引命中 | 材料不足 |",
    "|---|---:|---:|---:|---:|---:|---:|",
  ];
  const details = [];
  let last;
  for (const {finding} of db.prepare("SELECT finding FROM papers WHERE finding IS NOT NULL ORDER BY direction,n").iterate()) {
    const row = JSON.parse(finding);
    const {n,title,category,id,hash,sources,hits,gaps,clues} = row;
    const g = groups.get(category);
    g.processed++;
    for (const key of ["relevant","matched","missing"]) if (row[key]) g[key]++;
    if (last !== category) { details.push("### " + md(category),""); last=category; }
    details.push("#### P" + n + " · " + md(title), "",
      "论文 " + md(id) + " · PDF " + md(hash), "",
      "材料 " + (sources.map(s => md(sourceNames[s] || s)).join("、") || "仅题录") +
      " · " + (hits.length ? "命中 " + md(hits.join(" / ")) : "未命中") + (gaps.length ? " · " + gaps.join("，") : ""), "");
    // Show one traceable example per role. Keep every hit in the per-paper record.
    for (const role of Object.keys(labels)) {
      const entries = clues.filter(c => c.role === role);
      if (!entries.length) continue;
      const c = entries.find(quoteMatch) || entries.find(c => c.key) || entries[0];
      if (role !== "context") {
        g[role]++;
        if (g[role] <= 2) g.examples.push({n,c});
      }
      details.push("- " + labels[role] + "（" + entries.length + "） · " + excerpt(n,c) +
        (c.key ? " · 证据 " + md(c.key) : ""));
    }
    if (clues.length) details.push("");
  }
  for (const [name,g] of groups)
    lines.push("| " + [md(name),g.processed + " / " + g.total,g.relevant,g.support,g.counter,g.matched,g.missing].join(" | ") + " |");
  lines.push("", "## 差异核对与最小实验", "");
  if (!t.relevant) lines.push("当前尚无主题命中，建议补充同义词、英文缩写或核查材料覆盖。","");
  for (const [name,g] of groups) {
    if (!g.relevant) continue;
    lines.push("### " + md(name),"");
    const pair = g.examples.flatMap(a => g.examples.filter(b => a.c.role === "support" && b.c.role === "counter" && b.n !== a.n)
      .map(b => [a,b]))[0];
    if (!pair) {
      lines.push("缺少来自不同论文的支持与反例候选。先回查命中论文的实验条件和局限，再决定能否设计对照实验。","");
      continue;
    }
    const [a,b] = pair;
    lines.push("- 支持候选 · " + excerpt(a.n,a.c), "- 反例候选 · " + excerpt(b.n,b.c),"",comparisonHint(a.c,b.c),"",
      "最小实验建议 · 先复现 P" + a.n + " 的基线与主要指标，再仅改变 P" + b.n +
      " 提示的一项边界条件。固定样本和预算，比较两种条件下相对基线的变化。若原结果无法复现，先暂停归因。","");
  }
  lines.push("## 逐篇清单", "", "每类只展示一条摘录，优先列出有短引匹配的线索。P 编号对应本任务同名数字 JSON 快照，完整命中记录可分页读取。", "");
  return lines.concat(details).join("\n");
}

async function snapshot(dir,n,expected) {
  const path=join(dir,n + ".json");
  const file=await info(path);
  if (!file?.isFile() || file.nlink!==1) fail("缺少任务的普通快照文件 P"+n+"。",409);
  const data=await readFile(path);
  if (digest(data)!==expected) fail("材料快照 P"+n+" 已变化，已保留上批进度。",409);
  return JSON.parse(data.toString("utf8"));
}

async function step(db,dir,batch,processed) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const t = status(db);
    if (processed!==undefined && processed!==t.processed)
      fail("筛查进度已改变，请重新读取任务状态再继续。",409);
    if (!t.completed) {
      const update = db.prepare("UPDATE papers SET finding=?,relevant=?,matched=?,missing=?,support=?,counter=? WHERE n=?");
      const rows = db.prepare("SELECT n,digest FROM papers WHERE finding IS NULL ORDER BY n LIMIT ?").all(batch);
      for (const {n,digest:expected} of rows) {
        const result = examine(n,await snapshot(dir,n,expected),t.terms);
        for (const key of ["support","counter"]) result[key] = result.clues.some(c => c.role === key);
        update.run(JSON.stringify(result),...stats.map(key => Number(result[key])),n);
        t.processed++;
        for (const key of stats) if (result[key]) t[key]++;
      }
      t.updated = Date.now();
      t.completed = t.processed === t.total;
      db.prepare("UPDATE state SET json=?").run(JSON.stringify(t));
      if (t.completed) {
        const temp = join(dir,randomUUID() + ".tmp");
        const path = join(dir,"report.md");
        const prev = await info(path);
        if (prev && !prev.isFile()) fail("任务报告路径异常。",409);
        try {
          await writeFile(temp,report(db,t),{ flag:"wx", mode:0o600, flush:true });
          await rename(temp,path);
        } finally { await unlink(temp).catch(() => {}); }
      }
    }
    db.exec("COMMIT");
    return t;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}
function status(db) {
  return JSON.parse(db.prepare("SELECT json FROM state").get().json);
}
async function access(base,task,library,action,opts) {
  const dir = join(base,task), path = join(dir,"progress.sqlite");
  if (!(await info(dir))?.isDirectory()) fail("没有该研究任务或路径异常。",404);
  for (const suffix of ["","-wal","-shm","-journal"]) {
    const stat = await info(path + suffix);
    if (stat && (!stat.isFile() || stat.nlink !== 1)) fail("任务文件路径异常。",409);
    if (!stat && !suffix) {
      if (action === "list") return;
      fail("没有找到研究任务。",404);
    }
  }
  const db = new DatabaseSync(path,{readOnly:action !== "step"});
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=0");
    if (action !== "step") db.exec("BEGIN");
    const t = status(db);
    if (t.task !== task || t.library !== library) fail("任务与文献库不一致。",409);
    if (action === "step") return await step(db,dir,integer(opts.batch,20,1,100),opts.processed);
    if (action==="material") {
      const n=integer(opts.n,0,1,t.total);
      if (!n || typeof opts.hash!=="string" || !sha.test(opts.hash)) fail("请指定篇号和完整附件指纹。");
      const row=db.prepare("SELECT id,hash,paperId,digest FROM papers WHERE n=? AND finding IS NOT NULL").get(n);
      if (!row || opts.hash!==row.hash) fail("该版本不在任务已筛查的清单中。",409);
      const {card,evidence}=await snapshot(dir,n,row.digest);
      if (card.hash!==row.hash || card.id!==row.id || card.paperId!==row.paperId || card.libraryId!==library)
        fail("材料与任务归属不符。",409);
      const offset=integer(opts.offset,0,0,Number.MAX_SAFE_INTEGER);
      const limit=integer(opts.limit,5,1,30);
      return {card,total:evidence.length,items:evidence.slice(offset,offset+limit),
        next:offset+limit<evidence.length ? offset+limit : null};
    }
    if (action === "report") return {...t,markdown:report(db,t)};
    if (action === "items") {
      const offset = integer(opts.offset,0,0,Number.MAX_SAFE_INTEGER);
      const limit = integer(opts.limit,20,1,100);
      if (opts.filter !== undefined && !stats.includes(opts.filter)) fail("无效的筛查条件。");
      const condition = opts.filter ? opts.filter + "=1" : "finding IS NOT NULL";
      const total = opts.filter ? t[opts.filter] : t.processed;
      const items = db.prepare("SELECT finding FROM papers WHERE " + condition + " ORDER BY n LIMIT ? OFFSET ?")
        .all(limit,offset).map(r => JSON.parse(r.finding));
      return {total,items,next:offset+limit<total ? offset+limit : null};
    }
    return t;
  } finally { db.close(); }
}

export async function coverage(action,opts,root=knowledgeRoot()) {
  if (!["create","list","status","step","report","items","material"].includes(action)) fail("未知研究任务操作。",404);
  if (typeof opts?.library !== "string" || !uuid.test(opts.library)) fail("需要有效的文献库 ID。");
  const {library,task} = opts;
  if (!["create","list"].includes(action) && (typeof task !== "string" || !uuid.test(task))) fail("需要有效的任务 ID。");
  const request = action === "create" && plan(opts);
  const base = await taskFolder(root,library,!!request);
  if (request) return createTask(root,base,request,opts.hashes);
  try {
    if (action === "list") {
      const items = [];
      for (const name of base ? await readdir(base) : []) {
        if (!uuid.test(name)) continue;
        const row = await access(base,name,library,action,opts);
        if (row) items.push(row);
      }
      return {items:items.sort((a,b) => b.updated-a.updated)};
    }
    if (!base) fail("没有找到研究任务。",404);
    return await access(base,task,library,action,opts);
  } catch (e) {
    if (e.errcode === 5 || e.errcode === 6) fail("已有进程正在推进此任务，请稍后查看进度。",409);
    throw e;
  }
}
