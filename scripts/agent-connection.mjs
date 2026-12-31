import { fileURLToPath } from "node:url";
import { coverage } from "./coverage.mjs";
import { journal } from "./agent-journal.mjs";
import { knowledgeRoot, uuid } from "./knowledge-catalog.mjs";
import { queryIndex } from "./knowledge-query.mjs";
import { researchPrompts } from "./research-prompts.mjs";

const entry=fileURLToPath(new URL("./research-mcp.mjs",import.meta.url));
function fail(message,status=400) { throw Object.assign(Error(message),{status}); }

// The browser selects only an existing library/task. Executable, file, environment
// and allowed method set never come from a request or an imported document.
function launch({library,task}) {
  return {
    command:process.execPath,
    args:[entry,"--library",library,...(task ? ["--task",task] : [])],
    env:{YDT_PDF_ROOT:knowledgeRoot()},
  };
}

function configuration(scope,tasks) {
  const spec=launch(scope);
  const toml=["[mcp_servers.research_desk]",
    "command = "+JSON.stringify(spec.command),
    "args = "+JSON.stringify(spec.args),
    "env = { YDT_PDF_ROOT = "+JSON.stringify(spec.env.YDT_PDF_ROOT)+" }",
  ].join("\n");
  const json=JSON.stringify({mcpServers:{research_desk:spec}},null,2);
  const prompts=researchPrompts(!!scope.task).map(({title,text})=>({title,text}));
  return {...scope,toml,json,prompts,tasks};
}

async function probe(scope) {
  const {Client}=await import("@modelcontextprotocol/sdk/client/index.js");
  const {StdioClientTransport}=await import("@modelcontextprotocol/sdk/client/stdio.js");
  const client=new Client({name:"research-desk-check",version:"1.0.0"});
  const spec=launch(scope);
  spec.env.RESEARCH_DESK_MCP_CONNECTION="selftest";
  const transport=new StdioClientTransport({...spec,stderr:"ignore"});
  const options={signal:AbortSignal.timeout(15000)};
  try {
    await client.connect(transport,options);
    const tools=(await client.listTools({},options)).tools;
    const prompts=(await client.listPrompts({},options)).prompts;
    const read=async name=>{
      const answer=await client.callTool({name,arguments:{}},undefined,options);
      if (answer.isError) throw Error("Tool unavailable");
      return JSON.parse(answer.content[0].text);
    };
    const stats=await read("desk_stats");
    const writes=tools.filter(t=>!t.annotations?.readOnlyHint).map(t=>t.name).sort();
    const expected=scope.task ? ["desk_task_finding","desk_task_review","desk_task_step"] : [];
    if (stats.library!==scope.library || writes.join()!==expected.join() ||
        !researchPrompts().every(p=>prompts.some(item=>item.name===p.name))) throw Error("Scope mismatch");
    if (scope.task) {
      const status=await read("desk_task_status");
      if (status.task!==scope.task || status.library!==scope.library) throw Error("Task mismatch");
    }
    return {...scope,version:client.getServerVersion().version,tools:tools.length,prompts:prompts.length,
      papers:stats.papers,generatedAt:stats.generatedAt};
  } catch {
    fail("本机 MCP 自检失败，请检查 Node.js、项目依赖和当前库的索引。",503);
  } finally { await client.close(); }
}

export async function agentConnection(action,body) {
  const {library,task}=body;
  if (["tunnel","doctor","start","stop"].includes(action)) {
    const { tunnelAction }=await import("./agent-tunnel.mjs");
    return tunnelAction(action,body);
  }
  if (action==="audit" && Object.keys(body).length===1) {
    const { readMcpAudit }=await import("./mcp-audit.mjs");
    return {library,...await readMcpAudit(library)};
  }
  if (Object.keys(body).some(k=>!["library","task"].includes(k)) || typeof library!=="string" || !uuid.test(library)
      || (task!==undefined && (typeof task!=="string" || !uuid.test(task)))) fail("请指定有效的库和任务。");
  const scope={library,task};
  if (action==="report") {
    if (!task) fail("请先选择一个研究任务。");
    return journal("report",scope);
  }
  if (action==="config") {
    const {items}=await coverage("list",{library});
    if (task && !items.some(t=>t.task===task)) fail("该任务不属于当前文献库。",404);
    return configuration(scope,items.map(({task,topic,total,processed,completed})=>({task,topic,total,processed,completed})));
  }
  if (action==="check") {
    await queryIndex("stats",{library});
    if (task) await coverage("status",scope);
    return probe(scope);
  }
  fail("不支持的连接操作。",404);
}
