import { createHash, randomUUID } from "node:crypto";
import { mkdir, rmdir, readFile, readdir, lstat, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { profiles, pdfProfile } from "../src/analysisProfiles.mjs";
import { readAnalysisResponse } from "./analysis-response.mjs";
import { Agent } from "undici";
import { arxivId } from "../src/arxiv.mjs";
import { checkAnalysis } from "../src/analysisQuality.mjs";
import { splitAnalysis } from "../src/analysisMarkdown.mjs";
import { directionPrompt, proposedDirection, directionKey, validDirection, labelLines } from "../src/directionRules.mjs";
import { ApiError, isWorkspaceRequest, readJson, send } from "./local-ai.mjs";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const root = fileURLToPath(new URL("../文献库/", import.meta.url));
const template = new URL("../prompts/论文精读.md", import.meta.url);
const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex");
const tickets = new Map(), active = new Set();
const ttl = 30 * 60 * 1000;
// Node's fetch defaults to five minutes for headers and for body inactivity.
// Only the PDF request uses this pool. Its signal bounds upload, wait and read.
const pdfGateway = new Agent({ headersTimeout: 0, bodyTimeout: 0 });
const route = "/api/analysis/";
const invalid = (message) => new ApiError(400, message);

function gateway(value) {
  let url;
  try { url = new URL(value); } catch { throw invalid("请填写本机网关地址。"); }
  if (!["http:", "https:"].includes(url.protocol) ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
      !["/", "/v1", "/v1/"].includes(url.pathname) ||
      url.search || url.hash || url.username || url.password)
    throw invalid("精读仅支持本机回环网关，如 http://127.0.0.1:3425。");
  return url.origin + "/v1";
}

function headers(base) {
  const key = base === "http://127.0.0.1:3425/v1"
    ? process.env.YDT_GATEWAY_KEY || process.env.ATLAS_GATEWAY_KEY || "local"
    : "local";
  return { Authorization: "Bearer " + key, "Content-Type": "application/json" };
}

// The ledger is local to the service. It survives a tab closing between sending
// a PDF and saving the parsed note. It never contains the API key or PDF bytes.
async function ledger(id) {
  if (!uuid.test(id)) throw invalid("文献库标识无效。");
  let path = process.env.YDT_PDF_ROOT || root;
  await mkdir(path, { recursive: true });
  for (const part of [id, ".analysis"]) {
    path = join(path, part);
    try { await mkdir(path); } catch (e) { if (e.code !== "EEXIST") throw e; }
    if (!(await lstat(path)).isDirectory()) throw invalid("解析记录目录无效。");
  }
  return path;
}

async function receipt(path, id) {
  if (!uuid.test(id)) throw invalid("记录编号无效。");
  const name = join(path, id + ".json");
  if (!(await lstat(name)).isFile()) throw invalid("记录文件无效。");
  // Apply the same gate to old receipts without mutating the original evidence.
  const row=JSON.parse(await readFile(name,"utf8"));
  if(row?.id!==id||!sha.test(row.hash)||!sha.test(row.version)||!Number.isFinite(row.started)||
    typeof row.model!=="string"||!row.model.trim()||!["completed","review","failed"].includes(row.status)||
    (row.mode!==undefined&&!["classify","value","digest"].includes(row.mode))||
    (row.status==="completed" && typeof row.text!=="string")||
    (row.text!==undefined&&typeof row.text!=="string"))throw invalid("解析回执身份或内容损坏 "+id);
  return assess(row);
}

function assess(record, source) {
  if (record.status !== "completed") return record;
  if (record.mode) {
    const text=record.text || "";
    const valid=record.mode==="digest"
      ? /^## 导读增强\s*$/m.test(text) && text.trim().length>=60 && labelLines(text).some(([field,name])=>field==="主类" && validDirection(name))
      : record.mode==="classify"
      ? labelLines(text).some(([field,name])=>field==="主类" && validDirection(name))
      : text.trim().length>=40 && /^#{1,4}\s*研究价值/m.test(text);
    if(!valid) {
      record.status="review";
      record.issue="structure";
      record.error=record.mode==="digest" ? "缺少导读增强正文或有效分类。" : record.mode==="classify" ? "没有可审核的分类主类。" : "缺少研究价值章节或内容过短。";
    }
    return record;
  }
  const issue = checkAnalysis(record.text || "", source);
  if (issue) {
    record.status = "review";
    record.issue = issue.code;
    record.error = issue.reason;
  }
  return record;
}

// Cache a projection only while its on-disk identity is unchanged.
async function history(path, cache, dispatch=false) {
  const records=[];
  for(const item of await readdir(path)){
    const id=item.slice(0,-5);
    if(!item.endsWith(".json")||!uuid.test(id))continue;
    try {
      const st=await lstat(join(path,item),{bigint:true});
      const identity=[st.ino,st.size,st.ctimeNs,st.mtimeNs].join("/");
      let row=cache?.get(id);
      if(row?.identity!==identity){
        const {text,directions,...summary}=await receipt(path,id);
        row={identity,data:{...summary,hasText:Boolean(text)}};
        cache?.set(id,row);
      }
      records.push(row.data);
    }catch{
      if(dispatch)throw new ApiError(409,"回执损坏或无法读取，已冻结本库发送。请核对记录 "+id+"，不要删除台账。");
      records.push({id,hash:"",started:0,model:"回执损坏",version:"",status:"review",seconds:0,error:"无法确认该条记录，已冻结发送，请核对原文件。"});
    }
  }
  return records.sort((a,b)=>b.started-a.started);
}
const uncertain=row=>row?.pending || row?.error==="发送结果待核查，请先核对网关。";
const lease=(path,hash)=>join(path,".dispatch-"+hash);
async function persist(path, record) {
  const name = join(path, record.id + ".json");
  const temp = join(path, randomUUID() + ".tmp");
  await writeFile(temp, JSON.stringify(record), { flag: "wx" });
  await rename(temp, name);
}

function directionList(names, allowEmpty = false) {
  if (names === undefined) return;
  if (!Array.isArray(names) || (!allowEmpty && !names.length) || names.some(name =>
    typeof name !== "string" || /[\r\n\u2028\u2029]/.test(name) || !validDirection(name)))
    throw invalid("研究方向列表无效，请使用简短、单行的方向名称。");
  const unique = new Map();
  for (const name of names) {
    const key = directionKey(name);
    if (!unique.has(key)) unique.set(key, name.trim());
  }
  return [...unique.values()];
}

function requestPrompt(prompt, directions) {
  const text = directions ? directionPrompt(prompt, directions) : prompt;
  if (text.length > 50000) throw invalid("加入研究方向后的提示词超过 50,000 字符，请缩短后重新预览。");
  return text;
}

function extendDirections(plan, record) {
  const { overview, analysis } = splitAnalysis(record.text);
  if (!overview || !analysis) return;
  const name = proposedDirection(analysis, plan.directions);
  if (!name || !validDirection(name) || plan.aliasKeys.has(directionKey(name))) return;
  // Replace the list so every in-flight receipt retains exactly the names sent.
  plan.directions = [...plan.directions, name];
  record.addedDirection = name;
}

// Freeze the delivery on a per-attachment basis. Older clients only send PDF.
function delivery(file, choice) {
  const { inputKind="pdf", inputHash, imagePages, arxiv }=file;
  if (!["text","illustrated","pdf","arxiv"].includes(inputKind) ||
      (choice==="auto" ? inputKind==="arxiv" : (choice??"pdf")!==inputKind))
    throw invalid("预览与所选输入方式不一致。");
  if (inputKind==="arxiv") {
    if (typeof arxiv!=="string" || !/^\d{4}\.\d{4,5}v[1-9]\d{0,5}$/.test(arxiv) || !arxivId(arxiv))
      throw invalid("请先核对 arXiv 版本编号。");
    return {inputKind,arxiv};
  }
  if (inputKind==="pdf") return {inputKind};
  if (typeof inputHash!=="string" || !sha.test(inputHash)) throw invalid("缺少逐页全文指纹。");
  if (inputKind==="text")return {inputKind,inputHash};
  if (!Array.isArray(imagePages) || !imagePages.length || imagePages.length>3 ||
      imagePages.some((n,i)=>!Number.isInteger(n) || n<1 || n>file.pages || (i && n<=imagePages[i-1])))
    throw invalid("请检查预览中的原文图页。");
  return {inputKind,inputHash,imagePages};
}

async function appendMaterial(req, file, content) {
  if (req.method!=="POST")throw invalid("请按预览提交论文材料。");
  if (file.inputKind==="arxiv") {
    const payload=await readJson(req,1024,"链接信息过长。");
    if(payload?.arxiv!==file.arxiv)throw invalid("arXiv 版本已变化，请重新预览。");
    // Never pass through an arbitrary URL or silently upload a local file.
    content.push({type:"input_file",file_url:"https://arxiv.org/pdf/"+file.arxiv});
    return;
  }
  const payload=await readJson(req,file.imagePages?24*1024*1024:6*1024*1024,"单篇材料过大，未发送。");
  if(typeof payload?.text!=="string" || !payload.text.startsWith("[PDF 第 1 页]\n") ||
      payload.text.length>1_000_000 || hashOf(payload.text)!==file.inputHash)
    throw invalid("逐页文字与预览不一致，请重新预览。");
  content.push({type:"input_text",text:payload.text});
  if (!file.imagePages) {
    if(payload.images!==undefined)throw invalid("逐页全文不附带页图。");
    return;
  }
  if (!Array.isArray(payload.images) || payload.images.length!==file.imagePages.length)
    throw invalid("图页数量有变化，请重新预览。");
  for(const [i,image] of payload.images.entries()) {
    if(image?.page!==file.imagePages[i] || typeof image.url!=="string" ||
        !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(image.url))
      throw invalid("原文页图与预览不符，请重新预览。");
    content.push({type:"input_text",text:"[PDF 第 "+image.page+" 页原图]"},
      {type:"input_image",image_url:image.url});
  }
}

async function preview(input) {
  const { files, libraryId, prompt, model, limit, mode, timeoutMinutes = 15 } = input;
  if (mode !== undefined && !["classify","value","digest"].includes(mode)) throw invalid("未知的解析模式。");
  const {inputChoice}=input;
  if (inputChoice!==undefined && (mode || !["auto","text","illustrated","pdf","arxiv"].includes(inputChoice)))
    throw invalid("输入方式无效。");
  const profile=input.profile ?? mode;
  if ((mode && profile!==mode) || (!mode && profile!==undefined && !pdfProfile(profile)))
    throw invalid("解析层级与发送材料不匹配。");
  const maxOutputTokens=profile ? profiles[profile].cap : 24000; // old clients
  const stream=input.stream===true;
  if (!Number.isInteger(timeoutMinutes) || timeoutMinutes < 1 || timeoutMinutes > 60)
    throw invalid("单篇超时请填写 1 到 60 之间的整数分钟。");
  const base = gateway(input.baseUrl);
  if (!Array.isArray(files) || !files.length || !Number.isSafeInteger(limit) ||
      limit < 1 || limit > files.length ||
      typeof prompt !== "string" || !prompt.trim() || prompt.length > 50000 ||
      typeof model !== "string" || !model.trim() || model.length > 400)
    throw invalid("请核对模型、提示词、附件和请求上限。");
  const directions = directionList(input.directions);
  // Keep merged and renamed labels local. Only current names reach the gateway.
  const aliasKeys = new Set(directionList(input.directionAliases, true)?.map(directionKey));
  const initialPrompt = requestPrompt(prompt, directions);
  const path = await ledger(libraryId);
  // Growing the vocabulary alone must never unlock a repeat request.
  const version = hashOf(mode ? mode+"\n"+prompt : prompt);
  const list = new Map(), cache = new Map(), sources = new Map();
  const past = await history(path, cache,true);
  const leases=new Set(await readdir(path)),latest=new Map(),matches=new Map(),frozen=new Set();
  for(const row of past){
    if(uncertain(row))frozen.add(row.hash);
    if(row.mode!==mode)continue;
    if(!latest.has(row.hash))latest.set(row.hash,row);
    if(row.version===version&&row.model===model&&!matches.has(row.hash))matches.set(row.hash,row);
  }
  for (const file of files) {
    if (!sha.test(file?.hash) || !Number.isInteger(file.pages) || file.pages < 1 ||
        list.has(file.hash)) throw invalid("PDF 指纹、页数无效或同一列表中有重复附件。");
    if (mode && !sha.test(file.inputHash)) throw invalid("轻量分析材料缺少指纹。");
    const last = matches.get(file.hash);
    // Local evidence is kept out of the outgoing model payload and the ledger.
    if (file.source) {
      const { title, firstPage } = file.source;
      if (typeof title !== "string" || typeof firstPage !== "string" || title.length > 400 || firstPage.length > 1000)
        throw invalid("本机题名校验信息无效，请重新预览。");
      sources.set(file.hash, { title, firstPage, requireTitle: firstPage.trim().length >= 80 && prompt.includes("论文原题：") });
    }
    // A pending reservation can become a success under the same receipt ID.
    // Only a settled, most recent failure is eligible for grouped retry.
    const running = active.has(path + file.hash) || leases.has(".dispatch-"+file.hash) || frozen.has(file.hash);
    const retryable = !running && !!last && ["review","failed"].includes(last.status)
      && latest.get(file.hash)?.id === last.id;
    const approved=last && file.repeat===last.id && file.repeatStatus===last.status &&
      (file.approval==="redo" ? last.status==="completed" : retryable);
    list.set(file.hash, {
      hash: file.hash, pages: file.pages, previous: last?.id, status: last?.status,
      ...(mode ? {inputHash:file.inputHash} : delivery(file,inputChoice)),
      running, retryable, blocked: running || Boolean(last && !approved),
    });
  }
  const ticket = randomUUID();
  const plan = {
    path, base, prompt, directions, aliasKeys, model, mode, inputChoice, version, limit, timeoutMinutes, profile, maxOutputTokens, stream,
    files: list, cache, sources, consecutiveIssues: 0, inFlight: 0, expires: Date.now() + ttl,
  };
  tickets.set(ticket, plan);
  return { ticket, mode, inputChoice, profile, maxOutputTokens, stream, endpoint: base + "/responses", model, version, prompt: initialPrompt, directions, limit, timeoutMinutes, files: [...list.values()] };
}

async function bytes(req) {
  if (req.headers["content-type"] !== "application/pdf") throw invalid("请提交 PDF 原文件。");
  const chunks = [];
  let count = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    count += chunk.length;
    if (count > 256 * 1024 * 1024) throw new ApiError(413, "单个 PDF 超过 256 MiB。");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function run(req, res, ticket, hash) {
  const plan = tickets.get(ticket);
  const file = plan?.files.get(hash);
  if (!file || file.blocked || !plan.limit)
    throw new ApiError(409, "请重新预览，并检查本次额度和重复提交记录。");
  if (plan.halted) throw new ApiError(409, "连续 3 篇解析异常，队列已暂停，未发送此篇。");
  const key = plan.path + hash;
  if (active.has(key)) throw new ApiError(409, "同一附件正在解析，请稍后查看记录。");
  active.add(key);
  let reserved = false, locked=false;
  try {
    const { base, model, version, path, mode } = plan;
    const content = [];
    if (mode) {
      if(req.method!=="POST") throw invalid("轻量分析只接收预览中的文字材料。");
      const payload=await readJson(req,512*1024,"单篇轻量分析材料过长。");
      if(typeof payload?.text!=="string" || !payload.text.trim() || hashOf(payload.text)!==file.inputHash)
        throw invalid("材料与预览不一致，请重新预览。");
      content.push({type:"input_text",text:payload.text});
    } else if (file.inputKind!=="pdf") {
      await appendMaterial(req,file,content);
    } else {
      if(req.method!=="PUT") throw invalid("全文精读须提交 PDF。");
      const pdf = await bytes(req);
      if (hashOf(pdf) !== hash || !pdf.subarray(0, 1024).includes("%PDF-"))
        throw invalid("附件内容与预览不符，请核对 PDF 版本。");
      content.push({type:"input_file",filename:"paper.pdf",file_data:"data:application/pdf;base64,"+pdf.toString("base64")});
    }
    try{await mkdir(lease(path,hash));locked=true;}
    catch(e){
      if(e.code==="EEXIST")throw new ApiError(409,"附件已占用，请核对正在处理或未结算的请求。");
      plan.halted=true;throw e;
    }
    const recent=await history(path,plan.cache,true);
    if(recent.some(r=>r.hash===hash && uncertain(r)))throw new ApiError(409,"发现待对账请求，已冻结发送。");
    const last = recent.find(r => r.hash === hash && r.model === model && r.mode === mode && r.version === version);
    if (plan.halted) throw new ApiError(409, "队列已暂停，未发送此篇。");
    if (last?.id !== file.previous || last?.status!==file.status ||
        (last && file.retryable && recent.find(r=>r.hash===hash&&r.mode===mode)?.id!==last.id) || !plan.limit || (!plan.inFlight && plan.expires < Date.now()))
      throw new ApiError(409, "额度或记录已更新，请重新预览。");
    const { directions } = plan;
    const prompt = requestPrompt(plan.prompt, directions);
    // Reserve this exact slot before the next await. Parallel clients cannot overspend.
    plan.files.delete(hash);
    plan.limit--;
    // A single request can outlast the ticket's 30-minute idle window.
    reserved = true;
    plan.inFlight++;
    const record = {
      id: randomUUID(), started: Date.now(), version, model, hash, pages: file.pages, timeoutMinutes: plan.timeoutMinutes,
      profile:plan.profile, maxOutputTokens:plan.maxOutputTokens, stream:plan.stream,
      ...(mode ? {mode,inputHash:file.inputHash} : {
        inputChoice:plan.inputChoice ?? "pdf", inputKind:file.inputKind, inputHash:file.inputHash,
        arxiv:file.arxiv, imagePages:file.imagePages,
      }),
      ...(directions && { directions, promptHash: hashOf(prompt) }),
      status: "review", error: "发送结果待核查，请先核对网关。", seconds: 0,
    };
    const body = JSON.stringify({
      model, store: false, max_output_tokens: plan.maxOutputTokens, ...(plan.stream && {stream:true}),
      input: [{ role: "user", content: [...content, { type: "input_text", text: prompt }] }],
    });
    // Never replay a reserved attempt on restart, even if no reply was persisted.
    try{await persist(path,{...record,pending:true});}
    catch{plan.halted=true;throw new ApiError(507,"未能记录请求占位，已停止领取，没有发送。");}
    const signal = AbortSignal.timeout(plan.timeoutMinutes * 60_000);
    // Keep the UI connection alive for slow PDFs. JSON permits leading whitespace.
    const keepAlive = setInterval(() => {
      if (res.destroyed || res.writableEnded) return;
      if (!res.headersSent) res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
      });
      res.write(" ");
    }, 30_000);
    try {
      const response = await fetch(base + "/responses", {
        method: "POST", body, headers: headers(base),
        redirect: "error", signal, dispatcher: pdfGateway,
      });
      record.headersSeconds=(Date.now()-record.started)/1000;
      if (!response.ok) {
        record.status = "failed";
        if ([408, 504, 524].includes(response.status)) record.issue = "timeout";
        record.error = "网关返回 HTTP " + response.status + "。请核对网关日志，未自动重试。";
        await response.body?.cancel();
      } else {
        const reply = await readAnalysisResponse(response,record);
        record.usage = {
          input_tokens: reply.usage?.input_tokens,
          output_tokens: reply.usage?.output_tokens,
          total_tokens: reply.usage?.total_tokens,
          reasoning_tokens: reply.usage?.output_tokens_details?.reasoning_tokens,
        };
        record.reportedModel = reply.model;
        record.responseStatus = reply.status;
        record.text = (reply.output || []).filter(o => o.type === "message")
          .flatMap(o => o.content ?? []).filter(c => c.type === "output_text")
          .map(c => c.text).join("") || reply.output_text || "";
        if (record.textSeconds>0 && record.text)
          record.charactersPerSecond=Math.round(Array.from(record.text).length/record.textSeconds);
        if (reply.status==="incomplete" && reply.incomplete_details?.reason==="max_output_tokens")
          record.error="达到输出上限，未保存为解析稿。请减少选项或选择更高层级。未自动重发。";
        else if (reply.status !== "completed" || reply.model !== model || !record.text.trim())
          record.error = "网关未确认完整响应、模型不符或正文为空。请核对调用记录。";
        else {
          record.status = "completed";
          record.error = "";
          assess(record, plan.sources.get(hash));
          if (!mode && !record.issue && directions) extendDirections(plan, record);
        }
      }
    } catch (error) {
      const timedOut = signal.aborted || error.name === "TimeoutError";
      record.issue = timedOut ? "timeout" : "network";
      record.error = (timedOut ? "单篇请求超时（" + plan.timeoutMinutes + " 分钟）。"
        : "连接中断或无法读取响应。") + "可能已计费，请先核查网关，未自动重发。";
    } finally {
      clearInterval(keepAlive);
    }
    // Count in completion order. In-flight requests may finish, but cannot reopen this ticket.
    plan.consecutiveIssues = record.status === "completed" ? 0 : plan.consecutiveIssues + 1;
    if (plan.consecutiveIssues >= 3) plan.halted = true;
    record.seconds = (Date.now() - record.started) / 1000;
    try{await persist(path, record);}
    catch{plan.halted=true;throw new ApiError(507,"回答未能落盘，可能已计费。已冻结此篇并暂停队列，请核对网关和磁盘。");}
    if(mode && record.status==="completed") {
      // Distinct files per receipt. A retry never replaces a prior assessment.
      const name=profiles[mode].label;
      await writeFile(join(path,record.id+".md"),"# "+name+" · 轻量分析（未读全文）\n\n附件 SHA-256 · "+hash+"\n\n"+record.text+"\n",{flag:"wx"});
    }
    return plan.halted ? { ...record, halted: true } : record;
  } finally {
    if (reserved) {
      plan.inFlight--;
      plan.expires = Date.now() + ttl;
    }
    if(locked)await rmdir(lease(plan.path,hash)).catch(()=>{plan.halted=true;});
    active.delete(key);
  }
}

export async function handleAnalysis(req, res, next) {
  if (!req.url?.startsWith(route)) return next();
  if (!isWorkspaceRequest(req, "analysis")) return send(res, 403, { error: "请在研读台内操作。" });
  for (const [key, plan] of tickets) if (!plan.inFlight && plan.expires < Date.now()) tickets.delete(key);
  const [action, id, hash] = req.url.slice(route.length).split("/");
  try {
    if (req.method === "GET" && action === "prompt")
      return send(res, 200, { prompt: await readFile(template, "utf8"), dynamicDirections: true });
    if (req.method === "GET" && action === "history") {
      const path = await ledger(id);
      return send(res, 200, hash ? await receipt(path, hash) : await history(path));
    }
    if (req.method === "POST" && action === "models") {
      const input = await readJson(req, 4096, "地址过长。");
      const base = gateway(input?.baseUrl);
      const response = await fetch(base + "/models", {
        headers: headers(base), redirect: "error", signal: AbortSignal.timeout(10000),
      }).catch(() => { throw new ApiError(503, "本机网关未连接，请检查地址和服务状态。"); });
      if (!response.ok) throw new ApiError(502, "读取模型列表失败，请核对本机网关配置。");
      return send(res, 200, { models: (await response.json()).data.map(o => o.id) });
    }
    if (req.method === "POST" && action === "preview")
      return send(res, 200, await preview(await readJson(req, 4 * 1024 * 1024, "任务或模板过长。") ?? {}));
    if (["PUT","POST"].includes(req.method) && action === "run") {
      const result = await run(req, res, id, hash);
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) return res.end(JSON.stringify(result));
      return send(res, 200, result);
    }
    return send(res, 404, { error: "未找到精读操作。" });
  } catch (e) {
    if (res.headersSent) return res.destroy();
    return send(res, e.status || 500, { error: e instanceof ApiError ? e.message : "无法访问本机解析记录或网关返回内容。请检查磁盘与服务日志。" });
  }
}
