// Standalone integration check. All disk writes go to an isolated temporary root.
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, mkdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "vite";
import { chromium } from "playwright-core";

const temp = await mkdtemp(join(tmpdir(), "rd-files-"));
process.env.YDT_PDF_ROOT = temp;
const server = await createServer({logLevel: "error", server: {host: "127.0.0.1", hmr: false, port: 0, watch: null}});
let browser;
try {
  await server.listen();
  const options={channel:process.env.YDT_BROWSER || "msedge",headless:true};
  browser=process.argv.includes("--large") ? await chromium.launchPersistentContext("",options) : await chromium.launch(options);
  const context=process.argv.includes("--large")?browser:await browser.newContext();
  const page = await context.newPage();
  await page.route("**/__test", r => r.fulfill({contentType: "text/html", body: '<input type="file">'}));
  await page.goto("http://127.0.0.1:" + server.httpServer.address().port + "/__test");
  const { id, hash, paper, rev } = await page.evaluate(async () => {
    const s = await import("/src/storage.ts"), r = await import("/src/readingFiles.ts");
    window.b = await import("/src/backup.ts");
    const id = await s.currentId(), paper = crypto.randomUUID();
    const blob = new Blob(["PDF attachment for backup"]);
    const hash = await s.digest(blob);
    await s.verifyAndStoreFile(id, hash, blob);
    await s.updateWorkspace(ws => {
      ws.files[hash] = {hash, name:"sample.pdf", pages:1, texts:["page"], indexing:"ready"};
      ws.papers.push({id:paper, title:"sample", authors:"",year:"",abstract:"",tags:[],status:"待读",favorite:false,added:1,inbox:false,files:[hash]});
    });
    const args = [id,paper,hash];
    const docs = await r.readReading(...args);
    const initial = await r.writeReading(...args, {...docs, analysis:"# Initial",raw:"Original",profile:"standard"});
    await r.saveFigure(...args, "图1.png", new Blob(["image"]));
    Object.assign(window,{r,s,args,initial});
    return {id, hash, paper, rev: initial.revision};
  });
  const folder = join(temp,id,paper,"readings",hash);
  assert.equal(await readFile(join(folder,"analysis.md"),"utf8"),"# Initial");
  await writeFile(join(folder,"analysis.md"), "# External");
  const result = await page.evaluate(async () => {
    const message = await r.writeReading(...args,initial).then(()=>"unexpected", e=>e.message);
    const docs = await r.readReading(...args);
    const updated = await r.writeReading(...args,{...docs,analysis:"# Final",profile:"deep"});
    return [message,docs.revision,updated.revision];
  });
  assert.match(result[0], /重新载入/);
  assert.notEqual(result[1], rev);
  assert.equal(await readFile(join(folder,"history",result[1],"analysis.md"),"utf8"),"# External");
  // The disk write survived, but the tab closed before indexing. Only the missing version is added.
  assert.deepEqual(await page.evaluate(async()=>{
    const {syncMissingReadings}=await import("/src/readingIndex.ts");
    const run=async()=>syncMissingReadings(args[0],await s.openWorkspace(),f=>s.updateWorkspace(f),new AbortController().signal);
    const first=await run();
    const doc=(await s.openWorkspace()).papers[0].readings[args[2]];
    return [first,doc.analysis,doc.raw,doc.profile,await run()];
  }),[1,"# Final",undefined,"deep",0]);
  await page.context().setOffline(true);
  await assert.rejects(page.evaluate(()=>b.exportBackup()),/核验磁盘/);
  assert.deepEqual(await page.evaluate(async () => {
    const cached = await r.readReading(...args);
    return [cached.offline,cached.analysis];
  }),[true,"# Final"]);
  await page.context().setOffline(false);
  const idea = await page.evaluate(async () => {
    const url = "/api/readings/" + args[0] + "/ideas", id = crypto.randomUUID();
    const headers = { "X-Research-Workspace": "readings" };
    const put = (body, match) => fetch(url + "/" + id + ".md", {
      method: "PUT", body, headers: match ? { ...headers, "If-Match": match } : headers,
    });
    const initial = await (await put("# 初稿")).json();
    const edited = await (await put("# 修订", initial.sha256)).json();
    const conflicts = [(await put("覆盖")).status, (await put("过期", initial.sha256)).status];
    const list = async path => (await (await fetch(path, {headers})).json()).items;
    return {id, conflicts, current: await list(url), revision: edited.sha256,
      other: await list("/api/readings/" + crypto.randomUUID() + "/ideas")};
  });
  assert.deepEqual(idea.conflicts, [409,409]);
  assert.deepEqual(idea.other, []);
  assert.deepEqual(idea.current, [{id:idea.id, markdown:"# 修订", revision:idea.revision}]);
  await writeFile(join(folder,"analysis.md"),"# External again");
  await assert.rejects(page.evaluate(()=>b.exportBackup()),/缺稿/);
  for (const value of ["# External again","# Final"]){
    await writeFile(join(folder,"analysis.md"),value);
    assert.equal(await page.evaluate(async()=>{
      const {syncMissingReadings}=await import("/src/readingIndex.ts");
      await syncMissingReadings(args[0],await s.openWorkspace(),fn=>s.updateWorkspace(fn),new AbortController().signal,true);
      return (await s.openWorkspace()).papers[0].readings[args[2]].analysis;
    }),value);
  }
  await page.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    window.out=await root.getDirectoryHandle(await b.exportBackup(root));
  });
  for (const args of [[65535,1],[1,0xffffffff]]) await assert.rejects(page.evaluate(([a,c])=>b.checkZip(a,c),args),/ZIP/);
  await assert.rejects(page.evaluate(async()=>b.restoreDirectory(await navigator.storage.getDirectory())),/complete.json/);
  // Two windows hold the same starting value. Only the first write may replace it.
  const second=await page.context().newPage();
  await second.route("**/__test",r=>r.fulfill({contentType:"text/html",body:"test"}));
  await second.goto(page.url());
  const noteId=await page.evaluate(async()=>{
    const id=crypto.randomUUID();
    await s.updateWorkspace(w=>w.notes.push({id,body:"original",kind:"note",updated:1}));
    return id;
  });
  await second.evaluate(async id=>{
    const store=await import("/src/storage.ts");
    const writer=await import("/src/noteWriter.ts");
    await store.updateWorkspace(w=>writer.patchNote(w,id,"original",{body:"second"}));
    writer.guardCell(undefined,undefined);
    try {writer.guardCell({body:"second"},{body:"original"});throw Error("missing conflict");}
    catch(e){if(!e.message.includes("其他窗口"))throw e;}
  },noteId);
  await second.close();
  await assert.rejects(page.evaluate(async id=>{
    const writer=await import("/src/noteWriter.ts");
    await s.updateWorkspace(w=>writer.patchNote(w,id,"original",{body:"first"}));
  },noteId),/其他窗口/);
  const key=await page.evaluate(async revision=>{
    const {reviewRef}=await import("/src/qualityRunner.ts");
    const {reviewKey,bucket,applyDecisions}=await import("/src/reviewDecisions.ts");
    const ref={line:1,part:"analysis",page:1,label:"p1",quote:"excerpt"};
    const hash=args[2],row={hash,revision,at:1,audit:{refs:[ref]}};
    await reviewRef(args[0],row,0);
    await caches.delete(bucket);
    const ws=await s.openWorkspace();
    if(ws.notes[0].body!=="second")throw Error("lost update");
    applyDecisions(ws,{...row,revision:"other"});
    if(ref.reviewed)throw Error("wrong revision");
    applyDecisions(ws,row);
    if(!ref.reviewed)throw Error("review lost");
    return reviewKey(hash,revision,ref);
  },result[2]);
  const download = page.waitForEvent("download");
  await page.evaluate(()=>b.exportBackup());
  await page.locator("input").setInputFiles(await (await download).path());
  const restored = await page.evaluate(async () => {
    await b.restoreBackup(document.querySelector("input").files[0]);
    return s.currentId();
  });
  assert.notEqual(restored,id);
  assert.equal(await page.evaluate(async k=>(await s.openWorkspace()).citationReviews[k],key),true);
  assert.equal(await readFile(join(temp,restored,"ideas",idea.id+".md"),"utf8"),"# 修订");
  const newFolder = join(temp,restored,paper,"readings",hash);
  for (const name of ["analysis.md","raw.md","profile.md","history/"+result[1]+"/profile.md","history/"+result[1]+"/analysis.md","figures/图1.png"])
    assert.deepEqual(await readFile(join(folder,name)), await readFile(join(newFolder,name)));
  const directoryId=await page.evaluate(async()=>{
    await b.restoreDirectory(out);
    const first=await s.currentId();
    const root=await navigator.storage.getDirectory();
    await b.restoreDirectory(await root.getDirectoryHandle(await b.exportBackup(root)));
    if(first===await s.currentId())throw Error("same library");
    const w=await (await out.getFileHandle("part-000002")).createWritable();
    await w.write("corruption");
    await w.close();
    return s.currentId();
  });
  assert.equal(await readFile(join(temp,directoryId,paper,"readings",hash,"analysis.md"),"utf8"),"# Final");
  await assert.rejects(page.evaluate(()=>b.restoreDirectory(out)),/损坏/);
  assert.equal(await page.evaluate(()=>s.currentId()),directoryId);
  // Clear an explicitly discarded version, even when every paper is indexed.
  await mkdir(join(temp,id,".analysis"),{recursive:true});
  await writeFile(join(temp,id,".analysis","discarded-readings.json"),
    JSON.stringify([{paper,hash,revision:result[2]}]));
  for(const name of ["abstract","overview","analysis","raw","profile"]) await unlink(join(folder,name+".md"));
  assert.deepEqual(await page.evaluate(async()=>{
    const {syncMissingReadings}=await import("/src/readingIndex.ts");
    const run=()=>s.readLibrary(args[0]).then(ws=>syncMissingReadings(args[0],ws,f=>s.modifyLibrary(args[0],f),new AbortController().signal));
    const indexed=async()=>(await s.readLibrary(args[0])).papers[0].readings?.[args[2]]?.analysis;
    await run();
    const cleared=!(await indexed());
    const url="/api/readings/"+args.join("/");
    const stale=await (await caches.open("yandutai-readings")).match(url);
    await r.writeReading(...args,{revision:"",abstract:"",overview:"New",analysis:"New",raw:"New"});
    await run(); await run();
    return [cleared,!!stale,await indexed()];
  }),[true,false,"New"]);
  if(process.argv.includes("--large")) {
    const result=await page.evaluate(async()=>{
      const id=await s.currentId(), ws=await s.openWorkspace();
      const hashes=[];
      for(let i=0;i<192;i++){
        const blob=new Blob([new Uint8Array(32*1024*1024-1),Uint8Array.of(i)]);
        const hash=await s.digest(blob);
        await s.verifyAndStoreFile(id,hash,blob);
        hashes.push(hash);
      }
      await s.updateWorkspace(w=>{
        for(const h of hashes) w.files[h]={...ws.files[args[2]],hash:h};
        w.papers[0].files.push(...hashes);
      });
      const rejected=await b.exportBackup().then(()=>false,e=>/ZIP/.test(e.message));
      const root=await navigator.storage.getDirectory();
      const start=performance.now();
      const name=await b.exportBackup(root);
      const wrote=performance.now();
      const restored=await b.restoreDirectory(await root.getDirectoryHandle(name));
      return [rejected,restored.papers[0].files.length,Math.round(wrote-start),Math.round(performance.now()-wrote)];
    });
    console.log("6 GiB OPFS roundtrip, ZIP rejected, count, export and restore ms",result);
    assert.deepEqual(result.slice(0,2),[true,193]);
  }
  console.log("OK: external conflict, offline cache, history, figures, idea revisions and isolation, ZIP restore, revision-specific discard");
} finally {
  await browser?.close();
  await server.close();
  await rm(temp,{recursive:true,force:true});
}

