// node scripts/atlas-check.mjs <Atlas root> [--index] [--backup]
// Isolated browser and PDF root. Select only the exact catalog, PDF and analysis files.
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import Papa from "papaparse";

const src = process.argv[2];
assert(src,"Please supply the Atlas root.");
const temp = await mkdtemp(join(tmpdir(), "rd-atlas-"));
process.env.YDT_PDF_ROOT = temp;
const paths = ["catalog/文献总表.csv","catalog/PDF校验清单.csv","catalog/研究选题.csv","catalog/osu.json","assets/content.js"];
const checks = Papa.parse(await readFile(join(src,paths[1]),"utf8"),{header:true,skipEmptyLines:true}).data;
for (const item of checks) {
  const path = item.本地路径;
  assert(/^output\/pdf\/[\w-]+\/[^\\/]+\.pdf$/i.test(path));
  paths.push(path);
  const id = item.编号;
  assert(/^\d{3}[a-z]?$/.test(id));
  for (const part of ["direct/" + id + "/精读.md", "direct/" + id + "/request.json",
    "direct/" + id + "/result.json", "readings/" + id + "/result.json", "readings/" + id + "/edits.json"]) {
    const extra = "output/" + part;
    if(await stat(join(src,extra)).catch(()=>null)) paths.push(extra);
  }
}
const server = await createServer({logLevel:"error", server:{host:"127.0.0.1",port:0,watch:null,hmr:false}});
let browser;
try {
  await server.listen();
  // Use a dedicated persistent context: Chromium caps private browsing storage
  // below the size of the full corpus on some machines.
  browser = await chromium.launchPersistentContext(join(temp,"browser"),{channel:process.env.YDT_BROWSER||"msedge"});
  const page=await browser.newPage();
  page.on("console",event=>{if(event.text().startsWith("Progress"))console.log(event.text());});
  await page.route("**/__atlas",r=>r.fulfill({contentType:"text/html",body:'<input type="file" multiple>'}));
  await page.goto("http://127.0.0.1:"+server.httpServer.address().port+"/__atlas");
  await page.locator("input").setInputFiles(paths.map(path=>resolve(src,path)));
  const summary=await page.evaluate(async paths=>{
    const files = [...document.querySelector("input").files];
    files.forEach((file,i)=>Object.defineProperty(file,"webkitRelativePath",{value:"Atlas/"+paths[i]}));
    const {previewAtlas,importAtlas}=await import("/src/atlas.ts");
    const store=await import("/src/storage.ts");
    const backup=await import("/src/backup.ts");
    Object.assign(window,{store,backup});
    const old=await store.currentId();
    const progress=(n,total,message)=>{if(n%100===0||n===total)console.log("Progress",n,total,message);};
    const preview=await previewAtlas(files,progress);
    const previewTotals=[preview.records.length,preview.count,preview.bytes,preview.questions.length,preview.osu.length];
    let aborted=false;
    try { await importAtlas(preview,k=>{if(k===2) throw new Error("Simulated interruption");}); }
    catch (e) {aborted=e.message==="Simulated interruption";}
    if(!aborted||old!==await store.currentId()) throw new Error("Staging published incomplete library.");
    const id=await importAtlas(preview,progress);
    const repeat=await importAtlas(preview,progress);
    const ws=await store.readLibrary(id);
    const main=ws.papers.find(p=>p.atlas.编号==="062");
    const md=main.readings[main.files[0]].analysis;
    return {previewTotals,idempotent:id===repeat,isolated:old!==id&&(await store.listWorkspaces()).length===2,
      files:Object.keys(ws.files).length,papers:ws.papers.length,paths:ws.atlas.paths?.length,
      counts:[new Set(ws.papers.map(p=>p.category)).size,new Set(ws.papers.map(p=>p.atlas.细分方向)).size],
      related:ws.papers.find(p=>p.atlas.编号==="107").files.length,dual:md.includes("双模型复核"),
      direct:md.includes("原始 PDF 直读"),anchors:(md.match(/#page=/g)||[]).length};
  },paths);
  console.log("Imported",summary);
  assert.deepEqual(summary.previewTotals.slice(0,2),[286,287]);
  assert.deepEqual(summary.previewTotals.slice(3),[60,1016]);
  assert.deepEqual(summary.counts,[12,77]);
  assert.equal(summary.paths,13);
  assert(summary.papers===286 && summary.files===287 && summary.related===2);
  assert(summary.isolated && summary.idempotent && summary.direct && summary.dual && summary.anchors>=30);
  if (process.argv.includes("--index")) {
    const stats = await page.evaluate(async () => {
      let count = 0;
      await store.resumeIndexing(ws => {
        const done = Object.values(ws.files).filter(f => f.indexing === "ready").length;
        if (count !== done && done % 25 === 0) console.log("Progress indexed", done);
        count = done;
      });
      const data = Object.values((await store.openWorkspace()).files);
      return {files:data.length, ready:data.filter(f=>f.indexing === "ready").length,
        pages:data.reduce((n,f)=>n+f.pages,0), indexed:data.reduce((n,f)=>n+f.texts.length,0),
        nonempty:data.reduce((n,f)=>n+f.texts.filter(t=>t.trim()).length,0)};
    });
    console.log("Index coverage",stats);
    assert.equal(stats.files,stats.ready);
    assert.equal(stats.indexed,stats.pages);
  }
  if (process.argv.includes("--backup")) {
    const pending=page.waitForEvent("download",{timeout:600000});
    await page.evaluate(()=>backup.exportBackup());
    const download=await pending;
    const archive=await download.path();
    console.log("ZIP bytes",(await stat(archive)).size);
    await page.locator("input").setInputFiles(archive);
    const count=await page.evaluate(async()=>{
      const before=await store.currentId();
      const ws=await backup.restoreBackup(document.querySelector("input").files[0]);
      if(before===await store.currentId())throw new Error("Expected new workspace after restore.");
      const imported=await store.readLibrary(before);
      if(JSON.stringify(imported)!==JSON.stringify(ws))throw new Error("Restored metadata differs.");
      return Object.keys(ws.files).length;
    });
    assert.equal(count,287);
    console.log("Verified backup and restored SHA-256 count",count);
  }
} finally {
  await browser?.close();
  await server.close();
  await rm(temp,{recursive:true,force:true});
}
