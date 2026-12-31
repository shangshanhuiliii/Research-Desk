// Synthetic index. Two actual stdio clients share one library, without a model or network.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readMcpAudit, verifiedSince } from "./mcp-audit.mjs";

const root=await mkdtemp(join(tmpdir(),"mcp-audit-"));
process.env.YDT_PDF_ROOT=root;
const library=randomUUID(),other=randomUUID(),version=randomUUID();
const entry=fileURLToPath(new URL("./research-mcp.mjs",import.meta.url));
const hash="a".repeat(64),id="rd-"+hash,secret="NeverLogThisText";
const base=join(root,".knowledge","index");
const clients=[];
const env=route=>({YDT_PDF_ROOT:root,YDT_PUBLICATION_NETWORK:"off",RESEARCH_DESK_MCP_CONNECTION:route});
async function open(route,lib=library) {
  const client=new Client({name:"offline-check",version:"1.0.0"});
  clients.push(client);
  await client.connect(new StdioClientTransport({
    command:process.execPath,args:[entry,"--library",lib],env:env(route),cwd:root,
  }));
  return (name,args={})=>client.callTool({name:"desk_"+name,arguments:args});
}
try {
  await mkdir(join(root,library));
  await mkdir(join(root,other));
  await mkdir(join(base,version),{recursive:true});
  await writeFile(join(base,"current.json"),JSON.stringify({current:version}));
  const db=new DatabaseSync(join(base,version,"knowledge.sqlite"));
  try {
    db.exec(`
      CREATE TABLE meta(key TEXT,value TEXT);
      INSERT INTO meta VALUES('stats','{"generatedAt":1234,"mirrors":[]}');
      CREATE TABLE copies(id TEXT,libraryId TEXT,paperId TEXT,hash TEXT,title TEXT);
      CREATE TABLE documents(id TEXT,libraryId TEXT,paperId TEXT,hash TEXT,source TEXT,locator TEXT,text TEXT);
      CREATE TABLE issues(json TEXT);
      CREATE TABLE duplicates(json TEXT);
    `);
    for (const lib of [library,other]) {
      const paper=randomUUID();
      db.prepare("INSERT INTO copies VALUES(?,?,?,?,?)").run(id,lib,paper,hash,lib===library?"FirstTitle":"OtherTitle");
      db.prepare("INSERT INTO documents VALUES(?,?,?,?,?,?,?)").run(id,lib,paper,hash,"pdf","1",secret);
    }
  } finally { db.close(); }
  assert.deepEqual((await readMcpAudit(library)).items,[]);
  await assert.rejects(readMcpAudit("../"),{status:400});
  const check=await open("selftest");
  assert.ok(!(await check("stats")).isError);
  assert.deepEqual((await readMcpAudit(library)).items,[]);
  const local=await open("local"),tunnel=await open("tunnel"),start=Date.now();
  assert.ok(!(await local("stats")).isError);
  assert.equal(await verifiedSince(library,start),false);
  assert.ok(!(await tunnel("stats")).isError);
  assert.equal(await verifiedSince(library,start),true);
  assert.equal(await verifiedSince(other,start),false);
  assert.equal(await verifiedSince(library,Date.now()+1000),false);
  const answer=await tunnel("search",{source:"pdf",q:secret});
  assert.ok(answer.content[0].text.includes(secret));
  const foreign="b".repeat(64);
  assert.equal((await local("paper",{id:foreign})).isError,true);
  const {items}=await readMcpAudit(library);
  assert.deepEqual(items.map(row=>[row.connection,row.tool,row.ok]),[
    ["local","desk_paper",false],["tunnel","desk_search",true],
    ["tunnel","desk_stats",true],["local","desk_stats",true],
  ]);
  assert.deepEqual(items[0].papers,[]);
  assert.deepEqual(items[1].papers,[{hash,title:"FirstTitle"}]);
  assert.ok(items.every(r=>r.durationMs>=0 && r.at>=start));
  assert.deepEqual((await readMcpAudit(other)).items,[]);
  const bytes=await readFile(join(root,library,".knowledge","mcp-audit.sqlite"));
  for (const word of [secret,foreign,"FirstTitle","OtherTitle",root]) assert.ok(!bytes.includes(word));
  for (let n=0;n<50;n++) await Promise.all([local("stats"),tunnel("stats")]);
  const retained=(await readMcpAudit(library)).items;
  assert.equal(retained.length,100);
  assert.ok(retained.every(item=>item.tool==="desk_stats"));
  assert.equal(retained.filter(item=>item.connection==="tunnel").length,50);
  const blocked=spawnSync(process.execPath,[entry,"--library",library,"--task",randomUUID()],
    {cwd:root,env:env("tunnel"),encoding:"utf8",windowsHide:true,timeout:10000});
  assert.match(blocked.stderr,/隧道仅允许单库只读/);
  await mkdir(join(root,other,".knowledge","mcp-audit.sqlite"),{recursive:true});
  const noLog=await open("local",other);
  assert.ok(!(await noLog("stats")).isError);
  console.log("MCP audit OK: scoped titles, minimal storage, local and tunnel isolation, cap, read-only tunnel, unavailable log.");
} finally {
  await Promise.all(clients.map(c=>c.close()));
  await rm(root,{recursive:true,force:true,maxRetries:3});
}
