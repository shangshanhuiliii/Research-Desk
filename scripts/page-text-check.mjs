// Offline migration, abort/restart and cross-library fixtures. Never opens a user profile.
import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright-core";

const server=await createServer({logLevel:"error",server:{host:"127.0.0.1",port:0,hmr:false,watch:null}});
let browser;
try {
  await server.listen();
  const origin=server.resolvedUrls.local[0];
  browser=await chromium.launch({channel:"msedge"});
  const page=await browser.newPage();
  await page.route("**/*",r=>r.request().url()===origin+"blank"
    ? r.fulfill({contentType:"text/html",body:"synthetic"})
    : r.request().url().startsWith(origin) && !r.request().url().includes("/api/") ? r.continue() : r.abort());
  await page.goto(origin+"blank");
  const result=await page.evaluate(async()=>{
    const request=indexedDB.open("yandutai-workspaces",1);
    request.onupgradeneeded=()=>{
      for(const name of ["settings","workspaces"]) request.result.createObjectStore(name);
    };
    const db=await new Promise((ok,no)=>{request.onsuccess=()=>ok(request.result);request.onerror=no;});
    const {emptyWorkspace}=await import("/src/model.ts");
    const ws=emptyWorkspace(),id=crypto.randomUUID();
    for(let i=0;i<35;i++){
      const hash=(i+1).toString(16).padStart(64,"0");
      const texts=Array.from({length:35},(_,j)=>"Chapter "+i+"-"+j+"\r\n  "+"This is a synthetic page with enough text. ".repeat(10)+(j===34?" boundWord":""));
      ws.files[hash]={hash,texts,pages:35,indexing:"ready",name:"sample.pdf"};
      ws.papers.push({id:"p"+i,title:"Study "+i,files:[hash],tags:[],authors:"",added:i,inbox:false,year:"",status:"待读",favorite:false,abstract:""});
    }
    const tx=db.transaction(["settings","workspaces"],"readwrite");
    tx.objectStore("workspaces").add(ws,id);
    tx.objectStore("settings").put({active:id,libraries:[{id,name:"demo"}]},"registry");
    await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=no;});
    db.close();
    const store=IDBObjectStore.prototype,original=store.add;
    let fail=true,written=0;
    store.add=function(...args){
      if(this.name==="pageTexts" && ++written===65 && fail) throw Error("intentional interruption");
      return original.apply(this,args);
    };
    const s=await import("/src/storage.ts"),t=await import("/src/pageText.ts");
    const key=ws.papers[0].files[0];
    const stopped=await s.readView(id);
    if(!stopped.files[key].texts.length || JSON.stringify(await s.readLibrary(id))!==JSON.stringify(ws))throw Error("old snapshot lost");
    fail=false;written=0;
    const view=await s.readView(id);
    store.add=original;
    if(written!==6 || view.files[key].texts.length || !view.files[key].pageIndex)throw Error("checkpoint not reused");
    const exported=(await s.backupSnapshot()).workspace;
    if(JSON.stringify(exported)!==JSON.stringify(ws))throw Error("portable structure changed");
    const a=await import("/src/analysisInput.ts");
    const item=await a.prepareInput(view.files[key],"text");
    if(item.texts || (await a.checkedText(item,id,key))!==a.pagedText(ws.files[key].texts))throw Error("preview text changed");
    const worker=new Worker("/src/pageSearch.worker.ts",{type:"module"});
    const scan=new Promise((ok,no)=>{worker.onmessage=e=>ok(e.data);worker.onerror=no;});
    worker.postMessage({query:"boundWord",tasks:[{id:"p",meta:"",files:[view.files[key]]}]});
    const hits=(await scan).get("p");
    worker.terminate();
    if(hits.length!==1 || hits[0].page!==35 || hits[0].hash!==key)throw Error("late page missing");
    const {readerScope}=await import("/src/readerScope.ts");
    const sibling={...ws.papers[1],readings:{extra:{analysis:"large",abstract:"",overview:"",revision:"x"}}};
    const projected=readerScope({...view,papers:[view.papers[0],sibling],
      notes:[{paperId:"p1",id:"personal",body:"private"},{paperId:"p0",id:"mine",body:"record"}]},"p0");
    if(projected.notes.length!==1 || projected.papers[1].readings || projected.papers[1].id!==sibling.id ||
       Object.keys(projected.files).length!==1 || !projected.files[key])throw Error("reader projection scope");
    const originalGet=store.get;
    let reads=0;
    store.get=function(...args){
      if(this.name==="workspaces")reads++;
      return originalGet.apply(this,args);
    };
    await s.savePositionDelta(id,"p0",{hash:key,page:5,updated:100},true);
    await s.savePositionDelta(id,"p0",{hash:key,page:9,updated:200});
    const recent=await Promise.all(Array.from({length:5},()=>s.readView(id)));
    store.get=originalGet;
    if(reads || recent.some(w=>w.reading.p0.page!==9 || w.papers[0].status!=="在读"))
      throw Error("a reader reopened the entire library after a position patch");
    const durable=await s.readLibrary(id);
    if(durable.papers[0].status!=="在读" || durable.reading.p0.page!==9)throw Error("status delta missing");
    const other=crypto.randomUUID();
    exported.files[key].texts[0]="different";
    await s.addRestoredLibrary(other,exported,"second");
    if((await t.withText((await s.readView(other)).files[key])).texts[0]!=="different" ||
       (await t.withText(view.files[key])).texts[0]!==ws.files[key].texts[0])throw Error("mixed libraries");
    const {transaction,read}=await import("/src/workspaceDb.ts");
    await transaction(["pageTexts"],"readwrite",tx=>read(tx.objectStore("pageTexts").delete([id,key,view.files[key].pageIndex.version,1])));
    let rejected=false;
    try {await s.readLibrary(id);}catch{rejected=true;}
    return [rejected,hits[0].page,written];
  });
  assert.deepEqual(result,[true,35,6]);
  console.log("PASS interruption, resume, lossless export, offline cross-chunk search, input preview, library isolation, missing block rejected");
} finally {
  await browser?.close();
  await server.close();
}
