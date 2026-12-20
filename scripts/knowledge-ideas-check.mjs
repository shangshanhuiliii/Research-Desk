// Real local index and append-only private archives in one disposable fixture.
import assert from "node:assert/strict";
import { createHash,randomUUID } from "node:crypto";
import { mkdir,mkdtemp,readFile,readdir,rm,symlink,unlink,writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { rebuild } from "./knowledge-build.mjs";
import { ideaResearch } from "./knowledge-ideas.mjs";

const root = await mkdtemp(join(tmpdir(),"desk-idea-check-"));
const library = randomUUID(), other = randomUUID(), idea = randomUUID(), paper = randomUUID();
const original = join(root,library,"ideas",idea+".md");
const base = join(root,library,".knowledge","ideas",idea);
const args = {library,idea};
const call = (action,opts={}) => ideaResearch(action,{...args,...opts},root);
const request = {question:"灰度是否影响目标选择？",terms:["灰度","gray color","灰度"],baseline:"我的直接点击基线"};
try {
  await mkdir(join(root,library,"ideas"),{recursive:true});
  await assert.rejects(call("analyze",request),/保存原始/);
  await writeFile(original,"# Private original");
  await assert.rejects(call("analyze",request),/索引/);
  assert.deepEqual((await call("list")).items,[]);
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Paired test of gray color on a desktop.");
  const data = await pdf.save();
  const hash = createHash("sha256").update(data).digest("hex");
  for (const lib of [library,other]) {
    const dir = join(root,lib,paper,"readings",hash);
    await mkdir(dir,{recursive:true});
    await writeFile(join(root,lib,paper,"fixture -- "+hash+".pdf"),data);
    await writeFile(join(dir,"analysis.md"),lib===other
      ? "### 实验结果\n其他库秘密，灰度准确率为 98%。"
      : [
        "### 技术方法","采用了灰度转换控制图像对比度。","",
        "### 实验结果","灰度成功率为 70% [表 1](#page=1 \"Paired test of gray color\")。","",
        "### 局限性","灰度实验未覆盖小型控件。","",
        "### 潜在研究机会","#### 灰度能否提高到 100%？",""
      ].join("\n"));
  }
  const index = await rebuild(root);
  const first = await call("analyze",request);
  assert.equal(first.scanned,1);
  assert.equal(first.matched,1);
  assert.equal(first.baseline,request.baseline);
  assert.match(first.metrics,/点击/);
  assert.match(first.experiment,/30 张/);
  assert.equal(first.terms.length,2);
  assert.match(first.related[0].result,/70%$/);
  assert.match(first.related[0].method,/灰度转换/);
  assert.equal(first.support[0].verification,"matched");
  assert.equal(first.counter[0].kind,"limitation");
  assert.doesNotMatch(JSON.stringify(first),/其他库秘密|Private original|提高到 100%/);
  assert.equal(await readFile(join(base,first.run,"report.md"),"utf8"),first.markdown);
  assert.deepEqual(await call("read",{run:first.run}),first);
  await assert.rejects(call("read",{library:other,run:first.run}),/未找到/);
  await assert.rejects(call("read",{idea:randomUUID(),run:first.run}),/未找到/);
  await assert.rejects(call("read",{run:"../other"}));
  await assert.rejects(call("save",{run:first.run,decision:"继续推进"}),/依据/);
  await assert.rejects(call("save",{run:first.run,terms:["tampering"]}));
  const second = await call("save",{run:first.run,experiment:"重新配对",decision:"调整假设",reason:"亮度干扰"});
  assert.notEqual(first.run,second.run);
  assert.equal(second.parent,first.run);
  assert.equal(second.experiment,"重新配对");
  assert.deepEqual(second.support,first.support);
  assert.deepEqual(await call("read",{run:first.run}),first);
  assert.deepEqual(await call("read",{run:second.run}),second);
  assert.equal((await call("list")).items.length,2);
  const none = await call("analyze",{question:"如何减少提前结束？",terms:["unseen-fixture-term"]});
  assert.equal(none.matched,0);
  assert.match(none.metrics,/误停/);
  assert.equal(none.support.length,0);
  assert.equal(await readFile(original,"utf8"),"# Private original");
  const after = await rebuild(root);
  assert.equal(index.evidence,after.evidence);
  assert.doesNotMatch(await readFile(join(after.dir,"documents.jsonl"),"utf8"),/亮度干扰|重新配对|Private original/);
  const linked = randomUUID();
  await symlink(base,join(root,library,".knowledge","ideas",linked),"junction");
  await assert.rejects(call("read",{idea:linked,run:first.run}),/普通目录/);
  await unlink(original);
  assert.deepEqual(await call("read",{run:first.run}),first);
  await writeFile(join(base,none.run,"report.md"),"changed");
  await assert.rejects(call("read",{run:none.run}));
  assert.deepEqual((await call("list")).errors,[none.run]);
  assert.equal((await readdir(base)).length,3);
  console.log("Idea research OK: scoped screening, pilot plans, versioned history, private files and link rejection.");
} finally {
  await rm(root,{recursive:true,force:true,maxRetries:3});
}
