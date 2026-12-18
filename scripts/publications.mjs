import { lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { ApiError, isWorkspaceRequest, readJson, send } from "./local-ai.mjs";
import { lookupPublication } from "./publication-lookup.mjs";
import { mergePublication, validPublication } from "../src/publicationData.mjs";

const base = "/api/publications/";
const root = fileURLToPath(new URL("../文献库", import.meta.url));
const sha = /^[a-f0-9]{64}$/;
const pending = new Map();

async function indexFile(library, create) {
  const directory = process.env.YDT_PDF_ROOT ? resolve(process.env.YDT_PDF_ROOT) : root;
  const folder = join(directory, library);
  for (const path of [directory, folder]) {
    if (create) await mkdir(path).catch(e => { if (e.code !== "EEXIST") throw e; });
    const stat = await lstat(path).catch(e => { if (e.code !== "ENOENT") throw e; });
    if (!stat) return;
    if (!stat.isDirectory()) throw new ApiError(409, "发表索引只能存入普通文献库目录。");
  }
  return join(folder, "publications.json");
}

async function readIndex(path) {
  if (!path) return {};
  const stat = await lstat(path).catch(e => { if (e.code !== "ENOENT") throw e; });
  if (!stat) return {};
  if (!stat.isFile() || stat.size > 32 * 1024 * 1024) throw new ApiError(409, "发表索引文件异常。");
  const data = JSON.parse(await readFile(path, "utf8"));
  if (!data || typeof data !== "object" || Array.isArray(data) ||
      !Object.entries(data).every(([key,value]) => sha.test(key) && validPublication(value)))
    throw new ApiError(409, "发表索引格式异常，原文件已保留。");
  return data;
}

// Serialize only the local read-modify-rename, never hold the lock across a network request.
async function store(path, hash, incoming) {
  const work = (pending.get(path) || Promise.resolve()).catch(()=>{}).then(async () => {
    const data = await readIndex(path);
    const publication = mergePublication(data[hash], incoming);
    data[hash] = publication;
    const bytes = JSON.stringify(data);
    if (Buffer.byteLength(bytes) > 32 * 1024 * 1024) throw new ApiError(413,"发表索引超过 32 MB。");
    const temporary = path+"."+randomUUID()+".tmp";
    try {
      await writeFile(temporary,bytes,{flag:"wx"});
      await rename(temporary,path);
    } finally {
      await unlink(temporary).catch(()=>{});
    }
    return publication;
  });
  pending.set(path,work);
  try { return await work; }
  finally { if (pending.get(path) === work) pending.delete(path); }
}

export async function handlePublications(req,res,next) {
  if (!req.url?.startsWith(base)) return next();
  if (!isWorkspaceRequest(req, "publications")) return send(res,403,{error:"请在研读台中查看发表信息。"});
  const library = req.url.slice(base.length);
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(library))
    return send(res,400,{error:"文献库编号无效。"});
  try {
    if (req.method === "GET") return send(res,200,await readIndex(await indexFile(library,false)));
    if (req.method !== "POST") throw new ApiError(405,"请求方式有误。");
    if (process.env.YDT_PUBLICATION_NETWORK === "off") throw new ApiError(503,"当前服务已关闭发表信息联网查询。");
    const body = await readJson(req,16384,"题录信息过长。");
    if (typeof body?.hash !== "string" || !sha.test(body.hash) ||
        !["title","authors","arxiv","doi"].every(k=>typeof body[k]==="string" && body[k].length<=1024) ||
        !(body.title.trim() || body.arxiv || body.doi)) throw new ApiError(400,"缺少有效的论文题名或标识符。");
    const {hash,title,authors,arxiv,doi} = body;
    const previous = body.previous;
    if (previous !== undefined && !validPublication(previous)) throw new ApiError(400,"现有发表信息格式无效。");
    const stop = new AbortController();
    res.once("close",()=>stop.abort());
    let match;
    try {
      match = await lookupPublication({title,authors,arxiv,doi},(url,options) =>
        fetch(url,{...options,redirect:"error",signal:options?.signal
          ? AbortSignal.any([options.signal,stop.signal]) : stop.signal}));
    } catch (e) {
      throw new ApiError(502, e.message || "题录服务未响应，请稍后重试。");
    }
    if (res.destroyed) return;
    const updated = {...(match || {status:"暂未查到",venue:"",year:null,type:"",source:"",proof:"未找到可靠匹配"}),
      checkedAt:Date.now()};
    if (!validPublication(updated)) throw new ApiError(502,"返回的题录不完整，已保留旧信息。");
    const saved = await store(await indexFile(library,true),hash,mergePublication(previous,updated));
    return send(res,200,saved);
  } catch (e) {
    send(res,e instanceof ApiError ? e.status : 500,{error:e instanceof ApiError ? e.message : "无法读写本机发表索引，原文件已保留。"});
  }
}
