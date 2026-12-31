// Isolated end-to-end fixture. Two libraries share PDF bytes but never share
// provider guides, Markdown, tags, or the private workspace.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PDFDocument } from "pdf-lib";
import { queryIndex } from "./knowledge-query.mjs";
import { buildIndex, currentIndex } from "./knowledge-index.mjs";

const root = await mkdtemp(join(tmpdir(), "desk-index-"));
try {
  assert.equal(await currentIndex(root), null);
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdf.addPage().drawText("Page two. Recovery test.");
  const bytes = await pdf.save();
  const hash = createHash("sha256").update(bytes).digest("hex");
  const id = "rd-" + hash;
  const copies = [];
  for (const libraryId of [randomUUID(), randomUUID()]) {
    const paperId = randomUUID();
    const path = [libraryId, paperId, "Test -- " + hash + ".pdf"].join("/");
    await mkdir(join(root, libraryId, paperId), { recursive: true });
    await writeFile(join(root, path), bytes);
    copies.push({ id, libraryId, paperId, hash, path, title: "Demo", tags: ["测试"] });
  }
  const a = copies[0];
  copies[1].title = "";
  a.titleZh = "交互式任务恢复";
  a.titleAliases = ["旧名", "001_Task"];
  a.guides = [{ text: "third party", url: "https://example.org/post" }];
  a.briefs = { digest:{text:"AI digest",model:"synthetic"}, value: { text: "AI brief", model: "synthetic" } };
  a.notes = ["private"];
  a.browserId = "fixture";
  a.suggestedTags = ["探索"];
  a.categorySuggested = true;
  a.primaryVersion = true;
  a.publication = { year: 2000, note: "private" };
  a.abstract = "summary";
  const readings = join(root, a.libraryId, a.paperId, "readings", hash);
  await mkdir(join(readings, "history", hash), { recursive: true });
  await writeFile(join(readings, "history", hash, "analysis.md"), "private");
  await writeFile(join(readings, "raw.md"), "private");
  await writeFile(join(readings, "analysis.md"), "first");
  await writeFile(join(readings, "overview.md"), "   \n");
  const catalog = { papers: [{ id, hashes: [hash], aliases: [] }], copies,
    duplicates: [{ kind: "exact", key: hash, ids: [id], copies:copies.map(({libraryId,paperId,hash})=>({libraryId,paperId,hash})) }], issues: [], mirrors: [] };
  const first = await buildIndex(root, catalog);
  assert.equal(first.versions, 1);
  assert.deepEqual(first.sourceCounts, { abstract: 1, analysis: 1, digest:1, guide: 1, pdf: 2, value: 1 });
  assert.equal(first.issues, 0);
  const scoped = {library:a.libraryId};
  assert.equal((await queryIndex("list",scoped,root)).items[0].titleZh,a.titleZh);
  assert.deepEqual((await queryIndex("paper",{...scoped,id},root)).items[0].titleAliases,a.titleAliases);
  for(const q of [a.titleZh,"001_task"]) {
    const {items}=await queryIndex("search",{...scoped,q},root);
    assert.equal(items.length,1);
    assert.equal(items[0].source,"metadata");
    assert.equal(items[0].titleZh,a.titleZh);
    assert.deepEqual(items[0].titleAliases,a.titleAliases);
    assert.equal((await queryIndex("cards",{...scoped,q},root)).items[0].titleZh,a.titleZh);
    assert.equal((await queryIndex("search",{library:copies[1].libraryId,q},root)).total,0);
  }
  const digest=await queryIndex("read",{library:a.libraryId,id,hash,source:"digest"},root);
  assert.equal(digest.items[0].text,"AI digest");
  assert.equal(digest.items[0].sourceProfile,"L1 导读增强");
  assert.equal((await queryIndex("stats",{library:a.libraryId},root)).analysisProfiles["L1 导读增强"],1);
  const legacy=await queryIndex("read",{library:a.libraryId,id,hash,source:"analysis"},root);
  assert.equal(legacy.items[0].sourceProfile,"legacy");
  const initial = await currentIndex(root);
  const read = name => readFile(join(initial.dir, name + ".jsonl"), "utf8");
  for (const file of ["papers", "copies", "documents", "issues", "duplicates"]) {
    const data = await read(file);
    assert.ok(!data.includes("private"));
    data.split("\n").filter(Boolean).forEach(line => JSON.parse(line));
  }
  for (const name of ["papers", "copies", "documents"]) {
    const row = JSON.parse((await read(name)).split("\n")[0]);
    const ref = row.copies?.[0] || row;
    assert.equal(ref.browserId, "fixture");
    assert.equal(ref.primaryVersion, 1);
    assert.equal(ref.categorySuggested, 1);
    assert.deepEqual(ref.suggestedTags, ["探索"]);
  }
  const db = new DatabaseSync(initial.dbPath, { readOnly: true });
  try {
    const rows = db.prepare("SELECT * FROM documents WHERE libraryId=?").all(copies[1].libraryId);
    const fallback = db.prepare("SELECT title,titleSource FROM copies WHERE libraryId=?").get(copies[1].libraryId);
    assert.equal(fallback.title, "Test");
    assert.equal(fallback.titleSource, "filename");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].locator, "2");
    assert.match(rows[0].text, /Recovery test/);
    assert.equal(db.prepare("SELECT count(*) AS n FROM pdf_pages").get().n, 1);
    assert.deepEqual(JSON.parse(db.prepare("SELECT value FROM meta WHERE key='stats'").get().value), first);
  } finally { db.close(); }

  await assert.rejects(buildIndex(root, { ...catalog, copies: [{ ...a, path: "../other.pdf" }] }));
  assert.deepEqual(await currentIndex(root), initial);
  await writeFile(join(readings, "analysis.md"), "edited");
  const next = await buildIndex(root, catalog);
  assert.equal(next.reusedPDFs, 1);
  assert.equal(next.documents, first.documents);
  const latest = await currentIndex(root);
  assert.notEqual(latest.dir, initial.dir);
  assert.match(await readFile(join(latest.dir, "documents.jsonl"), "utf8"), /"edited"/);
  assert.match(await read("documents"), /"first"/);
  await buildIndex(root, catalog);
  await assert.rejects(stat(initial.dir), { code: "ENOENT" });
  assert.ok((await stat(latest.dir)).isDirectory());
  pdf.addPage().drawText("New evidence.");
  const edition=await pdf.save();
  const hash2=createHash("sha256").update(edition).digest("hex");
  const sample={...copies[0],paperId:randomUUID(),hash:hash2,id:"rd-"+hash2,title:"Second",guides:[]};
  sample.path=[sample.libraryId,sample.paperId,"Second -- "+hash2+".pdf"].join("/");
  await mkdir(join(root,sample.libraryId,sample.paperId));
  await writeFile(join(root,sample.path),edition);
  const other={...catalog,copies:[...catalog.copies,sample],papers:[...catalog.papers,{id:sample.id,hashes:[hash2]}]};
  await buildIndex(root,other);
  const related=await queryIndex("related",{library:a.libraryId,hash},root);
  assert.equal(related.total,1);
  assert.equal(related.items[0].type,"similarity");
  assert.ok(related.items[0].reasons.length);
  const hashes=hash2+","+hash;
  const compare=await queryIndex("compare",{library:a.libraryId,hashes},root);
  assert.equal(compare.items[0].title,"Second");
  assert.match(compare.markdown,/Second/);
  await assert.rejects(queryIndex("compare",{library:copies[1].libraryId,hashes},root));
  await assert.rejects(queryIndex("compare",{library:a.libraryId,hashes:hash+","+hash},root));
  const old = new DatabaseSync((await currentIndex(root)).dbPath);
  try { old.exec("ALTER TABLE copies DROP COLUMN titleZh; ALTER TABLE copies DROP COLUMN titleAliases;"); }
  finally { old.close(); }
  assert.equal((await queryIndex("search",{...scoped,q:"Demo",source:"metadata"},root)).items[0].title,"Demo");
  console.log("Knowledge index OK: isolated copies, page evidence, Markdown refresh, cache reuse and atomic publication.");
} finally {
  await rm(root, { recursive: true, force: true });
}
