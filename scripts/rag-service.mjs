import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ApiError, isWorkspaceRequest, localEntry, ollamaJson, readJson, send } from "./local-ai.mjs";
import { buildCloudPayload } from "../src/ragPayload.mjs";

const offline = "未连接本机 Ollama。请启动本机模型服务后重试。";
const local = (path, signal, body) => ollamaJson(path, signal, body, offline);
let cloud;
function publicConfig() {
  if (!cloud) return { configured: false, baseUrl: "", model: "", revision: "" };
  const { baseUrl, model, revision } = cloud;
  return { configured: true, baseUrl, model, revision };
}
function stringValue(value, max) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}
function configure(input) {
  if (input?.clear === true) {
    cloud = undefined;
    return publicConfig();
  }
  if (!stringValue(input?.baseUrl, 2048) || !stringValue(input?.model, 400) ||
      !stringValue(input?.apiKey, 4096) || /[\x00-\x1f\x7f]/.test(input.apiKey))
    throw new ApiError(400, "请填写有效的服务地址、模型名和 API 密钥。");
  let url;
  try { url = new URL(input.baseUrl.trim()); }
  catch { throw new ApiError(400, "云端服务地址无效。"); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search)
    throw new ApiError(400, "请使用 HTTPS 服务地址，密钥填写在独立的密码框中。");
  const baseUrl = url.href.replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  cloud = { baseUrl, model: input.model.trim(), apiKey: input.apiKey.trim(), revision: randomUUID() };
  return publicConfig();
}

async function installed(signal) {
  const tags = await local("/api/tags", signal);
  return (tags.models || []).filter(localEntry);
}
async function supports(name, capability, signal) {
  const info = await local("/api/show", signal, { model: name });
  return !info.remote_host && !info.remote_model && info.capabilities?.includes(capability);
}
async function models(signal) {
  const result = [];
  for (const entry of await installed(signal)) {
    if (stringValue(entry.digest, 200) && await supports(entry.name, "embedding", signal))
      result.push({ name: entry.name, digest: entry.digest });
  }
  return { models: result };
}

async function embed(input, signal) {
  if (!input?.model || !Array.isArray(input.texts) || !input.texts.length || input.texts.length > 32 ||
      !input.texts.every(t => stringValue(t, 8000)) ||
      input.texts.reduce((n,t) => n + t.length, 0) > 100000)
    throw new ApiError(400, "分段材料格式或长度有误。");
  const { name, digest } = input.model;
  if (!stringValue(name, 400) || !stringValue(digest, 200) ||
      !(await installed(signal)).some(e => e.name === name && e.digest === digest) ||
      !(await supports(name, "embedding", signal)))
    throw new ApiError(409, "本机向量模型已变更，请刷新模型列表并重建索引。");

  const result = await local("/api/embed", signal, { model: name, input: input.texts, truncate: false });
  const vectors = result.embeddings;
  const width = vectors?.[0]?.length;
  if (!Array.isArray(vectors) || vectors.length !== input.texts.length || !width ||
      !vectors.every(v => Array.isArray(v) && v.length === width && v.every(Number.isFinite)))
    throw new ApiError(502, "本机模型返回的向量无效，本批次尚未建立索引。");
  return { vectors };
}

function validateMaterial(value) {
  if (!stringValue(value, 32000)) throw new ApiError(400, "请缩短问题或减少勾选的论文后重试。");
}
function answerFrom(content) {
  if (!stringValue(content, 200000)) throw new ApiError(502, "模型没有返回可用回答。");
  return { answer: content.trim() };
}
async function localAnswer(input, signal) {
  validateMaterial(input?.material);
  if (!stringValue(input.model, 400) || !(await installed(signal)).some(m => m.name === input.model) ||
      !(await supports(input.model, "completion", signal)))
    throw new ApiError(400, "请选择已安装的本机问答模型。");
  const result = await local("/api/chat", signal, buildCloudPayload(input.model, input.material));
  return answerFrom(result.message?.content);
}
async function cloudAnswer(input, signal) {
  const config = cloud;
  if (!config || input?.revision !== config.revision)
    throw new ApiError(409, "云端配置已变更，请重新预览后再发送。");
  const payload = input.payload;
  const material = payload?.messages?.[1]?.content;
  validateMaterial(material);
  if (!isDeepStrictEqual(buildCloudPayload(config.model, material), payload))
    throw new ApiError(400, "云端请求格式有误，请重新预览材料。");
  let response;
  try {
    response = await fetch(config.baseUrl + "/chat/completions", {
      method: "POST", redirect: "error", signal,
      headers: { Authorization: "Bearer " + config.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new ApiError(502, "未能连接已配置的云端服务，请核对地址和网络。");
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new ApiError(502, "云端服务返回 HTTP " + response.status + "，请检查模型、密钥或额度。");
  }
  const result = await response.json();
  return answerFrom(result.choices?.[0]?.message?.content);
}

export async function handleRag(req, res, next) {
  if (!req.url?.startsWith("/api/rag/")) return next();
  if (!isWorkspaceRequest(req, "rag")) return send(res, 403, {error:"请在本机研读台内使用文献检索服务。"});
  const route = req.url.slice("/api/rag/".length);
  const listing = route === "embedding-models" || (route === "cloud-config" && req.method === "GET");
  if (!["embedding-models", "embed", "cloud-config", "local-answer", "cloud-answer"].includes(route))
    return send(res, 404, {error:"接口不存在。"});
  if (req.method !== (listing ? "GET" : "POST")) return send(res, 405, {error:"请求方式有误。"});
  const controller = new AbortController();
  const stop = () => controller.abort();
  res.once("close", stop);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(listing ? 30000 : 180000)]);
  try {
    const input = listing ? null : await readJson(req, 512000, "材料超出单次请求长度。");
    let result;
    switch (route) {
      case "cloud-config": result = listing ? publicConfig() : configure(input); break;
      case "embedding-models": result = await models(signal); break;
      case "embed": result = await embed(input, signal); break;
      case "local-answer": result = await localAnswer(input, signal); break;
      case "cloud-answer": result = await cloudAnswer(input, signal); break;
    }
    send(res, 200, result);
  } catch (error) {
    if (controller.signal.aborted) return;
    if (signal.aborted) return send(res, 504, {error:"模型响应超时，请重试。"});
    send(res, error instanceof ApiError ? error.status : 502, {
      error: error instanceof ApiError ? error.message : "模型服务响应异常，请稍后重试。",
    });
  } finally {
    res.off("close", stop);
  }
}
