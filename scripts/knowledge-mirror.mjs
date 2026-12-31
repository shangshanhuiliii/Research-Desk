import { createHash } from "node:crypto";
import { join } from "node:path";
import { ApiError, isWorkspaceRequest, readJson, send } from "./local-ai.mjs";
import { mirrorLimit as limit, atomicJson, ensureDir, info, isPaper, jsonFile, knowledgeRoot, sha, uuid } from "./knowledge-catalog.mjs";

const base = "/api/knowledge/mirror/";
const writes = new Set();
const record = o => o && typeof o === "object" && !Array.isArray(o);
const strings = arr => Array.isArray(arr) && arr.every(s => typeof s === "string");

function validate(snapshot, id) {
  const fail = () => { throw new ApiError(400,"知识库快照格式不匹配，已保留旧文件。"); };
  if (snapshot?.schema !== 1 || snapshot.libraryId !== id || !Array.isArray(snapshot.papers) ||
      !record(snapshot.files) || !Array.isArray(snapshot.guides) || !record(snapshot.private)) fail();
  const owners = new Map(), folders = new Set();
  for (const p of snapshot.papers) {
    if (!p || typeof p.id !== "string" || !p.id || typeof p.diskId !== "string" || !isPaper(p.diskId) ||
        folders.has(p.diskId) || owners.has(p.id) || !strings(p.files) || !strings(p.tags) ||
        (p.titleZh != null && typeof p.titleZh !== "string") || !strings(p.titleAliases ?? []) ||
        !strings(p.suggestedTags ?? []) || !p.files.every(h => sha.test(h) && record(snapshot.files[h])) ||
        ![p.title,p.authors,p.year,p.abstract,p.category].every(s => typeof s === "string")) fail();
    owners.set(p.id,p.files);
    folders.add(p.diskId);
  }
  for (const [h,file] of Object.entries(snapshot.files)) {
    if (!sha.test(h) || !record(file) || "texts" in file || ![file.doi,file.arxiv].every(s => s == null || typeof s === "string")) fail();
  }
  for (const guide of snapshot.guides) {
    if (!owners.get(guide?.paperId)?.includes(guide.hash) || ![guide.id,guide.author,guide.url,guide.text,guide.title].every(s => typeof s === "string") ||
        !guide.id.startsWith("md-" + guide.hash + "-") || !/^https:\/\/www\.xiaohongshu\.com\/explore\/[0-9a-f]{24}$/i.test(guide.url)) fail();
  }
}
const meta = data => ({revision:data?.revision || "",updated:data?.updated || 0,count:data?.snapshot.papers.length || 0});

async function handle(req, id) {
  const root = knowledgeRoot(), lib = join(root,id), dir = join(lib,".knowledge");
  for (const folder of [root,lib,dir]) {
    if (req.method === "PUT") await ensureDir(folder);
    else {
      const s = await info(folder);
      if (!s) return meta();
      if (!s.isDirectory()) throw new ApiError(409,"文献库目录异常。");
    }
  }
  const path = join(dir,"workspace.json");
  const saved = await jsonFile(path,limit+1024);
  if (saved !== undefined) {
    if (!sha.test(saved?.revision) || saved.snapshot?.libraryId !== id) throw new ApiError(409,"请检查磁盘快照格式。");
    validate(saved.snapshot,id);
    if (digest(saved.snapshot) !== saved.revision) throw new ApiError(409,"磁盘快照经外部修改，已暂停写入。");
  }
  if (req.method === "GET") return meta(saved);
  const body = await readJson(req,limit,"题录和笔记超过 128 MiB，未更新快照。");
  const snapshot = body?.snapshot;
  validate(snapshot,id);
  const revision = digest(snapshot);
  if(body.digest!==undefined && body.digest!==revision)throw new ApiError(409,"快照校验失败，原快照已保留。");
  if (revision === saved?.revision) return meta(saved);
  if (body.revision !== meta(saved).revision)
    throw new ApiError(409,"另一窗口已更新本库，请刷新后再同步。");
  const next = {revision,updated:Date.now(),snapshot};
  if (saved) await atomicJson(join(dir,"previous.json"),saved);
  await atomicJson(path,next);
  return meta(next);
}
function digest(data) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

export async function handleMirror(req,res,next) {
  if (!req.url?.startsWith(base)) return next();
  if (!isWorkspaceRequest(req,"knowledge")) return send(res,403,{error:"只允许本机研读台同步。"});
  const id = req.url.slice(base.length);
  if (!uuid.test(id)) return send(res,400,{error:"文献库编号无效。"});
  if (!["GET","PUT"].includes(req.method)) return send(res,405,{error:"仅支持读取状态或保存快照。"});
  if (req.method === "PUT") {
    if (writes.has(id)) return send(res,409,{error:"该库正在同步，请稍后刷新。"});
    writes.add(id);
  }
  try { send(res,200,await handle(req,id)); }
  catch (e) {
    send(res,e.status || 500,{error:e instanceof ApiError ? e.message : "本机快照读写失败，请检查目录权限及磁盘空间。"});
  } finally { if (req.method === "PUT") writes.delete(id); }
}
