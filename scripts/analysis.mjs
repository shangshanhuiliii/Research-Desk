import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, lstat, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ApiError, isWorkspaceRequest, readJson, send } from "./local-ai.mjs";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const root = fileURLToPath(new URL("../文献库/", import.meta.url));
const template = new URL("../prompts/论文精读.md", import.meta.url);
const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex");
const tickets = new Map(), active = new Set();
const ttl = 30 * 60 * 1000;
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
  return JSON.parse(await readFile(name, "utf8"));
}

async function history(path) {
  const records = [];
  for (const item of await readdir(path)) {
    if (!item.endsWith(".json") || !uuid.test(item.slice(0, -5))) continue;
    const { text, ...summary } = await receipt(path, item.slice(0, -5));
    records.push({ ...summary, hasText: Boolean(text) });
  }
  return records.sort((a, b) => b.started - a.started);
}

async function persist(path, record) {
  const name = join(path, record.id + ".json");
  const temp = join(path, randomUUID() + ".tmp");
  await writeFile(temp, JSON.stringify(record), { flag: "wx" });
  await rename(temp, name);
}

async function preview(input) {
  const { files, libraryId, prompt, model, limit } = input;
  const base = gateway(input.baseUrl);
  if (!Array.isArray(files) || !files.length || !Number.isSafeInteger(limit) ||
      limit < 1 || limit > files.length ||
      typeof prompt !== "string" || !prompt.trim() || prompt.length > 50000 ||
      typeof model !== "string" || !model.trim() || model.length > 400)
    throw invalid("请核对模型、提示词、附件和请求上限。");
  const path = await ledger(libraryId);
  const version = hashOf(prompt);
  const list = new Map();
  const past = await history(path);
  for (const file of files) {
    if (!sha.test(file?.hash) || !Number.isInteger(file.pages) || file.pages < 1 ||
        list.has(file.hash)) throw invalid("PDF 指纹、页数无效或同一列表中有重复附件。");
    const last = past.find(r => r.hash === file.hash && r.version === version && r.model === model);
    list.set(file.hash, {
      hash: file.hash, pages: file.pages, previous: last?.id, status: last?.status,
      blocked: Boolean(last && file.repeat !== last.id),
    });
  }
  const ticket = randomUUID();
  const plan = { path, base, prompt, model, version, limit, files: list, expires: Date.now() + ttl };
  tickets.set(ticket, plan);
  return { ticket, endpoint: base + "/responses", model, version, prompt, limit, files: [...list.values()] };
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

async function run(req, ticket, hash) {
  const plan = tickets.get(ticket);
  const file = plan?.files.get(hash);
  if (!file || file.blocked || !plan.limit)
    throw new ApiError(409, "请重新预览，并检查本次额度和重复提交记录。");
  const key = plan.path + hash;
  if (active.has(key)) throw new ApiError(409, "同一附件正在解析，请稍后查看记录。");
  active.add(key);
  try {
    const pdf = await bytes(req);
    if (hashOf(pdf) !== hash || !pdf.subarray(0, 1024).includes("%PDF-"))
      throw invalid("附件内容与预览不符，请核对 PDF 版本。");
    const { base, model, version, path, prompt } = plan;
    const last = (await history(path)).find(r => r.hash === hash && r.model === model && r.version === version);
    if (last?.id !== file.previous || !plan.limit || plan.expires < Date.now())
      throw new ApiError(409, "额度或记录已更新，请重新预览。");
    // Reserve this exact slot before the first await. Parallel clients cannot overspend.
    plan.files.delete(hash);
    plan.limit--;
    plan.expires = Date.now() + ttl;
    const record = {
      id: randomUUID(), started: Date.now(), version, model, hash, pages: file.pages,
      status: "review", error: "发送结果待核查，请先核对网关。", seconds: 0,
    };
    const body = JSON.stringify({
      model, store: false, max_output_tokens: 24000,
      input: [{ role: "user", content: [
        { type: "input_file", filename: "paper.pdf",
          file_data: "data:application/pdf;base64," + pdf.toString("base64") },
        { type: "input_text", text: prompt },
      ] }],
    });
    // Never replay a reserved attempt on restart, even if no reply was persisted.
    await persist(path, record);
    try {
      const response = await fetch(base + "/responses", {
        method: "POST", body, headers: headers(base),
        redirect: "error", signal: AbortSignal.timeout(300000),
      });
      if (!response.ok) {
        record.status = "failed";
        record.error = "网关返回 HTTP " + response.status + "。请核对网关日志，未自动重试。";
        await response.body?.cancel();
      } else {
        const reply = await response.json();
        record.usage = {
          input_tokens: reply.usage?.input_tokens,
          output_tokens: reply.usage?.output_tokens,
          total_tokens: reply.usage?.total_tokens,
        };
        record.reportedModel = reply.model;
        record.responseStatus = reply.status;
        record.text = (reply.output || []).filter(o => o.type === "message")
          .flatMap(o => o.content ?? []).filter(c => c.type === "output_text")
          .map(c => c.text).join("") || reply.output_text || "";
        if (reply.status !== "completed" || reply.model !== model || !record.text.trim())
          record.error = "网关未确认完整响应、模型不符或正文为空。请核对调用记录。";
        else {
          record.status = "completed";
          record.error = "";
        }
      }
    } catch {
      record.error = "连接中断、超时或无法读取响应。可能已计费，未自动重发。";
    }
    record.seconds = (Date.now() - record.started) / 1000;
    await persist(path, record);
    return record;
  } finally {
    active.delete(key);
  }
}

export async function handleAnalysis(req, res, next) {
  if (!req.url?.startsWith(route)) return next();
  if (!isWorkspaceRequest(req, "analysis")) return send(res, 403, { error: "请在研读台内操作。" });
  for (const [key, plan] of tickets) if (plan.expires < Date.now()) tickets.delete(key);
  const [action, id, hash] = req.url.slice(route.length).split("/");
  try {
    if (req.method === "GET" && action === "prompt")
      return send(res, 200, { prompt: await readFile(template, "utf8") });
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
      return send(res, 200, await preview(await readJson(req, 512000, "任务或模板过长。") ?? {}));
    if (req.method === "PUT" && action === "run") return send(res, 200, await run(req, id, hash));
    return send(res, 404, { error: "未找到精读操作。" });
  } catch (e) {
    return send(res, e.status || 500, { error: e instanceof ApiError ? e.message : "无法访问本机解析记录或网关返回内容。请检查磁盘与服务日志。" });
  }
}
