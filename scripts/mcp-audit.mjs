import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ensureDir, info, knowledgeRoot, sha, uuid } from "./knowledge-catalog.mjs";
import { currentIndex } from "./knowledge-index.mjs";

async function auditPath(root,library,write) {
  if (typeof library!=="string" || !uuid.test(library))
    throw Object.assign(Error("请指定有效的文献库。"),{status:400});
  const dir=join(root,library,".knowledge");
  if (!(await info(root))?.isDirectory() || !(await info(join(root,library)))?.isDirectory()) return;
  if (write) await ensureDir(dir);
  else if (!(await info(dir))?.isDirectory()) return;
  const file=join(dir,"mcp-audit.sqlite");
  const stat=await info(file);
  if (stat && (!stat.isFile() || stat.nlink!==1))
    throw Object.assign(Error("调用日志路径异常。"),{status:409});
  if (stat || write) return file;
}

// Log returned versions, not the prompt, filters, full tool payload or failures' arguments.
function accessed(tool,args,result) {
  const versions=new Set();
  function add(hash) { if (typeof hash==="string" && sha.test(hash)) versions.add(hash); }
  if (result) {
    if (tool==="desk_compare") args.hashes.forEach(add);
    if (["desk_related","desk_task_material","desk_task_review"].includes(tool)) add(args.hash);
    for (const row of result.items || []) {
      add(row.hash);
      if (tool==="desk_duplicates") for (const copy of row.copies) add(copy.hash);
    }
  }
  return versions;
}

export async function recordMcpCall(library,tool,started,args,result) {
  const route=process.env.RESEARCH_DESK_MCP_CONNECTION;
  if (route==="selftest") return;
  try {
    const at=Date.now(), durationMs=Math.round(performance.now()-started);
    const hashes=accessed(tool,args,result);
    const path=await auditPath(knowledgeRoot(),library,true);
    if (!path) return;
    const db=new DatabaseSync(path);
    try {
      db.exec(`PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=250;
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS calls (
          id INTEGER PRIMARY KEY, at INTEGER, tool TEXT, connection TEXT, ok INTEGER,
          durationMs INTEGER, paperCount INTEGER, hashes TEXT
        );`);
      db.prepare("INSERT INTO calls(at,tool,connection,ok,durationMs,paperCount,hashes) VALUES(?,?,?,?,?,?,?)")
        .run(at,tool,route==="tunnel" ? "tunnel" : "local",result ? 1 : 0,durationMs,hashes.size,
          JSON.stringify([...hashes].slice(0,32)));
      db.exec("DELETE FROM calls WHERE id <= (SELECT max(id)-100 FROM calls); COMMIT");
    } finally { db.close(); }
  } catch {
    // A read-only volume, locked database or full disk must not change the MCP reply.
  }
}

// Titles are resolved at display time from the selected library, never persisted in the log.
export async function readMcpAudit(library,root=knowledgeRoot()) {
  const path=await auditPath(root,library,false);
  if (!path) return {items:[]};
  const log=new DatabaseSync(path,{readOnly:true});
  let rows;
  try {
    log.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=250");
    rows=log.prepare("SELECT at,tool,connection,ok,durationMs,paperCount,hashes FROM calls ORDER BY id DESC LIMIT 100")
      .all().map(row=>({...row,hashes:JSON.parse(row.hashes)}));
  } finally { log.close(); }
  const hashes=[...new Set(rows.flatMap(row=>row.hashes))];
  const index=hashes.length && await currentIndex(root);
  const titles=new Map();
  if (index) {
    const db=new DatabaseSync(index.dbPath,{readOnly:true});
    try {
      db.exec("PRAGMA trusted_schema=OFF");
      for (const r of db.prepare("SELECT hash,title FROM copies WHERE libraryId=? AND hash IN (SELECT value FROM json_each(?))")
        .all(library,JSON.stringify(hashes))) titles.set(r.hash,r.title);
    } finally { db.close(); }
  }
  return {items:rows.map(({ok,hashes,...row})=>({...row,ok:!!ok,
    papers:hashes.map(hash=>({hash,title:titles.get(hash) || ""}))}))};
}

// Only a stats call through the tunnel counts, never a local self-check.
export async function verifiedSince(library,startedAt) {
  try {
    const path=await auditPath(knowledgeRoot(),library,false);
    if (!path) return false;
    const db=new DatabaseSync(path,{readOnly:true});
    try {
      db.exec("PRAGMA trusted_schema=OFF");
      return !!db.prepare("SELECT 1 FROM calls WHERE tool='desk_stats' AND connection='tunnel' AND ok=1 AND at>=? LIMIT 1").get(startedAt);
    } finally { db.close(); }
  } catch { return false; }
}
