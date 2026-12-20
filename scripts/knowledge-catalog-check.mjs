import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile, readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { scanCatalog, summarize, withCatalogLock } from "./knowledge-catalog.mjs";

const root = await mkdtemp(join(tmpdir(),"desk-catalog-"));
const a = randomUUID(), b = randomUUID(), one = randomUUID(), two = "b".repeat(64);
const sha = s => createHash("sha256").update(s).digest("hex");
async function put(lib, paper, text, hash=sha(text)) {
  const dir = join(root,lib,paper);
  await mkdir(dir,{recursive:true});
  const path = join(dir,"P -- " + hash + ".pdf");
  await writeFile(path,text);
  return path;
}
try {
  await put(a,one,"A");
  await put(b,two,"A");
  await put(a,one,"bad","e".repeat(64));
  const audit = await scanCatalog(root,{persist:false});
  assert.deepEqual(summarize(audit),{libraries:2,papers:1,versions:1,copies:2,exact:1,candidates:0,issues:1});
  await assert.rejects(readFile(join(root,".knowledge","identities.json")),{code:"ENOENT"});
  const first = await withCatalogLock(root,async () => {
    await assert.rejects(withCatalogLock(root,() => {}),/建库任务/);
    return scanCatalog(root);
  });
  const prev = first.papers[0].id;
  const extra = await put(a,one,"D");
  const id3 = randomUUID();
  await put(b,id3,"C");
  const pub = {status:"暂未查到",checkedAt:1,year:2025,source:"",proof:"",type:"",venue:"",inputTitle:"Study A",doi:"10.1234/A",arxiv:"2601.12345v2"};
  await writeFile(join(root,b,"publications.json"),JSON.stringify({[sha("A")]:pub,[sha("C")]:{...pub,inputTitle:"Study-A",arxiv:"2601.12345"}}));
  const next = await scanCatalog(root);
  assert.equal(next.papers.length,2);
  assert.equal(next.papers.find(p => p.id === prev).hashes.length,2);
  assert.deepEqual(next.duplicates.map(d => d.kind),["exact","doi","arxiv","title"]);
  await rename(extra,join(root,b,id3,"D -- " + sha("D") + ".pdf"));
  const split = await scanCatalog(root);
  assert.equal(split.papers.length,2);
  assert.deepEqual(split.papers.find(p => p.id === prev).hashes,[sha("A")]);
  assert.deepEqual((await scanCatalog(root)).papers,split.papers);
  console.log("catalog: fingerprints, shared copies, editions, candidates, split, audit, lock OK");
} finally { await rm(root,{recursive:true,force:true}); }
