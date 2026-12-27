import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, readFile, link, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { coverage } from "./coverage.mjs";
import { journal } from "./agent-journal.mjs";

const root=await mkdtemp(join(tmpdir(),"desk-journal-"));
const library=randomUUID(), other=randomUUID(), version=randomUUID();
const base=join(root,".knowledge","index"), dbPath=join(base,version,"knowledge.sqlite");
const quote="Repeated phrase from the test.";
const valid="The underlying feedback is useful.";
try {
  await mkdir(join(root,library));
  await mkdir(join(root,other));
  await mkdir(join(base,version),{recursive:true});
  await writeFile(join(base,"current.json"),JSON.stringify({current:version}));
  const db=new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE meta(key TEXT,value TEXT);
      INSERT INTO meta VALUES('stats','{"generatedAt":1234}');
      CREATE TABLE copies(id TEXT,libraryId TEXT,paperId TEXT,hash TEXT,title TEXT,year TEXT,category TEXT,primaryVersion INTEGER);
      CREATE TABLE cards(id TEXT,libraryId TEXT,paperId TEXT,hash TEXT,json TEXT);
      CREATE TABLE evidence(id TEXT,libraryId TEXT,paperId TEXT,hash TEXT,json TEXT);
      CREATE TABLE pdf_pages(hash TEXT, locator TEXT, text TEXT);
    `);
    for (const n of [1,2,3]) {
      const hash=String(n).repeat(64);
      db.prepare("INSERT INTO copies VALUES(?,?,?,?,?,?,?,?)")
        .run("rd-"+hash,n===3?other:library,randomUUID(),hash,"Paper "+n,2026,"Sample",1);
      db.prepare("INSERT INTO pdf_pages VALUES(?,?,?)").run(hash,"1",quote+" "+quote+" "+valid);
    }
  } finally { db.close(); }

  const {task}=await coverage("create",{library,topic:"Paper"},root);
  const call=(action,args={})=>journal(action,{library,task,...args},root);
  const dir=join(root,library,".knowledge","tasks",task);
  const initial=await call("status");
  assert.equal(initial.total,2);
  assert.equal(initial.revision,0);
  assert.equal((await call("queue")).total,0);
  await assert.rejects(call("status",{library:other}),{status:404});
  await assert.rejects(call("status",{task:"../"}),{status:400});
  await coverage("step",{library,task,batch:1},root);
  const {items:[first]}=await call("queue");
  const note={n:first.n,hash:first.hash,revision:0,relevance:"high",summary:"Example *note*"};
  const second={...note,n:2,hash:"2".repeat(64),relevance:"indirect"};
  await assert.rejects(call("review",second),{status:409});
  await assert.rejects(call("review",{...note,hash:"3".repeat(64)}));
  await assert.rejects(call("review",{...note,page:1}),{status:400});
  await assert.rejects(call("review",{...note,page:1,quote}),{status:400});
  await assert.rejects(call("review",{...note,page:9,quote:valid}),{status:400});

  const verified=await call("review",{...note,page:1,quote:valid,method:"baseline",limitations:"Scope"});
  assert.equal(verified.verified,1);
  assert.equal(verified.high,1);
  assert.equal((await call("queue",{filter:"verified"})).items[0].method,"baseline");
  assert.equal((await call("queue")).total,0);
  await assert.rejects(call("review",note),{status:409});

  await coverage("step",{library,task,batch:1},root);
  const secondScreen=await call("status");
  assert.equal(secondScreen.revision,verified.revision);
  assert.notEqual(secondScreen.snapshot,verified.snapshot);
  assert.equal((await call("report",{snapshot:verified.snapshot})).processed,1);
  assert.equal((await call("report",{snapshot:secondScreen.snapshot})).processed,2);
  assert.equal((await call("queue",{snapshot:secondScreen.snapshot})).pending,1);
  await assert.rejects(call("queue",{offset:1}),{status:409});
  const report=await readFile(join(dir,"report.md"),"utf8");
  const finding={revision:1,kind:"conflict",text:"different conditions",papers:[1,2]};
  await assert.rejects(call("finding",finding),{status:400});
  const attempts=await Promise.allSettled([1,2].map(()=>call("review",{...second,revision:1})));
  assert.equal(attempts.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(attempts.find(r=>r.status==="rejected").reason.status,409);
  const both=await call("queue",{filter:"reviewed",limit:1});
  assert.equal(both.next,1);
  assert.equal(both.total,2);
  await assert.rejects(call("finding",{...finding,revision:2,papers:[1]}),{status:400});
  await assert.rejects(call("finding",{...finding,revision:2,papers:[1,1]}),{status:400});
  const three=await call("finding",{...finding,revision:2});
  assert.equal(three.findings,1);
  const four=await call("review",{...note,revision:3,relevance:"insufficient",summary:"Needs verification"});
  assert.equal(four.insufficient,1);
  assert.equal(four.verified,0);
  assert.equal(four.reviewed,2);
  const historic=await call("report",{revision:1});
  assert.equal(historic.processed,1);
  assert.equal(historic.verified,1);
  assert.ok(historic.markdown.includes(valid));
  assert.ok(!historic.markdown.includes(finding.text));
  const current=await call("report");
  assert.equal(current.revision,4);
  assert.ok(current.markdown.includes(finding.text));
  assert.ok(current.markdown.includes("Needs verification"));
  assert.ok(current.markdown.includes(valid)); // Finding still references v1.
  assert.equal(await readFile(join(dir,"report.md"),"utf8"),report);
  const file=join(dir,"1.json");
  const old=await readFile(file);
  await writeFile(file,"{}");
  await assert.rejects(call("review",{...note,revision:4}),{status:409});
  await writeFile(file,old);
  const altered=new DatabaseSync(dbPath);
  try { altered.prepare("UPDATE copies SET libraryId=? WHERE hash=?").run(other,first.hash); }
  finally { altered.close(); }
  await assert.rejects(call("review",{...note,revision:4}),{status:409});
  assert.equal((await call("status")).revision,4);
  const journalPath=join(dir,"agent-journal.sqlite");
  await rename(journalPath,journalPath+".old");
  await link(journalPath+".old",journalPath);
  await assert.rejects(call("status"),{status:409});
  console.log("Agent journal OK: scope, PDF verification, revisions, concurrency, pinned findings and task isolation.");
} finally {
  await rm(root,{recursive:true,force:true,maxRetries:3});
}
