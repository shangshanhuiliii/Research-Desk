import { ApiError, isWorkspaceRequest, localEntry, ollamaJson, readJson, send } from "./local-ai.mjs";

// Browser code cannot override the gateway, method, credentials or payload schema.
const base = "http://127.0.0.1:3425/v1";
const prefix = "ollama:";
const validName = value => typeof value === "string" && !!value.trim() && value.length <= 400 && !/[\x00-\x1f\x7f]/.test(value);

async function gateway(signal, payload) {
  const key = process.env.YDT_GATEWAY_KEY || process.env.ATLAS_GATEWAY_KEY || "local";
  const result = await fetch(base + (payload ? "/responses" : "/models"), {
    headers: { Authorization: "Bearer " + key, "Content-Type":"application/json" },
    method: payload ? "POST" : "GET", redirect: "error", signal,
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (!result.ok) {
    await result.body?.cancel();
    throw new ApiError(502, "本机网关返回 HTTP " + result.status + "。请检查模型权限和额度，未自动重试。");
  }
  return result.json();
}

async function localModels(signal, requested) {
  const data = await ollamaJson("/api/tags", signal);
  const names = [];
  for (const entry of (data.models || []).filter(localEntry)) {
    if (requested && requested !== entry.name) continue;
    const info = await ollamaJson("/api/show", signal, { model: entry.name });
    if (!info.remote_host && !info.remote_model && info.capabilities?.includes("completion"))
      names.push(prefix + entry.name);
  }
  return names;
}

async function list(signal) {
  const results = await Promise.allSettled([
    gateway(signal).then(data => data.data.map(m => m?.id).filter(m => validName(m) && !m.startsWith(prefix))),
    localModels(signal),
  ]);
  const names = results.flatMap(r => r.status === "fulfilled" ? r.value : []);
  if (!names.length) throw new ApiError(503, "未发现可用模型。请检查本机网关或 Ollama，仍可离线检索。");
  return { models: [...new Set(names)] };
}

function answer(text, input, output) {
  if (typeof text !== "string" || !text.trim() || text.length > 200000)
    throw new ApiError(502, "未获取可用回答，请核对本次调用，未自动重试。");
  const usage = [input, output].every(n=>Number.isSafeInteger(n) && n >= 0)
    ? "输入 " + input + " · 输出 " + output + " Token" : undefined;
  return { text:text.trim(), usage };
}

async function ask(input, signal) {
  const { model, prompt } = input ?? {};
  if (!validName(model) || typeof prompt !== "string" || !prompt.trim() || prompt.length > 120000)
    throw new ApiError(400, "请检查模型名及问题，预览总长度不得超过 120,000 字符。");
  if (model.startsWith(prefix)) {
    const name = model.slice(prefix.length);
    // Recheck a possibly retagged local model before giving it any text.
    if (!validName(name) || !(await localModels(signal, name)).includes(model))
      throw new ApiError(400, "所选 Ollama 模型不是可用的本机文本模型。");
    const result = await ollamaJson("/api/chat", signal, {
      model: name, stream: false, messages: [{ role: "user", content: prompt }],
    });
    if (result.done === false || result.done_reason === "length")
      throw new ApiError(502, "本机模型未完整回答，请缩小范围，未自动重试。");
    return answer(result.message?.content, result.prompt_eval_count, result.eval_count);
  }
  const result = await gateway(signal, {
    model, store: false, stream: false,
    input: [{ role: "user", content: [{type:"input_text", text: prompt}] }],
  });
  if (result.status !== "completed" || result.error || (result.model && result.model !== model))
    throw new ApiError(502, "网关未确认完整回答或模型与预览不符，请核对调用记录，未自动重试。");
  const text = (result.output || []).filter(item => item.type === "message" && item.role !== "user")
    .flatMap(item => item.content || []).filter(c => c.type === "output_text").map(c => c.text).join("\n");
  return answer(text || result.output_text, result.usage?.input_tokens, result.usage?.output_tokens);
}

export async function handleAssistant(req,res,next) {
  if (!req.url?.startsWith("/api/assistant/")) return next();
  if (!isWorkspaceRequest(req,"assistant")) return send(res,403,{error:"请在本机研读台内使用助手。"});
  const listing = req.url === "/api/assistant/models";
  if (!listing && req.url !== "/api/assistant/ask") return send(res,404,{error:"助手接口不存在。"});
  if (req.method !== (listing ? "GET" : "POST")) return send(res,405,{error:"请求方法有误。"});
  const stop = new AbortController();
  const cancel = () => stop.abort();
  res.once("close", cancel);
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(listing ? 15000 : 300000)]);
  try {
    const reply = listing ? await list(signal)
      : await ask(await readJson(req, 512000, "问题和材料超长，请缩小范围。"), signal);
    send(res, 200, reply);
  } catch (error) {
    if (stop.signal.aborted) return;
    if (signal.aborted) return send(res,504,{error: "响应超时，请先核对本机调用记录，未自动重试。"});
    if (error instanceof ApiError) return send(res,error.status,{error:error.message});
    send(res,502,{error:"无法获取模型回答，请核对网关或本机模型状态，未自动重试。"});
  } finally {
    res.off("close", cancel);
  }
}
