import { execFile } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ApiError, isWorkspaceRequest, readJson, send } from "./local-ai.mjs";
import { info, jsonFile, knowledgeRoot } from "./knowledge-catalog.mjs";
import { currentIndex } from "./knowledge-index.mjs";
import { queryIndex } from "./knowledge-query.mjs";

const base = "/api/knowledge/query/";
const maintenance = "/api/knowledge/maintenance";
let job, lastError;
async function status() {
  const root = knowledgeRoot();
  const index = await currentIndex(root);
  const stats = index ? await jsonFile(join(index.dir,"stats.json")) : null;
  return {running:!!job, error:lastError, stats};
}

// The browser starts maintenance explicitly. It cannot choose a program, data root or arguments.
async function manage(req,res) {
  if (!isWorkspaceRequest(req,"knowledge-maintenance")) return send(res,403,{error:"请使用本机设置中的更新入口。"});
  if (req.method === "GET") return send(res,200,await status());
  if (req.method !== "POST") return send(res,405,{error:"请求方式错误。"});
  const body = await readJson(req,256,"无需发送论文。");
  if (JSON.stringify(body) !== "{}") throw new ApiError(400,"无需发送论文。");
  const lock = join(knowledgeRoot(),".knowledge","build.lock");
  const busy = await info(lock);
  if (busy || job) throw new ApiError(409,"有建库任务或遗留的 build.lock，请先核对任务状态。");
  lastError = undefined;
  job = execFile(process.execPath,[fileURLToPath(new URL("./knowledge-build.mjs",import.meta.url))],
    {windowsHide:true,maxBuffer:4*1024*1024},error => {
      if (error) lastError = "索引更新失败，原索引已保留。请在项目目录运行 npm run research -- rebuild 查看原因。";
      job = undefined;
    });
  return send(res,202,await status());
}

export async function handleKnowledge(req,res,next) {
  const research = /^\/api\/knowledge\/(coverage|ideas|agent)\/([a-z]+)$/.exec(req.url);
  if (!research && req.url !== maintenance && !req.url?.startsWith(base)) return next();
  try {
    if (research) {
      const [,scope,action] = research;
      if (!isWorkspaceRequest(req,"knowledge-"+scope)) return send(res,403,{error:"请使用本机研究入口。"});
      if (req.method !== "POST") return send(res,405,{error:"请通过本机操作面板发起请求。"});
      const body = await readJson(req,scope==="agent" ? 8192 : 1024*1024,"请提供有效的研究参数。");
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400,"研究参数格式错误。");
      if (scope==="agent") {
        const { agentConnection } = await import("./agent-connection.mjs");
        return send(res,200,await agentConnection(action,body));
      }
      if (scope==="ideas") {
        const { ideaResearch } = await import("./knowledge-ideas.mjs");
        return send(res,200,await ideaResearch(action,body));
      }
      const { coverage } = await import("./coverage.mjs");
      return send(res,200,await coverage(action,body));
    }
    if (req.url === maintenance) return await manage(req,res);
    if (!isWorkspaceRequest(req,"knowledge")) return send(res,403,{error:"只允许本机知识库查询。"});
    if (req.method !== "GET") return send(res,405,{error:"Agent 查询接口只读。"});
    const url = new URL(req.url,"http://127.0.0.1");
    const params = Object.create(null);
    for (const [key,value] of url.searchParams) {
      if (key in params) throw new ApiError(400,"请勿重复传入参数。");
      params[key] = value;
    }
    const result = await queryIndex(url.pathname.slice(base.length),params);
    send(res,200,result);
  } catch (e) {
    send(res,e.status || 500,{error:e.status ? e.message : "知识索引读取失败，请检查索引或重新建库。"});
  }
}
