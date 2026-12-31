import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { arxivId } from "../src/arxiv.mjs";
import { validPublication } from "../src/publicationData.mjs";

export const mirrorLimit=128 * 1024 * 1024;
export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const sha = /^[0-9a-f]{64}$/;
export const isPaper = id => uuid.test(id) || sha.test(id);
export const knowledgeRoot = () => resolve(process.env.YDT_PDF_ROOT || fileURLToPath(new URL("../文献库", import.meta.url)));
export async function info(path) {
  try { return await lstat(path); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
}
export async function ensureDir(path) {
  await mkdir(path).catch(e => { if (e.code !== "EEXIST") throw e; });
  if (!(await lstat(path)).isDirectory()) throw new Error("知识库路径必须是普通目录。");
}
export async function jsonFile(path, limit = 32 * 1024 * 1024) {
  const s = await info(path);
  if (!s) return;
  if (!s.isFile() || s.size > limit) throw new Error("知识库文件不是普通文件或超出大小限制。");
  return JSON.parse(await readFile(path, "utf8"));
}
export async function atomicJson(path, data) {
  const tmp = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(tmp, JSON.stringify(data), { flag: "wx", mode: 0o600, flush: true });
    await rename(tmp, path);
  } finally { await unlink(tmp).catch(e => { if (e.code !== "ENOENT") throw e; }); }
}

// Commands run in separate Node processes. Never publish two competing inventories.
export async function withCatalogLock(root, run) {
  await ensureDir(root);
  const dir = join(root, ".knowledge");
  await ensureDir(dir);
  const lock = join(dir, "build.lock");
  try { await writeFile(lock, String(process.pid), { flag:"wx" }); }
  catch (e) {
    if (e.code === "EEXIST") throw new Error("有建库任务正在执行。若曾强制中断，请确认 build.lock 中的进程已退出再移走锁文件。");
    throw e;
  }
  try { return await run(); } finally { await unlink(lock); }
}

async function digest(path) {
  const h = createHash("sha256");
  for await (const part of createReadStream(path)) h.update(part);
  return h.digest("hex");
}
const entries = async dir => (await readdir(dir, { withFileTypes:true })).sort((a,b) => a.name.localeCompare(b.name));
const group = (rows, key) => {
  const out = new Map();
  for (const row of rows) {
    const k = key(row);
    if (!k) continue;
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(row);
  }
  return out;
};

// Only an identical file or versions explicitly grouped in a local paper establish identity.
// A registered ID survives attaching an earlier-sorting version or changing the primary PDF.
function identify(copies, registry) {
  const links = new Map(copies.map(c => [c.hash,c.hash]));
  function root(hash) {
    let result = hash;
    while (links.get(result) !== result) result = links.get(result);
    links.set(hash,result);
    return result;
  }
  for (const rows of group(copies,c => c.libraryId + "/" + c.paperId).values()) {
    for (const row of rows) links.set(root(row.hash), root(rows[0].hash));
  }
  const components = [...group(copies,c => root(c.hash)).values()].map(rows =>
    ({rows, hashes:[...new Set(rows.map(r => r.hash))].sort()}));
  const byHash = new Map();
  for (const part of components) for (const hash of part.hashes) byHash.set(hash,part);
  // When previously grouped versions split, only the component containing the anchor inherits its ID.
  for (const record of registry) {
    const part = record.hashes.map(h => byHash.get(h)).find(Boolean);
    if (part) (part.records ??= []).push(record);
  }
  const papers = [];
  const ids = new Set(registry.map(r => r.id));
  for (const {rows, hashes, records = []} of components) {
    if (!records.length) {
      let id = "rd-" + hashes[0];
      if (ids.has(id)) id = "rd-" + createHash("sha256").update(randomUUID()).digest("hex");
      ids.add(id);
      const record = {id, hashes:[]};
      records.push(record);
      registry.push(record);
    }
    const [primary,...other] = records;
    primary.hashes = [...new Set([...primary.hashes,...hashes])];
    for (const row of rows) row.id = primary.id;
    papers.push({id:primary.id,hashes,aliases:other.map(r => r.id)});
  }
  return papers.sort((a,b) => a.id.localeCompare(b.id));
}
function duplicateGroups(copies) {
  const duplicates = [];
  const keys = {
    exact:c => c.hash,
    doi:c => c.doi.toLowerCase().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/,""),
    arxiv:c => c.arxiv.match(/\b\d{4}\.\d{4,5}\b/i)?.[0] || c.arxiv.match(/\d{4}\.\d{4,5}v\d+$/i)?.[0].split(/v/i)[0],
    title:c => c.title.normalize("NFKC").toLowerCase().replace(/[^\p{N}\p{L}]/gu,""),
  };
  for (const [kind,keyFor] of Object.entries(keys)) {
    for (const [key,rows] of group(copies,keyFor)) {
      const ids = [...new Set(rows.map(r => r.id))];
      if (kind === "exact" ? rows.length < 2 : ids.length < 2) continue;
      duplicates.push({kind,key,ids,copies:rows.map(({libraryId,paperId,hash}) => ({libraryId,paperId,hash}))});
    }
  }
  return duplicates;
}

async function loadMirror(folder, libraryId, mirrors) {
  const dir = join(folder,".knowledge");
  const state = await info(dir);
  if (!state) return;
  if (!state.isDirectory()) throw new Error("快照目录异常。");
  const data = await jsonFile(join(dir,"workspace.json"),mirrorLimit + 1024);
  if (data === undefined) return;
  const {snapshot,revision,updated} = data;
  if (snapshot?.schema !== 1 || snapshot.libraryId !== libraryId ||
      createHash("sha256").update(JSON.stringify(snapshot)).digest("hex") !== revision)
    throw new Error("本地题录快照校验失败，请先核对原始文件。");
  // An optional, local set of reviewed corrections. Never edit the signed workspace mirror.
  const patch = await jsonFile(join(dir,"metadata.json"));
  if (patch && (patch.libraryId !== libraryId || patch.schema !== 1 || !patch.entries || Array.isArray(patch.entries)))
    throw new Error("题录补全文件与本库不匹配。");
  const stateInfo = {libraryId,revision,updated,count:snapshot.papers.length};
  mirrors.push(stateInfo);
  return {corrections:patch?.entries,stateInfo,papers:new Map(snapshot.papers.map(p => [p.diskId,p])),files:snapshot.files,
    guides:group(snapshot.guides,g => g.paperId + "/" + g.hash)};
}

function enrich(copy,mirror) {
  const {hash,paperId} = copy;
  const paper = mirror?.papers.get(paperId);
  copy.browserId = "";
  copy.primaryVersion = false;
  copy.categorySuggested = false;
  copy.suggestedTags = [];
  if (!paper?.files.includes(hash)) return;
  const file = mirror.files[hash];
  copy.primaryVersion = (paper.primaryHash || paper.files[0]) === hash;
  Object.assign(copy,{
    browserId:paper.id,
    titleZh:paper.titleZh ?? "",titleAliases:paper.titleAliases ?? [],
    title:paper.title || copy.title,authors:paper.authors || copy.authors,year:paper.year || copy.year,
    abstract:copy.primaryVersion ? paper.abstract : "",category:paper.category,tags:paper.tags,categorySuggested:!!paper.categorySuggested,
    suggestedTags:paper.suggestedTags ?? [],doi:file.doi || copy.doi,arxiv:file.arxiv || copy.arxiv,
    guides:(mirror.guides.get(paper.id + "/" + hash) || []).map(({id,title,author,url,text}) => ({id,title,author,url,text})),
  });
  const patch = mirror.corrections?.[hash];
  if (patch && patch.browserId === paper.id) {
    const fields = [];
    const id = arxivId(patch.arxiv);
    if (!copy.arxiv && id) {
      copy.arxiv = id;
      fields.push("arxiv");
    }
    if (copy.primaryVersion && typeof patch.abstract === "string" && patch.abstract.trim() && patch.abstract.length <= 32000) {
      if (!copy.abstract?.trim()) {
        copy.abstract = patch.abstract;
        fields.push("abstract");
      }
      if (copy.abstract === patch.abstract && ["pdf:1","pdf:1-2","pdf:1:author-overview"].includes(patch.source))
        copy.abstractSource = patch.source;
    }
    if (fields.length) {
      copy.metadataPatch = fields.join(",");
      mirror.stateInfo.pendingMetadata = (mirror.stateInfo.pendingMetadata || 0)+1;
    }
  }
  for (const key of ["classify","value","digest"]) {
    const brief = paper.briefs?.[hash]?.[key];
    if (typeof brief?.text === "string" && brief.text.trim()) copy.briefs[key] = {text:brief.text,model:brief.model};
  }
}

export async function scanCatalog(root, { persist = true } = {}) {
  const copies = [], issues = [], mirrors = [];
  if (!(await lstat(root)).isDirectory()) throw new Error("请设置正确的文献库根目录。");
  const dir = join(root,".knowledge");
  const state = await info(dir);
  if (state && !state.isDirectory()) throw new Error("索引目录无效。");
  const path = join(dir,"identities.json");
  const registry = (await jsonFile(path)) ?? [];
  if (!Array.isArray(registry) || !registry.every(r => /^rd-[a-f0-9]{64}$/.test(r.id) && Array.isArray(r.hashes) && r.hashes.every(h => sha.test(h))))
    throw new Error("文献 ID 登记表格式错误，请从备份恢复。");
  for (const lib of await entries(root)) {
    const libraryId = lib.name;
    if (!lib.isDirectory() || !uuid.test(libraryId)) continue;
    const folder = join(root,libraryId);
    const mirror = await loadMirror(folder,libraryId,mirrors);
    const matched = new Set();
    const publications = await jsonFile(join(folder,"publications.json")) ?? {};
    for (const paper of await entries(folder)) {
      const paperId = paper.name;
      if (!paper.isDirectory() || !isPaper(paperId)) continue;
      const seen = new Set();
      for (const file of await entries(join(folder,paperId))) {
        const hash = file.name.match(/ -- ([a-f0-9]{64})\.pdf$/)?.[1];
        if (!hash) continue;
        const loc = {libraryId,paperId,hash};
        if (!file.isFile() || await digest(join(folder,paperId,file.name)) !== hash) {
          issues.push({...loc,reason:"invalid-pdf-hash"});
          continue;
        }
        if (seen.has(hash)) { issues.push({...loc,reason:"extra-copy"}); continue; }
        seen.add(hash);
        const pub = validPublication(publications[hash]) ? publications[hash] : null;
        copies.push({...loc,path:[libraryId,paperId,file.name].join("/"),
          title:pub?.inputTitle || pub?.publishedTitle || "",authors:pub?.firstAuthor || "",
          year:pub?.year ? String(pub.year) : "",doi:pub?.doi || "",arxiv:pub?.arxiv || "",
          publication:pub,abstract:"",category:"",tags:[],guides:[],briefs:{}});
        const copy = copies.at(-1);
        enrich(copy,mirror);
        if (copy.browserId) matched.add(paperId + "/" + hash);
        else if (mirror) issues.push({...loc,reason:"missing-metadata"});
      }
    }
    if (mirror) for (const [paperId,paper] of mirror.papers) {
      for (const hash of paper.files) if (!matched.has(paperId + "/" + hash))
        issues.push({libraryId,paperId,hash,reason:"missing-pdf"});
    }
  }
  const papers = identify(copies, registry);
  if (persist) {
    await ensureDir(dir);
    await atomicJson(path,registry);
  }
  return {papers,copies,duplicates:duplicateGroups(copies),issues,mirrors};
}

export function summarize({papers,copies,duplicates,issues}) {
  return {libraries:new Set(copies.map(c => c.libraryId)).size,papers:papers.length,
    versions:new Set(copies.map(c => c.hash)).size,copies:copies.length,
    exact:duplicates.filter(d => d.kind === "exact").length,
    candidates:duplicates.filter(d => d.kind !== "exact").length,issues:issues.length};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = knowledgeRoot();
  const audit = process.argv.includes("--audit");
  const result = audit ? await scanCatalog(root,{persist:false}) : await withCatalogLock(root,() => scanCatalog(root));
  console.log(JSON.stringify(summarize(result)));
}
