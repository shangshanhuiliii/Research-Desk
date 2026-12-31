import {includeLegacyDecisions,validDecisions} from "./reviewDecisions";
import {validateResearch} from "./researchTypes";
import {validPublication} from "./publicationData.mjs";
import { Zip, ZipPassThrough } from "fflate";
import { diskPaperId } from "./localFiles";
import { inventory, readingEntry, restoreReadingEntry } from "./readingFiles";
import { validCatalog } from "./directions";
import type { Jump, Workspace } from "./model";
import {
  addRestoredLibrary,
  backupSnapshot,
  digest,
  discardStagedFiles,
  verifyAndStoreFile,
} from "./storage";

const signature = "yandutai-backup";
const hashPattern = /^[a-f0-9]{64}$/;
const attachmentName = (hash: string) => "files/" + hash + ".pdf";

function requireValue(value: unknown, message: string): asserts value {
  if (!value) throw new Error("备份校验失败：" + message);
}
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === "string");
const number = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const optionalText = (value: unknown) =>
  value === undefined || typeof value === "string";

function validateWorkspace(raw: unknown): Workspace {
  requireValue(record(raw) && validDecisions(raw.citationReviews),"人工核查数据有误。");
  requireValue(record(raw) && raw.version === 1, "文献库格式版本不受支持。");
  requireValue(
    record(raw.files) &&
      record(raw.reading) &&
      [raw.papers, raw.notes, raw.projects, raw.cells].every(Array.isArray),
    "缺少文献库数据表。",
  );
  const ws = raw as unknown as Workspace;
  if(ws.directions!==undefined)requireValue(validCatalog(ws.directions),"研究方向清单无效。");
  if (raw.librarySort === "手动排序") delete ws.librarySort;
  requireValue(ws.librarySort === undefined || ["自动", "最近添加", "标题顺序"].includes(ws.librarySort),
    "文献库排序设置无效。");
  for (const [key, file] of Object.entries(ws.files)) {
    requireValue(
      record(file) &&
        hashPattern.test(key) &&
        file.hash === key &&
        (file.publication === undefined || validPublication(file.publication)) &&
        optionalText(file.doi) && optionalText(file.arxiv) && (file.hasTitle === undefined || typeof file.hasTitle === "boolean") &&
        typeof file.name === "string" &&
        Number.isSafeInteger(file.pages) &&
        file.pages >= 1 &&
        file.pageIndex === undefined && strings(file.texts) &&
        file.texts.length <= file.pages &&
        ["pending", "ready", "error"].includes(file.indexing) &&
        optionalText(file.error),
      "附件记录损坏。",
    );
    requireValue(
      file.indexing !== "ready" || file.texts.length === file.pages,
      "已完成的索引缺少页文本。",
    );
  }
  const textRow=(r:unknown)=> record(r) && Object.values(r).every(v=>typeof v==="string");
  if(ws.atlas!==undefined)requireValue(record(ws.atlas) && hashPattern.test(ws.atlas.fingerprint)
    && (ws.atlas.paths===undefined || Array.isArray(ws.atlas.paths) && ws.atlas.paths.every(p=>
      record(p) && strings(p.ids) && [p.title,p.label,p.why,p.how,p.check].every(v=>typeof v==="string")))
    && ws.atlas.complete===true && [ws.atlas.questions,ws.atlas.osu].every(a=>Array.isArray(a)&&a.every(textRow)),
    "研究库扩展题录损坏。");
  const paperIds = new Set<string>(),
    projectIds = new Set<string>(),
    noteIds = new Set<string>();
  function addId(ids: Set<string>, id: string) {
    requireValue(
      typeof id === "string" && id.length > 0 && !ids.has(id),
      "条目标识为空或重复。",
    );
    ids.add(id);
  }
  for (const p of ws.papers) {
    requireValue(record(p), "论文记录损坏。");
    addId(paperIds, p.id);
    if(p.atlas!==undefined)requireValue(textRow(p.atlas),"原始手册记录错误。");
    requireValue(
      optionalText(p.manualSummary) &&
        (p.aiSummary === undefined ||
          (record(p.aiSummary) &&
            typeof p.aiSummary.text === "string" &&
            typeof p.aiSummary.model === "string")),
      "论文总结记录损坏。",
    );
    requireValue(
      [p.title, p.authors, p.year, p.abstract].every(
        (v) => typeof v === "string",
      ) &&
        optionalText(p.category) && optionalText(p.titleZh) &&
        (p.titleAliases === undefined || strings(p.titleAliases)) &&
        strings(p.tags) &&
        ["待读", "在读", "已读"].includes(p.status) &&
        typeof p.favorite === "boolean" &&
        typeof p.inbox === "boolean" &&
        number(p.added) &&
        strings(p.files) &&
        p.files.every((h) => Object.hasOwn(ws.files, h)),
      "论文元数据或附件引用损坏。",
    );
    if(p.readings!==undefined)requireValue(record(p.readings) && Object.entries(p.readings).every(([hash,r])=>
      p.files.includes(hash) && record(r) && [r.abstract,r.overview,r.analysis,r.revision].every(s=>typeof s==="string")
    ),"论文研读稿索引错误。");
    if(p.briefs!==undefined)requireValue(record(p.briefs) && Object.entries(p.briefs).every(([hash,entries])=>
      p.files.includes(hash) && record(entries) && Object.entries(entries).every(([mode,r])=>
        (mode==="classify" || mode==="value" || mode==="digest") && record(r) && number(r.started) &&
        [r.id,r.model,r.text].every(v=>typeof v==="string") && (r.reviewed===undefined || typeof r.reviewed==="boolean"))
    ),"轻量分析记录损坏。");
    if(p.labelReviews!==undefined)requireValue(record(p.labelReviews) && Object.entries(p.labelReviews).every(([hash,r])=>
      p.files.includes(hash) && record(r) && typeof r.revision==="string" && record(r.applied) && Object.values(r.applied).every(strings)
    ),"分类审核信息错误。");
  }
  if(ws.atlasSpaces!==undefined){
    const spaceIds=new Set<string>();
    requireValue(Array.isArray(ws.atlasSpaces),"专题列表无效。");
    for(const s of ws.atlasSpaces){
      requireValue(record(s) && typeof s.name==="string" && number(s.updated) && strings(s.paperIds)
        && s.paperIds.every(id=>paperIds.has(id)) && textRow(s.categories)
        && (s.compare===undefined || (strings(s.compare) && s.compare.every(id=>paperIds.has(id)))),"Atlas 专题数据损坏。");
      addId(spaceIds,s.id);
    }
  }
  const validTurn=(t:unknown)=>record(t) && [t.question,t.model,t.answer].every(k=>typeof k==="string")
    && number(t.time) && Array.isArray(t.sources) && t.sources.every(r=>record(r) &&
      typeof r.paperId==="string" && paperIds.has(r.paperId) && [r.title,r.text,r.kind].every(k=>typeof k==="string")
      && optionalText(r.hash) && optionalText(r.heading) && (r.page===undefined||number(r.page))
      && (r.offset===undefined||number(r.offset)));
  if(ws.chats!==undefined)requireValue(Array.isArray(ws.chats) && ws.chats.every(c=>record(c) &&
    typeof c.id==="string" && strings(c.ids) && c.ids.every(id=>paperIds.has(id)) && Array.isArray(c.turns) && c.turns.every(validTurn)),"问答记录格式错误。");
  if(ws.reports!==undefined)requireValue(Array.isArray(ws.reports)&&ws.reports.every(r=>record(r)&&typeof r.id==="string" &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(r.id) && typeof r.title==="string" && validTurn(r)),"专题研究记录格式错误。");
  if (ws.atlasIdeaStars !== undefined) requireValue(strings(ws.atlasIdeaStars), "Atlas 选题收藏格式错误。");
  if (ws.atlasCompare !== undefined) requireValue(strings(ws.atlasCompare) &&
    ws.atlasCompare.every(id=>paperIds.has(id)), "Atlas 对比引用的论文不存在。");
  for (const project of ws.projects) {
    requireValue(record(project), "项目记录损坏。");
    addId(projectIds, project.id);
    requireValue(
      typeof project.name === "string" &&
        typeof project.description === "string" &&
        number(project.updated) &&
        strings(project.paperIds) &&
        (project.columns === undefined || strings(project.columns)) &&
        project.paperIds.every((id) => paperIds.has(id)),
      "项目引用无效。",
    );
  }
  const byPaper = new Map(ws.papers.map((p) => [p.id, p]));
  function validJump(jump: Jump, paperId?: string) {
    requireValue(
      record(jump) &&
        typeof jump.hash === "string" &&
        Object.hasOwn(ws.files, jump.hash) &&
        Number.isInteger(jump.page) &&
        jump.page >= 1 &&
        jump.page <= ws.files[jump.hash].pages &&
        (paperId === undefined ||
          byPaper.get(paperId)?.files.includes(jump.hash)),
      "原文引用的文件或页码无效。",
    );
    requireValue(
      [jump.quote, jump.prefix, jump.suffix].every(optionalText) &&
        (jump.offset === undefined || (Number.isSafeInteger(jump.offset) && jump.offset >= 0)) &&
        (jump.y === undefined || number(jump.y)) &&
        (jump.rects === undefined ||
          (Array.isArray(jump.rects) &&
            jump.rects.every(
              (r) => Array.isArray(r) && r.length === 4 && r.every(number),
            ))),
      "原文选区损坏。",
    );
  }
  for (const note of ws.notes) {
    requireValue(record(note), "笔记记录损坏。");
    addId(noteIds, note.id);
    requireValue(optionalText(note.guideOriginal),"导读副本格式错误。");
    requireValue(
      ["note", "highlight", "underline", "bookmark"].includes(note.kind) &&
        typeof note.body === "string" &&
        number(note.updated) &&
        (note.paperId === undefined || paperIds.has(note.paperId)) &&
        (note.projectId === undefined || projectIds.has(note.projectId)),
      "笔记关联无效。",
    );
    if (note.source !== undefined) {
      requireValue(
        note.paperId && paperIds.has(note.paperId),
        "带原文引用的笔记缺少所属论文。",
      );
      validJump(note.source, note.paperId);
    }
  }
  const byProject = new Map(ws.projects.map((p) => [p.id, p]));
  const byNote = new Map(ws.notes.map((n) => [n.id, n]));
  for (const cell of ws.cells) {
    requireValue(
      record(cell) &&
        byProject.get(cell.projectId)?.paperIds.includes(cell.paperId) &&
        typeof cell.column === "string" &&
        typeof cell.body === "string" &&
        typeof cell.personal === "boolean" &&
        strings(cell.sources),
      "矩阵内容损坏，或论文不属于该项目。",
    );
    const ref = cell.reading;
    if (ref !== undefined) requireValue(
      record(ref) && byPaper.get(cell.paperId)?.files.includes(ref.hash) &&
      ["abstract","overview","analysis"].includes(ref.section) &&
      typeof ref.revision === "string" && Number.isInteger(ref.chapter) &&
      typeof ref.snippet === "string" && typeof ref.heading === "string",
      "矩阵研读稿的章节来源无效。",
    );
    requireValue(
      cell.sources.every((id) => {
        const note = byNote.get(id);
        return note?.paperId === cell.paperId && note.source !== undefined;
      }),
      "矩阵的来源引用已失效或属于其他论文。",
    );
  }
  for (const [id, state] of Object.entries(ws.reading)) {
    requireValue(
      paperIds.has(id) &&
        record(state) &&
        number(state.updated) &&
        (state.zoom === undefined || number(state.zoom)),
      "阅读进度无效。",
    );
    validJump(state, id);
  }
  requireValue(validateResearch(ws),"研究问题或来源无效。");
  return ws;
}

async function addEntry(zip: Zip, name: string, blob: Blob) {
  const entry = new ZipPassThrough(name);
  zip.add(entry);
  const reader = blob.stream().getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      entry.push(value);
    }
    entry.push(new Uint8Array(), true);
  } finally {
    reader.releaseLock();
  }
}

async function versionPaths(workspace: Workspace) {
  const versions = new Set<string>();
  for (const paper of workspace.papers) {
    const id = await diskPaperId(paper.id);
    for (const hash of paper.files) versions.add(id + "/" + hash);
  }
  for(const r of workspace.reports??[]) versions.add("research/"+r.id+".md");
  return versions;
}

function validReading(name: string, versions: Set<string>) {
  if (name.startsWith("ideas/")) return /^ideas\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.md$/.test(name);
  if(name.startsWith("research/")) return versions.has(name);
  const [paper, hash, ...parts] = name.split("/");
  if (!versions.has(paper + "/" + hash)) return false;
  return /^(?:history\/[0-9a-f]{64}\/)?(?:abstract|analysis|overview|raw|profile)\.md$/.test(parts.join("/")) ||
    /^figures\/[\p{L}\p{N}_-][\p{L}\p{N}._ -]{0,115}\.(?:png|jpe?g|webp|gif)$/iu.test(parts.join("/"));
}

type Directory = FileSystemDirectoryHandle;
type Piece={name:string;size:number;sha:string};
const part=(i:number)=>"part-"+String(i+1).padStart(6,"0");
export function checkZip(count:number,bytes:number) {
  requireValue(count<65535 && bytes<0xffffffff,"超出单个 ZIP 的容量或条目限制，请选择目录备份。");
}
async function writePart(dir:Directory,name:string,data:Blob) {
  const file=await dir.getFileHandle(name,{create:true});
  const writer=await file.createWritable();
  try {await writer.write(data);await writer.close();}
  catch(e){await writer.abort().catch(()=>{});throw e;}
  return file.getFile();
}
async function verifyRevisions(ws:Workspace,hashes:Record<string,string>){
  for(const paper of ws.papers){
    if(!paper.readings)continue;
    const prefix=await diskPaperId(paper.id);
    for(const [hash,doc] of Object.entries(paper.readings)){
      const values=["abstract","overview","analysis","raw","profile"].map(k=>[k,hashes[prefix+"/"+hash+"/"+k+".md"]]).filter(x=>x[1]);
      const revision=values.length ? await digest(new Blob([JSON.stringify(values)])) : "";
      requireValue(doc.revision===revision,"缺稿或磁盘修订与索引不同，请核对并重新载入 "+paper.title);
    }
  }
}
export async function pickBackupFolder(write:boolean){
  const picker=(window as Window & {showDirectoryPicker?:(o:{mode:string})=>Promise<Directory>}).showDirectoryPicker;
  if(!picker)throw Error("目录备份需要桌面版 Edge 或 Chrome。");
  return picker.call(window,{mode:write?"readwrite":"read"});
}

export async function exportBackup(parent?:Directory, progress?:(label:string)=>void) {
  const {id,workspace,readFile}=await backupSnapshot();
  await includeLegacyDecisions(id,workspace);
  validateWorkspace(workspace);
  const metadata=new Blob([JSON.stringify(workspace)],{type:"application/json"});
  const versions=await versionPaths(workspace);
  const before=await inventory(id);
  const hashes=Object.keys(workspace.files);
  requireValue(before.present || (!hashes.length && !workspace.reports?.length),"没有找到对应的本机文献库，请核对数据目录。");
  const readings:Record<string,string>={};
  for(const {name,sha} of before.assets) {
    requireValue(validReading(name,versions)&&hashPattern.test(sha)&&!readings[name],"无法归属或重复的稿件 "+name);
    readings[name]=sha;
  }
  await verifyRevisions(workspace,readings);
  requireValue(!workspace.reports?.some(r=>!readings["research/"+r.id+".md"]),"缺少专题 Markdown。");
  const created=new Date().toISOString();
  const manifest={format:signature,created,workspaceSha256:await digest(metadata),verified:true,
    ...(before.assets.length?{version:2,readings}:{version:1})};
  const header=new Blob([JSON.stringify(manifest)]);
  const count=hashes.length+before.assets.length+2;
  if(!parent){
    // Stored ZIP local + central headers, data descriptors, UTF-8 names and EOCD.
    let estimate=metadata.size+header.size+22+count*128+60;
    const enc=new TextEncoder();
    for(const a of before.assets)estimate+=a.size+2*enc.encode("readings/"+a.name).length;
    checkZip(count,estimate);
    for(const hash of hashes){
      estimate+=(await readFile(hash)).size+2*attachmentName(hash).length;
      checkZip(count,estimate);
    }
  }
  const dir=parent && await parent.getDirectoryHandle("研读台-"+created.slice(0,10)+"-"+crypto.randomUUID(),{create:true});
  const pieces:Piece[]=[];
  const parts:Blob[]=[];
  let bytesWritten=0;
  const zip=dir?undefined:new Zip((error,bytes)=>{
    if(error)throw error;
    bytesWritten+=bytes.length;
    checkZip(count,bytesWritten);
    parts.push(new Blob([new Uint8Array(bytes)]));
  });
  async function add(name:string,blob:Blob,sha:string) {
    progress?.("核验第 "+(pieces.length+1)+" / "+count+" 项");
    requireValue(await digest(blob)===sha,"文件发生变化或指纹不一致 "+name);
    if(dir){
      const copy=await writePart(dir,part(pieces.length),blob);
      requireValue(await digest(copy)===sha,"目录写入校验失败 "+name);
    }else if(zip)await addEntry(zip,name,blob);
    pieces.push({name,sha,size:blob.size});
  }
  try {
    await add("manifest.json",header,await digest(header));
    await add("workspace.json",metadata,manifest.workspaceSha256);
    for(const a of before.assets)await add("readings/"+a.name,await readingEntry(id,a.name),a.sha);
    for(const hash of hashes)await add(attachmentName(hash),await readFile(hash),hash);
    requireValue(JSON.stringify(await inventory(id))===JSON.stringify(before),"导出期间稿件有变化，请重新备份。");
    const after=await backupSnapshot();
    await includeLegacyDecisions(after.id,after.workspace);
    requireValue(after.id===id && await digest(new Blob([JSON.stringify(after.workspace)]))===manifest.workspaceSha256,
      "备份期间文献库发生变化，请等待写入结束再备份。");
    if(dir){
      const done=new Blob([JSON.stringify({format:signature,version:3,pieces})]);
      await writePart(dir,"complete.json",done);
      return dir.name;
    }
    zip!.end();
  }catch(e){zip?.terminate();throw e;}
  const url = URL.createObjectURL(new Blob(parts, { type: "application/zip" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "研读台-" + created.slice(0, 10) + ".zip";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

// Both backup versions use plain, uncompressed ZIP entries. Read the directory
// once and return bounded slices instead of allocating a multi-GB ArrayBuffer.
async function zipDirectory(file: File) {
  const invalid = "ZIP 目录损坏或格式不符。";
  requireValue(file.size >= 22 && file.size < 0xffffffff, invalid);
  const end = new DataView(await file.slice(-22).arrayBuffer());
  const count = end.getUint16(10, true);
  const size = end.getUint32(12, true);
  const start = end.getUint32(16, true);
  requireValue(
    end.getUint32(0, true) === 0x06054b50 && !end.getUint32(4, true) &&
    end.getUint16(8, true) === count && !end.getUint16(20, true) &&
    start + size === file.size - 22 && size <= count * 1024, invalid,
  );
  const directory = new DataView(await file.slice(start, start + size).arrayBuffer());
  const files = new Map<string, Blob>();
  let at = 0;
  for (let i = 0; i < count; ++i) {
    requireValue(at + 46 <= size && directory.getUint32(at, true) === 0x02014b50, invalid);
    const flags = directory.getUint16(at + 8, true);
    const length = directory.getUint32(at + 20, true);
    const nameSize = directory.getUint16(at + 28, true);
    const position = directory.getUint32(at + 42, true);
    requireValue(
      !(flags & ~0x808) && !directory.getUint16(at + 10, true) &&
      directory.getUint32(at + 24, true) === length && at + 46 + nameSize <= size &&
      position + 30 + nameSize <= start, invalid,
    );
    const name = new TextDecoder().decode(new Uint8Array(directory.buffer, at + 46, nameSize));
    requireValue(!files.has(name), "ZIP 条目重复。");
    const local = new DataView(await file.slice(position, position + 30 + nameSize).arrayBuffer());
    const from = position + 30 + nameSize + local.getUint16(28, true);
    requireValue(
      local.getUint32(0, true) === 0x04034b50 && local.getUint16(6, true) === flags &&
      !local.getUint16(8, true) && local.getUint16(26, true) === nameSize &&
      new TextDecoder().decode(new Uint8Array(local.buffer, 30)) === name && from + length <= start,
      invalid,
    );
    files.set(name, file.slice(from, from + length, name.endsWith(".pdf") ? "application/pdf" : ""));
    at += 46 + nameSize + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true);
  }
  requireValue(at === size, invalid);
  return files;
}

async function json(data?: Blob): Promise<unknown> {
  requireValue(data, "备份缺少必要的元数据。");
  try { return JSON.parse(await data.text()); }
  catch { throw new Error("备份校验失败：JSON 文件内容损坏。"); }
}

export async function restoreBackup(file: File): Promise<Workspace> {
  return restoreEntries(await zipDirectory(file));
}
export async function restoreDirectory(dir:Directory){
  const done=await dir.getFileHandle("complete.json").catch(()=>null);
  requireValue(done,"请选择含 complete.json 的完整备份目录。");
  const info=await json(await done.getFile());
  requireValue(record(info)&&info.format===signature&&info.version===3&&Array.isArray(info.pieces),"目录格式无效。");
  const files=new Map<string,Blob>();
  for(const row of info.pieces){
    requireValue(record(row)&&typeof row.name==="string"&&!files.has(row.name)&&typeof row.sha==="string"&&hashPattern.test(row.sha),"清单损坏。");
    const file=await (await dir.getFileHandle(part(files.size))).getFile();
    requireValue(file.size===row.size && await digest(file)===row.sha,"分件不全或损坏 "+row.name);
    files.set(row.name,file);
  }
  return restoreEntries(files);
}
async function restoreEntries(files:Map<string,Blob>){
  const manifest = await json(files.get("manifest.json"));
  requireValue(
    record(manifest) && manifest.format === signature &&
      (manifest.version === 1 || (manifest.version === 2 && record(manifest.readings))) &&
      typeof manifest.workspaceSha256 === "string",
    "备份格式版本不受支持。",
  );
  const metadata = files.get("workspace.json");
  requireValue(metadata && await digest(metadata) === manifest.workspaceSha256, "文献库数据指纹不符。");
  const workspace = validateWorkspace(await json(metadata));
  const hashes = Object.keys(workspace.files);
  const versions = await versionPaths(workspace);
  const readings = manifest.version === 2 ? Object.entries(manifest.readings as Record<string,string>) : [];
  requireValue(
    !workspace.reports?.some(r=>!files.has("readings/research/"+r.id+".md")) &&
      files.size === hashes.length + 2 + readings.length &&
      hashes.every((h) => files.has(attachmentName(h))) &&
      readings.every(([path, sha]) => validReading(path, versions) && hashPattern.test(sha)
        && files.has("readings/" + path)),
    "附件清单与元数据不一致。",
  );
  for (const [path, sha] of readings) {
    requireValue(await digest(files.get("readings/" + path)!) === sha, "研读文件与备份指纹不一致。");
  }
  const estimate=await navigator.storage.estimate().catch(()=>undefined);
  const bytes=hashes.reduce((sum,h)=>sum+files.get(attachmentName(h))!.size,metadata.size);
  if(estimate?.quota!==undefined && estimate.usage!==undefined){
    requireValue(estimate.quota-estimate.usage>=bytes,"浏览器可用空间不足。至少需要 "+(bytes/2**30).toFixed(2)+" GiB，另需磁盘空间存放副本。");
  }
  if(manifest.verified)await verifyRevisions(workspace,Object.fromEntries(readings));
  const id = crypto.randomUUID();
  try {
    for (const hash of hashes)
      await verifyAndStoreFile(id, hash, files.get(attachmentName(hash))!);
    for (const [path, sha] of readings) {
      requireValue(
        await restoreReadingEntry(id, path, files.get("readings/" + path)!) === sha,
        "研读文件写入失败。",
      );
    }
    const name = "恢复的文献库 · " + new Date().toLocaleString("zh-CN");
    return await addRestoredLibrary(id, workspace, name);
  } catch (error) {
    await discardStagedFiles(id).catch(() => {});
    throw error;
  }
}
