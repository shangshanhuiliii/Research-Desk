// Offline fixture, isolated Vite server and transient browser. No PDF or API credentials.
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createServer} from "vite";
import {chromium} from "playwright-core";
import {query} from "./knowledge-query.mjs";

const db=new DatabaseSync(":memory:");
try{
  db.exec("CREATE TABLE meta(key,value);CREATE TABLE copies(id,libraryId,paperId,hash,title,abstract,primaryVersion,browserId,titleSource,tags,suggestedTags,publication);CREATE INDEX i ON copies(id)");
  db.prepare("INSERT INTO meta VALUES('stats',?)").run(JSON.stringify({generatedAt:1,mirrors:[]}));
  const add=db.prepare("INSERT INTO copies VALUES(?,?,?,?,?,?,1,'','meta','[]','[]',NULL)");
  for(let i=0;i<1000;i++)add.run(String(i).padStart(4,"0"),"lib",String(i),i+"-hash","p"+i,"A".repeat(2048));
  const baseline=db.prepare("WITH ranked AS (SELECT c.*,row_number() OVER (PARTITION BY c.id ORDER BY (c.browserId!='') DESC,(c.titleSource!='filename') DESC,c.primaryVersion DESC,c.id,c.libraryId,c.paperId,c.hash) AS rank FROM copies c WHERE 1=1) SELECT * FROM ranked WHERE rank=1 ORDER BY id");
  function timed(before){
    const start=performance.now(),keys=[];
    for(let offset=0;offset<1000;offset+=20){
      const page=before?baseline.all().map(({abstract,rank,...row})=>({...row,tags:JSON.parse(row.tags),suggestedTags:JSON.parse(row.suggestedTags)})).slice(offset,offset+20)
        :query(db,"list",{offset:String(offset),limit:"20"}).items;
      keys.push(...page.map(r=>[r.id,r.hash]));
    }
    return [keys,Math.round(performance.now()-start)];
  }
  const [old,a]=timed(true),[current,b]=timed(false);
  assert.deepEqual(current,old);
  console.log("SQLite 1000 papers, 50 pages, before/after ms",a,b);
}finally{db.close();}

const root=await mkdtemp(join(tmpdir(),"desk-scale-"));
process.env.YDT_PDF_ROOT=root;
process.env.YDT_PUBLICATION_NETWORK="off";
const vite=await createServer({logLevel:"error",server:{host:"127.0.0.1",port:0,hmr:false,watch:null}});
let browser;
try{
  await vite.listen();
  const origin="http://127.0.0.1:"+vite.httpServer.address().port;
  browser=await chromium.launch({channel:"msedge"});
  const ctx=await browser.newContext();
  let mirrors=0;
  await ctx.route("**/__scale",route=>route.fulfill({contentType:"text/html",body:"synthetic"}));
  await ctx.route("**/api/**",route=>{if(route.request().url().includes("/mirror/"))mirrors++;return route.abort();});
  const page=await ctx.newPage(),other=await ctx.newPage();
  for(const p of [page,other]){
    await p.goto(origin+"/__scale");
    await p.evaluate(async()=>{window.s=await import("/src/storage.ts");window.id=await s.currentId();});
  }
  await other.evaluate(()=>{
    window.writes=[];
    s.onLibraryChange(id,()=>{},patch=>writes.push(patch));
  });
  for(const size of [100,1000,5000,10000]){
    const result=await page.evaluate(async size=>{
      const {previewSlice}=await import("/src/previewSlice.ts");
      const ws={version:1,papers:[],files:{},notes:[{id:"note",kind:"note",body:"",updated:0}],reading:{},cells:[],projects:[]};
      const hash=i=>i.toString(16).padStart(64,"0");
      for(let i=0;i<size;i++){
        const h=hash(i);
        ws.papers.push({id:"p"+i,title:"demo"+i,tags:[],files:[h],authors:"",year:"",abstract:"",added:1,status:"在读",favorite:false,inbox:false});
        ws.files[h]={hash:h,texts:["x".repeat(2048)+i],pages:1,indexing:"ready",name:"paper.pdf"};
      }
      await s.modifyLibrary(id,d=>Object.assign(d,ws));
      const firstView=await s.readView(id);
      for(let i=0;i<20;i++) if(await s.readView(id)!==firstView)throw Error("unchanged view cloned");
      const times=[],noteTimes=[];
      const first=performance.now();
      await s.saveNoteBody(id,"note","","0");
      const initial=Math.round(performance.now()-first);
      for(let j=1;j<=30;j++){
        const t=performance.now();
        await s.savePositionDelta(id,"p0",{hash:hash(0),page:1,y:j/100,updated:Date.now()});
        times.push(performance.now()-t);
        const u=performance.now();
        await s.saveNoteBody(id,"note",String(j-1),String(j));
        noteTimes.push(performance.now()-u);
      }
      const {selected,deferred}=previewSlice(ws.papers.map(p=>({hash:p.files[0],indexed:false})),1,true,{},new Set(),()=>false);
      const p95=a=>+a.sort((a,b)=>a-b)[28].toFixed(2);
      return {size,bytes:new Blob([JSON.stringify(ws)]).size,initial,position95:p95(times),note95:p95(noteTimes),preview:selected.length,queued:deferred.size};
    },size);
    console.log("Edge",JSON.stringify(result));
    assert.equal(result.preview,1);
    assert.equal(result.queued,size-1);
    await other.waitForFunction(()=>writes.some(p=>p.note?.body==="30"));
    await assert.rejects(other.evaluate(()=>s.saveNoteBody(id,"note","old","stale")),/其他窗口/);
    await other.evaluate(async()=>{
      const state=(await s.backupSnapshot()).workspace;
      if(state.notes[0].body!=="30"||state.reading.p0.y!==0.3)throw Error("snapshot lost updates");
      await s.modifyLibrary(id,ws=>ws.papers[0].favorite=true);
      window.writes=[];
    });
    assert.deepEqual(await page.evaluate(async()=>{
      const state=await s.readView(id);
      if (state!==await s.readView(id)) throw Error("unstable committed view");
      return [state.notes[0].body,state.reading.p0.y,state.papers[0].favorite];
    }),["30",0.3,true]);
  }
  await page.waitForTimeout(2400);
  assert(mirrors>=1);
  const before=mirrors;
  await page.evaluate(()=>s.savePositionDelta(id,"p0",{hash:"0".repeat(64),page:1,y:.7,updated:Date.now()}));
  await page.waitForTimeout(2000);
  assert.equal(mirrors,before);
  console.log("Two windows, stale edit rejected, patches folded. Mock mirror requests",mirrors,"extra for position only",mirrors-before);
}finally{await browser?.close();await vite.close();await rm(root,{recursive:true,force:true});}
