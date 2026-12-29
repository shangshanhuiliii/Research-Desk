import { filenameArxiv } from "./arxiv.mjs";
import { scheduleMirror } from "./knowledgeSync";
import type { Companion } from "./companionNotes";
import { guideMeta } from "./noteSources";
import { emptyWorkspace, type Attachment, type Workspace } from "./model";
import { loadPdf, pageText, paperMetadata } from "./pdf";
import {
  diskPaperId,
  listLocalPdfs,
  readLocalPdf,
  moveLocalPdf,
  writeLocalPdf,
} from "./localFiles";

type Notify = (workspace: Workspace) => void;
type Library = { id: string; name: string };
type Registry = { active: string; libraries: Library[] };
const stores = ["workspaces", "settings"];
let database: Promise<IDBDatabase> | undefined;
let selected: Promise<string> | undefined;
const changes = new BroadcastChannel("yandutai-workspace-changes");

// Patches share the workspace database. General edits consume them in the
// same transaction that publishes a new base, so there is no second writer.
type Position=Workspace["reading"][string];
type Patch={lib:string;id:string;position:Position}|{lib:string;id:string;note:{body:string;updated:number;base:string}};
const patches=(lib:string)=>IDBKeyRange.bound(["delta-v1",lib],["delta-v1",lib,[]]);

function notifyPatch(data:Patch) {
  changes.postMessage(data);
  changes.dispatchEvent(new MessageEvent("message",{data}));
}
export function displayPatch(ws:Workspace,patch:Patch):Workspace {
  if("position" in patch) {
    if(!ws.papers.some(p=>p.id===patch.id && p.files.includes(patch.position.hash)) ||
      ws.reading[patch.id]?.updated>patch.position.updated)return ws;
    return {...ws,reading:{...ws.reading,[patch.id]:patch.position}};
  }
  const {body,updated}=patch.note;
  return {...ws,notes:ws.notes.map(n=>n.id===patch.id && n.updated<=updated ? {...n,body,updated}:n)};
}
export function onLibraryChange(id:string,refresh:()=>void,apply?:(patch:Patch)=>void){
  const listener=(event:MessageEvent)=>{
    if(event.data===id)refresh();
    else if(event.data?.lib===id){
      if(apply)apply(event.data);else refresh();
    }
  };
  changes.addEventListener("message",listener);
  return ()=>changes.removeEventListener("message",listener);
}
async function overlay(tx:IDBTransaction,lib:string,ws:Workspace,consume=false){
  const store=tx.objectStore("settings");
  const range=patches(lib);
  const rows:Patch[]=await read(store.getAll(range));
  if(!rows.length)return ws;
  const owners=new Map(ws.papers.map(p=>[p.id,p.files]));
  const notes=new Map(ws.notes.map(n=>[n.id,n]));
  for(const row of rows){
    const id=row.id;
    if("position" in row){
      if(owners.get(id)?.includes(row.position.hash) && !(ws.reading[id]?.updated>row.position.updated))
        ws.reading[id]=row.position;
    }else{
      const n=notes.get(id);
      if(!n || (n.body!==row.note.base && n.body!==row.note.body))
        throw Error("旧窗口写入与笔记草稿冲突，两份数据均保留。请关闭旧版本后核对。");
      n.body=row.note.body;n.updated=row.note.updated;
    }
  }
  if(consume)await read(store.delete(range));
  return ws;
}
export async function savePositionDelta(lib:string,id:string,position:Position){
  const key=["delta-v1",lib,"position",id], patch={lib,id,position};
  const changed=await transaction(["settings"],"readwrite",async tx=>{
    const store=tx.objectStore("settings");
    const last=await read(store.get(key));
    if(last?.position.updated>position.updated)return false;
    await read(store.put(patch,key));await bump(tx,lib);return true;
  });
  if(changed)notifyPatch(patch);
}
export async function saveNoteBody(lib:string,id:string,expected:string,body:string){
  const key=["delta-v1",lib,"note",id];
  const data=await transaction(stores,"readwrite",async tx=>{
    const store=tx.objectStore("settings");
    const prior=(await read(store.get(key)))?.note;
    const ws:Workspace|undefined=prior?undefined:await read(tx.objectStore("workspaces").get(lib));
    const current=prior??ws?.notes.find(n=>n.id===id);
    if(!current)throw Error("笔记不存在。");
    if(current.body!==expected && current.body!==body)throw Error("其他窗口已修改，请先复制保留的内容，核对最新版本。");
    const note={body,base:prior?.base??current.body,updated:Math.max(Date.now(),current.updated+1)};
    const row={lib,id,note};
    await read(store.put(row,key));
    await bump(tx,lib);
    return row;
  });
  notifyPatch(data);
  scheduleMirror(lib,readView);
}

function storageError(reason: unknown): Error {
  if (reason instanceof DOMException && reason.name === "QuotaExceededError") {
    return new Error(
      "浏览器存储空间不足。请释放设备空间后重试，已有文献仍保留。",
    );
  }
  if (reason instanceof Error) return reason;
  return new Error("本机存储操作失败，请重试。");
}

function connect() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("yandutai-workspaces", 2);
      // Fence clients which can still commit without changing the revision.
      let blocked = false;
      open.onblocked = () => {
        blocked = true;
        reject(Error("请保存并关闭旧版研读台窗口，再刷新此页。"));
      };
      open.onupgradeneeded = () => {
        for (const name of stores) if (!open.result.objectStoreNames.contains(name))
          open.result.createObjectStore(name);
      };
      open.onsuccess = () => {
        open.result.onversionchange = () => {
          open.result.close();
          database = undefined;
        };
        resolve(open.result);
      };
      open.onerror = () => reject(storageError(open.error));
    }).catch((error) => {
      database = undefined;
      throw error;
    });
  }
  return database;
}

function read<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(storageError(request.error));
  });
}

async function transaction<T>(
  names: string[],
  mode: IDBTransactionMode,
  action: (tx: IDBTransaction) => Promise<T>,
) {
  const db = await connect();
  const tx = db.transaction(names, mode);
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(storageError(tx.error ?? new Error("本机保存已中止。")));
  });
  // An IDB request can fail before its transaction's abort event is delivered.
  void done.catch(() => {});
  try {
    const result = await action(tx);
    await done;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* Already finished. */
    }
    throw storageError(error);
  }
}

export function currentId(): Promise<string> {
  if (!selected)
    selected = transaction(stores, "readwrite", async (tx) => {
      const settings = tx.objectStore("settings");
      const registry: Registry | undefined = await read(
        settings.get("registry"),
      );
      if (registry) return registry.active;
      const id = crypto.randomUUID();
      await read(tx.objectStore("workspaces").add(emptyWorkspace(), id));
      await read(
        settings.add(
          { active: id, libraries: [{ id, name: "我的文献库" }] },
          "registry",
        ),
      );
      return id;
    }).catch((error) => {
      selected = undefined;
      throw error;
    });
  return selected;
}

// Only committed view objects may be reused. Draft edits and portable
// snapshots always use their own copy. One transaction checks both stores.
const views = new Map<string, { revision: string; ref: WeakRef<Workspace> }>();
const revisionKey = (id: string) => ["workspace-revision", id];
async function bump(tx: IDBTransaction, id: string) {
  const revision = crypto.randomUUID();
  await read(tx.objectStore("settings").put(revision, revisionKey(id)));
  return revision;
}
function remember(id: string, revision: string, value: Workspace) {
  views.set(id, {revision, ref: new WeakRef(value)});
  return value;
}

export async function readView(id: string) {
  const {revision, value} = await transaction(stores, "readonly", async tx => {
    const revision: string = (await read(tx.objectStore("settings").get(revisionKey(id)))) ?? "initial";
    const cached = views.get(id);
    const hit = cached?.revision === revision ? cached.ref.deref() : undefined;
    if (hit) return {revision, value: hit};
    const raw: Workspace | undefined = await read(tx.objectStore("workspaces").get(id));
    if (!raw) throw Error("找不到此文献库。");
    return {revision, value: await overlay(tx, id, raw)};
  });
  return remember(id, revision, value);
}

export async function readLibrary(id: string) {
  return transaction(stores, "readonly", async (tx) => {
    const workspace: Workspace | undefined = await read(
      tx.objectStore("workspaces").get(id),
    );
    if (!workspace) throw new Error("找不到此文献库。");
    return overlay(tx,id,workspace);
  });
}

export async function modifyLibrary(id: string, change: (draft: Workspace) => void) {
  const {workspace,revision} = await transaction(stores, "readwrite", async (tx) => {
    const store = tx.objectStore("workspaces");
    const draft: Workspace | undefined = await read(store.get(id));
    if (!draft) throw new Error("找不到此文献库。");
    await overlay(tx,id,draft,true);
    change(draft);
    await read(store.put(draft, id));
    return {workspace: draft, revision: await bump(tx, id)};
  });
  remember(id, revision, workspace);
  changes.postMessage(id);
  scheduleMirror(id, readView);
  return workspace;
}

export async function openWorkspace() {
  return readLibrary(await currentId());
}

export async function backupSnapshot() {
  const id = await currentId();
  return {
    id,
    workspace: await readLibrary(id),
    readFile: (hash: string) => getLibraryFile(id, hash),
  };
}

export async function updateWorkspace(change: (draft: Workspace) => void) {
  return modifyLibrary(await currentId(), change);
}

// In-flight workbench edits stay with their library when the user switches.
export function bindWorkspaceWriter(): (
  change: (draft: Workspace) => void,
) => Promise<Workspace | null> {
  const library = currentId();
  return async (change) => {
    const id = await library;
    const workspace = await modifyLibrary(id, change);
    return id === (await currentId()) ? workspace : null;
  };
}

export async function listWorkspaces() {
  const id = await currentId();
  return transaction(["settings"], "readonly", async (tx) => {
    const registry: Registry = await read(
      tx.objectStore("settings").get("registry"),
    );
    return registry.libraries.map((library) => ({
      ...library,
      active: library.id === id,
    }));
  });
}

export async function switchWorkspace(id: string) {
  await currentId();
  const workspace = await transaction(stores, "readwrite", async (tx) => {
    const settings = tx.objectStore("settings");
    const registry: Registry = await read(settings.get("registry"));
    const workspace: Workspace | undefined = await read(
      tx.objectStore("workspaces").get(id),
    );
    if (!workspace) throw new Error("该文献库不存在。");
    await read(settings.put({ ...registry, active: id }, "registry"));
    return overlay(tx,id,workspace);
  });
  selected = Promise.resolve(id);
  return workspace;
}

export async function addRestoredLibrary(
  id: string,
  workspace: Workspace,
  name: string,
) {
  await currentId();
  await transaction(stores, "readwrite", async (tx) => {
    const settings = tx.objectStore("settings");
    const registry: Registry = await read(settings.get("registry"));
    registry.active = id;
    registry.libraries.push({ id, name });
    await read(tx.objectStore("workspaces").add(workspace, id));
    await read(settings.put(registry, "registry"));
  });
  selected = Promise.resolve(id);
  return workspace;
}

export async function digest(blob: Blob | ArrayBuffer) {
  const bytes = await crypto.subtle.digest("SHA-256", blob instanceof ArrayBuffer ? blob : await blob.arrayBuffer());
  return Array.from(new Uint8Array(bytes), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
}

async function libraryDirectory(id: string, create = false) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("文献库标识无效。");
  if (!navigator.storage?.getDirectory)
    throw new Error(
      "此浏览器无法访问本地文件存储。请在桌面 Chrome 或 Edge 中通过 HTTPS 或 localhost 打开。",
    );
  return (await navigator.storage.getDirectory()).getDirectoryHandle(id, {
    create,
  });
}

async function fileHandle(id: string, hash: string, create = false) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("附件指纹无效。");
  const dir = await libraryDirectory(id, create);
  return dir.getFileHandle(hash + ".pdf", { create });
}

async function attachmentAddress(id: string, workspace: Workspace, hash: string) {
  const paper = workspace.papers.find((item) => item.files.includes(hash));
  const file = workspace.files[hash];
  if (!paper || !file) return;
  return [id, await diskPaperId(paper.id), hash, file.name] as const;
}

export async function getLibraryFile(id: string, hash: string): Promise<Blob> {
  try {
    return await (await fileHandle(id, hash)).getFile();
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "NotFoundError"))
      throw storageError(error);
  }
  const address = await attachmentAddress(id, await readLibrary(id), hash);
  const file = address && await readLocalPdf(...address).catch(() => null);
  if (file && (await digest(file)) === hash) return file;
  throw new Error("此设备缺少可用的原 PDF。请选择相同文件重新关联。");
}

export async function getFile(hash: string): Promise<Blob> {
  return getLibraryFile(await currentId(), hash);
}

async function writeFile(id: string, hash: string, file: Blob) {
  try {
    const handle = await fileHandle(id, hash, true);
    const existing = await handle.getFile();
    if (existing.size === file.size && (await digest(existing)) === hash)
      return;
    const writer = await handle.createWritable();
    try {
      await writer.write(file);
      await writer.close();
    } catch (error) {
      try {
        await writer.abort();
      } catch {
        /* Closing can already have aborted the writer. */
      }
      throw error;
    }
  } catch (error) {
    throw storageError(error);
  }
}

export async function verifyAndStoreFile(id: string, hash: string, file: Blob) {
  if ((await digest(file)) !== hash)
    throw new Error("文件内容与原 PDF 不一致，请选择相同版本。");
  await writeFile(id, hash, file);
}

export async function repairFile(id: string, hash: string, file: Blob) {
  await verifyAndStoreFile(id, hash, file);
  const address = await attachmentAddress(id, await readLibrary(id), hash);
  if (!address) return true;
  return writeLocalPdf(...address, file).then(() => true, () => false);
}

const diskSyncs = new Map<string, Promise<number | null>>();

export async function syncLibraryFiles(libraryId?: string, verify=false): Promise<number | null> {
  const id = libraryId ?? await currentId();
  const previous = diskSyncs.get(id);
  // Each caller gets a snapshot taken after any already queued migration.
  const task = (async () => {
    await previous?.catch(() => {});
    const present = await listLocalPdfs(id);
    if (!present) return null;
    const workspace = await readLibrary(id);
    const byHash = new Map<string, typeof present>();
    for (const entry of present) {
      const locations = byHash.get(entry.hash) || [];
      locations.push(entry);
      byHash.set(entry.hash, locations);
    }
    const papers = await Promise.all(workspace.papers.map(async (paper) => ({
      id: await diskPaperId(paper.id),
      files: new Set(paper.files),
    })));
    const byPaper = new Map(papers.map((paper) => [paper.id, paper.files]));
    let failures = 0;
    for (const paper of papers) {
      for (const hash of paper.files) {
        const file = workspace.files[hash];
        if (!file) continue;
        const existing = byHash.get(hash) ?? [];
        try {
          let ready = existing.some((item) => item.paperId === paper.id);
          for (const origin of existing) {
            if (byPaper.get(origin.paperId)?.has(hash)) continue;
            if (await moveLocalPdf(id, origin.paperId, paper.id, hash, file.name)) {
              ready = true;
              origin.paperId = paper.id;
            }
          }
          if (!ready) {
            const bytes = await getLibraryFile(id, hash);
            await writeLocalPdf(id, paper.id, hash, file.name, bytes);
          }
          if (verify) {
            const copy=await readLocalPdf(id,paper.id,hash,file.name);
            if (!copy || await digest(copy)!==hash) failures++;
          }
        } catch {
          failures++;
        }
      }
    }
    return failures;
  })().finally(() => {
    if (diskSyncs.get(id) === task) diskSyncs.delete(id);
  });
  diskSyncs.set(id, task);
  return task;
}

export async function discardStagedFiles(id: string) {
  if ((await listWorkspaces()).some((library) => library.id === id)) return;
  try {
    const dir = await libraryDirectory(id);
    await (
      await navigator.storage.getDirectory()
    ).removeEntry(dir.name, { recursive: true });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "NotFoundError"))
      throw error;
  }
}

async function notifyCurrent(id: string, workspace: Workspace, notify: Notify) {
  if (id === (await currentId())) notify(workspace);
}

const indexing = new Map<string, Promise<void>>();

async function indexAttachment(id: string, file: Attachment, notify: Notify) {
  const key = id + "/" + file.hash;
  const existing = indexing.get(key);
  if (existing) return existing;
  const work = async () => {
    const pdf = await loadPdf(await getLibraryFile(id, file.hash));
    try {
      // Persist chunks so a refresh only repeats the last few pages.
      for (
        let first = file.texts.length + 1;
        first <= pdf.numPages;
        first += 8
      ) {
        const texts: string[] = [];
        for (
          let page = first;
          page <= Math.min(first + 7, pdf.numPages);
          page++
        ) {
          texts.push(await pageText(pdf, page));
        }
        const workspace = await modifyLibrary(id, (draft) => {
          const attachment = draft.files[file.hash];
          if (!attachment) return;
          texts.forEach((text, index) => {
            attachment.texts[first - 1 + index] = text;
          });
          attachment.indexing =
            attachment.texts.length === pdf.numPages ? "ready" : "pending";
          delete attachment.error;
        });
        await notifyCurrent(id, workspace, notify);
      }
    } finally {
      await pdf.destroy();
    }
  };
  const task = work()
    .catch(async (reason) => {
      const workspace = await modifyLibrary(id, (draft) => {
        const attachment = draft.files[file.hash];
        if (attachment && attachment.indexing !== "ready") {
          attachment.indexing = "error";
          attachment.error = storageError(reason).message;
        }
      });
      await notifyCurrent(id, workspace, notify);
    })
    .finally(() => indexing.delete(key));
  indexing.set(key, task);
  return task;
}

export async function resumeIndexing(notify: Notify) {
  const id = await currentId();
  const workspace = await readView(id);
  for (const file of Object.values(workspace.files)) {
    if (file.indexing !== "ready") await indexAttachment(id, file, notify);
  }
}

export async function importFiles(
  files: File[],
  notify: Notify,
  onAdded?: (library:string,hash:string)=>void,
  companions?: ReadonlyMap<File,Companion>,
  progress?: (current:number,total:number)=>void,
  expectedLibrary?: string,
): Promise<string> {
  const id = await currentId();
  if (expectedLibrary && id !== expectedLibrary) throw Error("文献库已切换，请重新选择文件夹。");
  let added = 0, duplicates = 0, notesAdded = 0;
  const failures: string[] = [];
  for (const [index,file] of files.entries()) {
    progress?.(index+1,files.length);
    try {
      const hash = await digest(file);
      const companion = companions?.get(file);
      if (companions && companion?.hash !== hash) throw Error("PDF 已变化，请重新选择文件夹核对。");
      const previous = await readLibrary(id);
      const exists = !!previous.files[hash];
      const supplied = companion?.arxiv || filenameArxiv(file.name);
      const patchId = exists && supplied && !previous.files[hash].arxiv && !previous.files[hash].publication?.arxiv;
      const complete = exists && !patchId && (!companion || companion.notes.every(note => previous.notes.some(n => n.id === note.id)));
      let fields: Awaited<ReturnType<typeof paperMetadata>> | undefined;
      let pages = 0;
      if (!exists) {
        const pdf = await loadPdf(file);
        try {
          pages = pdf.numPages;
          fields = await paperMetadata(pdf, file.name);
        } finally {
          await pdf.destroy();
        }
      }
      await writeFile(id, hash, file);
      if (complete) {
        duplicates++;
        continue;
      }
      let inserted = false, attached = 0;
      const workspace = await modifyLibrary(id, (draft) => {
        if (!draft.files[hash]) {
          if (!fields) throw Error("原论文已移除，请重新选择文件夹。");
          const {doi,arxiv,hasTitle,...paperFields}=fields;
          draft.files[hash] = {
            doi,arxiv:companion?.arxiv || arxiv,hasTitle:hasTitle || !!companion?.title,
            hash, name:file.name, pages, texts:[], indexing:"pending",
          };
          draft.papers.unshift({
            ...paperFields, title:companion?.title || paperFields.title,
            id: crypto.randomUUID(), tags:[], status:"待读", favorite:false,
            added:Date.now(), inbox:true, files:[hash],
          });
          inserted = true;
        } else if (supplied && !draft.files[hash].publication?.arxiv) {
          draft.files[hash].arxiv ||= supplied;
        }
        if (!companion) return;
        const owners = draft.papers.filter(p => p.files.includes(hash));
        if (owners.length !== 1) throw Error("无法唯一确定附件所属论文，已跳过笔记。");
        for (const note of companion.notes) {
          const url=guideMeta(note)?.url;
          if (draft.notes.some(n => n.id === note.id ||
              (url && n.paperId===owners[0].id && n.id.startsWith("md-"+hash+"-") && guideMeta(n)?.url===url))) continue;
          draft.notes.push({...note,kind:"note",paperId:owners[0].id,updated:Date.now()});
          attached++;
        }
      });
      notesAdded += attached;
      if (inserted) { added++; onAdded?.(id,hash); }
      else duplicates++;
      await notifyCurrent(id, workspace, notify);
    } catch (reason) {
      const error = storageError(reason);
      const message =
        error.name === "PasswordException"
          ? "此 PDF 需要密码，请先导入已解锁的副本。"
          : error.name === "InvalidPDFException"
            ? "文件不是可读取的 PDF。"
            : error.message;
      failures.push(file.name + "：" + message);
    }
  }
  const unsaved = added || duplicates
    ? await syncLibraryFiles(id).catch(() => null)
    : 0;
  if (id === (await currentId())) {
    try {
      await resumeIndexing(notify);
    } catch (error) {
      failures.push("全文索引：" + storageError(error).message);
    }
  }
  const counts = "已导入 " + added + " 篇，重复 " + duplicates + " 份";
  return counts + (companions ? "，新增配套笔记 " + notesAdded + " 条" : "") + "。" +
    (failures.length ? failures.length + " 项失败：" + failures.join("；") + "。" : "") +
    (unsaved === null || unsaved > 0 ? "部分 PDF 仅保存在浏览器，可在导入页重试写入本地文件夹。" : "");
}
