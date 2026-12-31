import { strict as assert } from "node:assert";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { handleMirror } from "./knowledge-mirror.mjs";
import { scanCatalog } from "./knowledge-catalog.mjs";

const root = await mkdtemp(join(tmpdir(),"desk-mirror-"));
process.env.YDT_PDF_ROOT = root;
const server = createServer((req,res) => handleMirror(req,res,() => res.writeHead(404).end()));
const libraryId = randomUUID(), other = randomUUID(), diskId = "a".repeat(64);
const hash = createHash("sha256").update("pdf").digest("hex");
try {
  await new Promise(r => server.listen(0,"127.0.0.1",r));
  const base = "http://127.0.0.1:" + server.address().port + "/api/knowledge/mirror/";
  const headers = {"x-research-workspace":"knowledge","content-type":"application/json"};
  const get = (id=libraryId) => fetch(base+id,{headers}).then(r => r.json());
  const put = (snapshot,revision="",id=libraryId) => fetch(base+id,{headers,method:"PUT",body:JSON.stringify({snapshot,revision})});
  assert.equal((await fetch(base+libraryId)).status,403);
  assert.equal((await get()).revision,"");
  for (const lib of [libraryId,other]) {
    const dir = join(root,lib,diskId);
    await mkdir(dir,{recursive:true});
    await writeFile(join(dir,"P -- " + hash + ".pdf"),"pdf");
  }
  const snapshot = {schema:1,libraryId,files:{[hash]:{pages:1,name:"P.pdf"}},
    papers:[{id:"atlas-001",diskId,title:"Title",year:"",authors:"",abstract:"",files:[hash],category:"意图",tags:["状态"],suggestedTags:["验证"],
      briefs:{[hash]:{classify:{text:"公开分类"}}}}],
    guides:[{id:"md-"+hash+"-1",paperId:"atlas-001",hash,author:"Lab",url:"https://www.xiaohongshu.com/explore/"+"a".repeat(24),title:"导读",text:"公开内容",body:"PRIVATE-HEADER"}],
    private:{notes:[{body:"PRIVATE-NOTE"}]}};
  assert.equal((await put(snapshot,"",other)).status,400);
  assert.equal((await fetch(base+libraryId,{headers,method:"PUT",body:JSON.stringify({snapshot,revision:"",digest:"wrong"})})).status,409);
  assert.equal((await get()).revision,"");
  const saved = await (await put(snapshot)).json();
  assert.equal(saved.count,1);
  assert.deepEqual(await get(),saved);
  assert.deepEqual(await (await put(snapshot)).json(),saved);
  const changed = structuredClone(snapshot);
  changed.papers[0].title = "Updated";
  changed.papers[0].titleZh = "论文全名";
  changed.papers[0].titleAliases = ["Title"];
  assert.equal((await put(changed)).status,409);
  assert.equal((await put(changed,saved.revision)).status,200);
  const dir = join(root,libraryId,".knowledge");
  const prior = JSON.parse(await readFile(join(dir,"previous.json"),"utf8"));
  assert.deepEqual(prior.snapshot,snapshot);
  const cat = await scanCatalog(root);
  const one = cat.copies.find(c => c.libraryId === libraryId);
  assert.equal(one.title,"Updated");
  assert.equal(one.titleZh,"论文全名");
  assert.deepEqual(one.titleAliases,["Title"]);
  assert.equal(one.guides[0].text,"公开内容");
  assert.equal(one.briefs.classify.text,"公开分类");
  assert.equal(cat.copies.find(c => c.libraryId === other).guides.length,0);
  assert.ok(!JSON.stringify(cat).includes("PRIVATE-"));
  if(process.argv.includes("--large")){
    const large={...changed,private:{notes:[{body:"M".repeat(65*1024*1024)}]}};
    const updated=await put(large,(await get()).revision);
    assert.equal(updated.status,200);
    assert.equal((await updated.json()).revision,(await get()).revision);
    assert.equal((await scanCatalog(root)).copies.length,cat.copies.length);
    console.log("65 MiB mirror persisted and scanned");
  }
  await writeFile(join(dir,"workspace.json"),JSON.stringify({...prior,snapshot:changed}));
  assert.equal((await put(snapshot,saved.revision)).status,409);
  console.log("mirror: permissions, CAS, backup, privacy, library and attachment scope OK");
} finally {
  server.closeAllConnections();
  server.close();
  await rm(root,{recursive:true,force:true});
}
