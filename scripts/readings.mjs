import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ApiError, isWorkspaceRequest, readJson, send } from "./local-ai.mjs";

const base = "/api/readings/";
const defaultRoot = fileURLToPath(new URL("../文献库", import.meta.url));
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sha = /^[0-9a-f]{64}$/;
const isPaper = id => uuid.test(id) || sha.test(id);
const libraryDoc = name => name?.endsWith(".md") && uuid.test(name.slice(0, -3));
const documents = ["abstract", "overview", "analysis", "raw", "profile"];
const isDoc = name => documents.some(key => name === key + ".md");
const isPicture = name => /^[\p{L}\p{N}_-][\p{L}\p{N}._ -]{0,115}\.(?:png|jpe?g|webp|gif)$/iu.test(name)
  && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name);
function validPath(parts) {
  return parts.length === 1 && isDoc(parts[0])
    || parts.length === 2 && parts[0] === "figures" && isPicture(parts[1])
    || parts.length === 3 && parts[0] === "history" && sha.test(parts[1]) && isDoc(parts[2]);
}

async function info(path) {
  try { return await lstat(path); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
}
async function dir(path, create = false) {
  if (create) await mkdir(path).catch(e => { if (e.code !== "EEXIST") throw e; });
  const stat = await info(path);
  if (stat && !stat.isDirectory()) throw new ApiError(409, "研读目录必须是本机普通目录。");
  return !!stat;
}

async function locate(root, parts, create = false) {
  let path = root;
  for (const part of parts) {
    path = join(path, part);
    if (!await dir(path, create)) return;
  }
  return path;
}

const hashOf = bytes => createHash("sha256").update(bytes).digest("hex");
const maxFile = 32 * 1024 * 1024;
async function readRegular(path) {
  const stat = await info(path);
  if (!stat) return;
  if (!stat.isFile()) throw new ApiError(409, "研读文件必须是本机普通文件。");
  if (stat.size > maxFile) throw new ApiError(413, "单个研读文件超过 32 MB。");
  return readFile(path);
}

function decodeMarkdown(data) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(data); }
  catch { throw new ApiError(422, "请将 Markdown 文件另存为 UTF-8 编码后再试。"); }
}

async function snapshot(folder) {
  const bytes = new Map();
  const docs = { abstract: "", overview: "", analysis: "" };
  if (folder) {
    for (const key of documents) {
      const data = await readRegular(join(folder, key + ".md"));
      if (data === undefined) continue;
      bytes.set(key, data);
      docs[key] = decodeMarkdown(data);
    }
  }
  docs.revision = bytes.size ? hashOf(JSON.stringify([...bytes].map(([key, data]) => [key, hashOf(data)]))) : "";
  return { docs, bytes };
}

// Serialize compare-and-swap across tabs. Compile all changes off to the side,
// then rename each file atomically. The old copy is retained even on I/O failure.
const writes = new Map();
async function serialize(folder, run) {
  const next = (writes.get(folder) || Promise.resolve()).catch(() => {}).then(run);
  writes.set(folder, next);
  try { return await next; }
  finally { if (writes.get(folder) === next) writes.delete(folder); }
}

async function createOnce(path, data) {
  const old = await readRegular(path);
  if (old) {
    if (old.equals(data)) return;
    throw new ApiError(409, "同名研读文件已存在，请换一个名称。");
  }
  await writeFile(path, data, { flag: "wx" });
}

async function save(folder, payload) {
  if (!payload || typeof payload.revision !== "string" ||
      documents.some(key => !((key === "raw" || key === "profile") && payload[key] === undefined) && typeof payload[key] !== "string")) {
    throw new ApiError(400, "研读稿内容或版本无效。");
  }
  const before = await snapshot(folder);
  const conflict = () => new ApiError(409, "研读稿已在其他窗口或磁盘上修改。请重新载入后比较再保存。");
  if (payload.revision !== before.docs.revision) throw conflict();
  const changed = documents.filter(key => payload[key] !== undefined &&
    (!before.bytes.has(key) || payload[key] !== before.docs[key]));
  if (!changed.length) return before.docs;
  if (before.bytes.size) {
    const history = await locate(folder, ["history", before.docs.revision], true);
    for (const [key, data] of before.bytes) await createOnce(join(history, key + ".md"), data);
  }
  const updates = changed.map(key => ({
    key, path: join(folder, key + ".md"), temp: join(folder, "." + randomUUID() + ".tmp"),
  }));
  try {
    for (const { key, temp } of updates) {
      await writeFile(temp, payload[key], { flag: "wx" });
    }
    if ((await snapshot(folder)).docs.revision !== payload.revision) throw conflict();
    const done = [];
    try {
      for (const update of updates) {
        await rename(update.temp, update.path);
        done.push(update);
      }
    } catch (error) {
      for (const { key, path, temp } of done) {
        const old = before.bytes.get(key);
        if (old) {
          await writeFile(temp, old, { flag: "wx" });
          await rename(temp, path);
        } else await unlink(path);
      }
      throw error;
    }
    return (await snapshot(folder)).docs;
  } finally {
    for (const { temp } of updates) await unlink(temp).catch(() => {});
  }
}

// Snapshot only the supported documents, history and figures. Never walk
// arbitrary paths or include other files from the paper directory in exports.
async function inventory(folder, prefix = []) {
  const entries = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const parts = [...prefix, entry.name];
    if (entry.isFile() && validPath(parts)) entries.push(parts.join("/"));
    if (entry.isDirectory() && ((!prefix.length && ["figures", "history"].includes(entry.name))
      || (prefix.length === 1 && prefix[0] === "history" && sha.test(entry.name)))) {
      entries.push(...await inventory(join(folder, entry.name), parts));
    }
  }
  return entries;
}

async function libraryDocs(folder) {
  if (!folder) return [];
  const entries = await readdir(folder, { withFileTypes: true });
  return entries.filter(file => file.isFile() && libraryDoc(file.name)).map(file => file.name);
}

async function listIdeas(folder) {
  const items = [];
  for (const name of await libraryDocs(folder)) {
    const bytes = await readRegular(join(folder, name));
    if (bytes) items.push({ id: name.slice(0, -3), markdown: decodeMarkdown(bytes), revision: hashOf(bytes) });
  }
  return { items };
}

async function listFiles(folder) {
  const files = [];
  if (!folder) return files;
  for (const paper of await readdir(folder)) {
    if (paper === "research" || paper === "ideas") {
      const source = await locate(folder, [paper]);
      for (const name of await libraryDocs(source)) files.push(paper + "/" + name);
      continue;
    }
    if (!isPaper(paper)) continue;
    const versions = await locate(folder, [paper, "readings"]);
    if (!versions) continue;
    for (const hash of await readdir(versions)) {
      if (!sha.test(hash)) continue;
      const source = await locate(versions, [hash]);
      for (const name of await inventory(source)) files.push([paper, hash, name].join("/"));
    }
  }
  return files;
}

export async function moveReading(sourceFolder, targetFolder, hash) {
  const source = await locate(sourceFolder, ["readings", hash]);
  if (!source) return;
  await serialize(source, async () => {
    const target = await locate(targetFolder, ["readings"], true);
    if (await info(join(target, hash))) throw new ApiError(409, "目标版本已有研读文件，请核对两份内容。");
    await rename(source, join(target, hash));
  });
}

async function saveAsset(req, path, idea = false) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxFile) throw new ApiError(413, "单个研读文件超过 32 MB。");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (idea) decodeMarkdown(bytes);
  const expected = idea ? req.headers["if-match"] : undefined;
  if (expected === undefined) {
    await createOnce(path, bytes);
  } else {
    if (!sha.test(expected)) throw new ApiError(400, "想法版本号无效。");
    const temp = path + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temp, bytes, { flag: "wx" });
      const previous = await readRegular(path);
      if (!previous || hashOf(previous) !== expected)
        throw new ApiError(409, "这条想法已在其他窗口或磁盘上更改，请重新载入后再保存。");
      await rename(temp, path);
    } finally {
      await unlink(temp).catch(() => {});
    }
  }
  return { sha256: hashOf(bytes) };
}

export async function handleReadings(req, res, next) {
  if (!req.url?.startsWith(base)) return next();
  try {
    const root = process.env.YDT_PDF_ROOT ? resolve(process.env.YDT_PDF_ROOT) : defaultRoot;
    const url = new URL(req.url, "http://127.0.0.1");
    const [id, paper, hash, ...parts] = url.pathname.slice(base.length).split("/").map(decodeURIComponent);
    const image = parts[0] === "figures" && validPath(parts);
    const embedded = image && req.method === "GET" && req.headers["sec-fetch-site"] === "same-origin"
      && req.headers["sec-fetch-dest"] === "image";
    if (!isWorkspaceRequest(req, embedded ? undefined : "readings"))
      throw new ApiError(403, "请在本机研读台内访问研读稿。");
    if (!uuid.test(id)) throw new ApiError(400, "文献库标识无效。");
    if (!paper && hash === undefined && req.method === "GET") {
      const library = await locate(root, [id]);
      // Explicitly discarded revisions are distinct from temporarily missing files.
      const ledger = library && await locate(library, [".analysis"]);
      const bytes = ledger && await readRegular(join(ledger, "discarded-readings.json"));
      const discarded = bytes ? JSON.parse(bytes.toString("utf8")) : [];
      const files = (await listFiles(library)).sort();
      if (url.searchParams.has("revisions")) {
        const revisions={};
        for(const name of files){
          const [pid,hash,doc,...tail]=name.split("/");
          if(!isPaper(pid) || !doc || tail.length || !isDoc(doc))continue;
          const key=pid+"/"+hash;
          if(key in revisions)continue;
          const folder=await locate(library,[pid,"readings",hash]);
          revisions[key]=await serialize(folder,async()=>(await snapshot(folder)).docs.revision);
        }
        return send(res,200,{files,revisions,discarded});
      }
      if (url.searchParams.has("inventory")) {
        const assets = [];
        for (const name of files) {
          const [paper, ...parts] = name.split("/");
          const leaf = parts.pop();
          if (isPaper(paper)) parts.unshift("readings");
          const source = await locate(library, [paper,...parts]);
          const data = source && await readRegular(join(source,leaf));
          if (!data) throw conflict();
          assets.push({name,size:data.length,sha:hashOf(data)});
        }
        return send(res,200,{present:!!library,assets});
      }
      return send(res, 200, {
        files,
        discarded: discarded.filter(row => isPaper(row.paper) && sha.test(row.hash) && sha.test(row.revision))
          .map(({paper,hash,revision})=>({paper,hash,revision})),
      });
    }
    if (paper === "ideas" && hash === undefined && req.method === "GET") {
      const folder = await locate(root, [id, paper]);
      return send(res, 200, folder ? await serialize(folder, () => listIdeas(folder)) : { items: [] });
    }
    // Ideas can exist before any PDF. Reports remain immutable, even with If-Match.
    if ((paper === "research" || paper === "ideas") && libraryDoc(hash) && !parts.length) {
      const write = req.method === "PUT";
      if (!write && req.method !== "GET") throw new ApiError(405, "不支持的文档操作。");
      if (write) await dir(root, true);
      const folder = await locate(root, [id, paper], write);
      if (write) return send(res, 200, await serialize(folder, () => saveAsset(req, join(folder, hash), paper === "ideas")));
      const bytes = folder && await readRegular(join(folder, hash));
      if (!bytes) throw new ApiError(404, "未找到文档。");
      res.writeHead(200,{"Content-Type":"text/markdown; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
      return res.end(bytes);
    }
    if (!isPaper(paper) || !sha.test(hash) || (parts.length && !validPath(parts)))
      throw new ApiError(400, "研读文件地址无效。");
    const write = req.method === "PUT";
    if (!write && req.method !== "GET") throw new ApiError(405, "不支持的研读操作。");
    const folder = await locate(root, [id, paper, "readings", hash], write);
    if (!parts.length) {
      if (write) {
        const body = await readJson(req, maxFile, "研读稿超过 32 MB。");
        return send(res, 200, await serialize(folder, () => save(folder, body)));
      }
      return send(res, 200, folder ? await serialize(folder, async () => (await snapshot(folder)).docs)
        : (await snapshot()).docs);
    }
    const parent = folder && await locate(folder, parts.slice(0, -1), write);
    if (!parent) throw new ApiError(404, "未找到研读文件。");
    const path = join(parent, parts.at(-1));
    if (write) return send(res, 200, await serialize(folder, () => saveAsset(req, path)));
    const data = await readRegular(path);
    if (!data) throw new ApiError(404, "未找到研读文件。");
    const type = image ? "image/" + path.split(".").pop().toLowerCase().replace(/^jpg$/, "jpeg") : "text/markdown; charset=utf-8";
    res.writeHead(200, {
      "Content-Type": type, "Content-Length": data.length,
      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
    });
    res.end(data);
  } catch (e) {
    if (e instanceof ApiError) return send(res, e.status, { error: e.message });
    if (e instanceof URIError) return send(res, 400, { error: "文件地址编码无效。" });
    send(res, 500, { error: e.code === "ENOSPC" ? "磁盘空间不足。" : "无法读写研读文件，请检查本地目录及文件权限。" });
  }
}
