import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { coverage } from "./coverage.mjs";

const root = await mkdtemp(join(tmpdir(),"desk-coverage-"));
const library = randomUUID(), other = randomUUID(), version = randomUUID();
const base = join(root,".knowledge","index");
const hash = n => n.toString(16).padStart(64,"0");
const run = (action,opts={}) => coverage(action,{library,...opts},root);
try {
  for (const id of [library,other]) await mkdir(join(root,id));
  await mkdir(join(base,version),{recursive:true});
  await writeFile(join(base,"current.json"), JSON.stringify({current:version}));
  const db = new DatabaseSync(join(base,version,"knowledge.sqlite"));
  try {
    db.exec(`BEGIN;
      CREATE TABLE meta(key TEXT,value TEXT);
      INSERT INTO meta VALUES('stats','{"generatedAt":12345}');
      CREATE TABLE copies(id TEXT,libraryId TEXT,paperId TEXT,hash TEXT,title TEXT,year TEXT,category TEXT,primaryVersion INTEGER);
      CREATE TABLE cards(id TEXT,libraryId TEXT,paperId TEXT,hash TEXT,json TEXT);
      CREATE TABLE evidence(id TEXT,libraryId TEXT,paperId TEXT,hash TEXT,json TEXT);`);
    const copy = db.prepare("INSERT INTO copies VALUES(?,?,?,?,?,?,?,?)");
    const card = db.prepare("INSERT INTO cards VALUES(?,?,?,?,?)");
    const record = db.prepare("INSERT INTO evidence VALUES(?,?,?,?,?)");
    function paper(n,lib=library,pdf=n,ev) {
      const ids = ["rd-"+hash(n),lib,hash(n),hash(pdf)];
      const title = lib === other ? "private sample" : "Demo " + pdf;
      const category = n <= 2 ? "方向 A" : "方向 B";
      copy.run(...ids,title,"2026",category,Number(n===pdf));
      if (n === 3) return;
      card.run(...ids, JSON.stringify({id:ids[0],libraryId:lib,paperId:ids[2],hash:ids[3],title,year:"2026",category,
        sources:[ev ? "analysis":"guide"], fields:{problem:{text:"Unrelated issue",source:"guide"}}}));
      if (ev) record.run(...ids,JSON.stringify({source:"analysis",section:"实验",key:"e"+n,locator:"draft",...ev}));
    }
    paper(1);
    paper(1,library,900,{kind:"experiment",text:"Recovery improves.",method:"A",benchmark:"Trial 1",quote:"better",page:2,verification:"matched"});
    paper(2,library,2,{kind:"limitation",text:"Recovery fails.",benchmark:"Trial 2",page:5,verification:"page"});
    paper(1,other,900);
    for (let n=3;n<=800;n++) paper(n);
    db.exec("COMMIT");
  } finally { db.close(); }

  const request = {topic:"恢复效果",terms:["RECOVERY","recovery"]};
  await assert.rejects(run("create",{...request,hashes:[]}),{status:400});
  await assert.rejects(run("create",{...request,hashes:[hash(1),hash(999)]}),{status:409});
  const selected = await run("create",{...request,hashes:[hash(1)]});
  assert.equal(selected.total,1);
  assert.equal((await run("step",{task:selected.task})).relevant,0); // Explicit version wins.
  const t = await run("create",request);
  const opts = {task:t.task};
  assert.equal(t.generatedAt,12345);
  assert.equal(t.total,800);
  assert.equal(t.terms.length,1);
  assert.equal((await run("list",{library:other})).items.length,0);
  await assert.rejects(run("step",{...opts,library:other}),{status:404});
  await assert.rejects(run("step",{...opts,batch:0}),{status:400});
  await rename(join(base,"current.json"),join(base,"obsolete.json"));
  const dir = join(root,library,".knowledge","tasks",t.task);
  const sample = join(dir,"2.json");
  const orig = await readFile(sample);
  await writeFile(sample,"{}");
  await assert.rejects(run("step",{...opts,batch:2}),{status:409});
  assert.equal((await run("status",opts)).processed,0); // No partial batch on failure.
  await writeFile(sample,orig);
  const paused = await run("step",{...opts,batch:2});
  assert.equal(paused.processed,2);
  assert.equal(paused.completed,false);
  assert.match((await run("report",opts)).markdown,/阶段报告/);
  assert.deepEqual((await run("list")).items.find(i=>i.task===t.task),paused);
  const page = await run("items",{...opts,limit:1});
  assert.equal(page.total,2);
  assert.equal(page.next,1);
  assert.equal(page.items[0].hash,hash(900));
  assert.equal(page.items[0].clues[0].key,"e1");
  assert.equal((await run("items",{...opts,offset:1})).items[0].matched,false);
  let done = paused;
  for (let i=0; i<8; i++) done = await run("step",{...opts,batch:100});
  assert.equal(done.completed,true);
  assert.deepEqual([done.processed,done.relevant,done.matched,done.missing,done.support,done.counter],[800,2,1,1,1,1]);
  assert.deepEqual(await run("step",opts),done);
  for (const filter of ["matched","counter","support","missing"]) {
    const subset = await run("items",{...opts,filter});
    assert.equal(subset.total,1);
    assert.equal(subset.items[0][filter],true);
  }
  await assert.rejects(run("items",{...opts,filter:"invalid"}),{status:400});
  const report = await readFile(join(dir,"report.md"),"utf8");
  assert.equal((await run("report",opts)).markdown,report);
  assert.doesNotMatch(report,/private sample/);
  for (const s of ["P800","待人工核实","仅定位到页","评测平台分别为","最小实验建议",hash(900)]) assert.ok(report.includes(s),s);
  const linked = randomUUID();
  await symlink(dir,join(root,library,".knowledge","tasks",linked),"junction");
  await assert.rejects(run("status",{task:linked}),{status:404});
  console.log("Coverage check OK. 800 papers, selected versions, snapshot rollback, resume, evidence, report and library isolation.");
} finally { await rm(root,{recursive:true,force:true}); }
