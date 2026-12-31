// The catalog supplies verified identities. Keep one searchable text per PDF page,
// with the library-specific projection in documents and no shared personal notes.
import { indexRelations } from "./knowledge-relations.mjs";
import { extractEvidence } from "./knowledge-evidence.mjs";
import { makeCard } from "./knowledge-cards.mjs";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pdfProfile, profileLabel } from "../src/analysisProfiles.mjs";
import { labelLines, directionKey, seedDirections, validDirection } from "../src/directionRules.mjs";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

import { atomicJson, ensureDir, info as stat, isPaper, jsonFile, sha, uuid } from "./knowledge-catalog.mjs";

const json = JSON.stringify;
const tables = ["papers", "copies", "documents", "cards", "evidence", "relations", "duplicates", "issues"];
const indexFiles = ["knowledge.sqlite", "knowledge.sqlite-journal", "stats.json", ...tables.map(t => t + ".jsonl")];

async function directory(path, create = false) {
  if (create) {
    await ensureDir(path);
    return true;
  }
  const info = await stat(path);
  if (info && !info.isDirectory()) throw Error("知识索引只支持普通目录。");
  return !!info;
}

async function indexRoot(root, create) {
  let dir = root;
  for (const segment of ["", ".knowledge", "index"]) {
    dir = join(dir, segment);
    if (!await directory(dir, create)) return;
  }
  return dir;
}

async function pointer(base) {
  const file = join(base, "current.json");
  const data = await jsonFile(file, 1024);
  if (!data) return {};
  const { current, previous } = data;
  if (typeof current !== "string" || !uuid.test(current) ||
      (previous != null && (typeof previous !== "string" || !uuid.test(previous))))
    throw Error("索引版本无效。");
  return { current, previous };
}

async function locate(base, version) {
  if (!version) return null;
  const dir = join(base, version);
  const dbPath = join(dir, "knowledge.sqlite");
  if (!await directory(dir) || !(await stat(dbPath))?.isFile()) return null;
  return { dir, dbPath };
}

export async function currentIndex(root) {
  const base = await indexRoot(root, false);
  return base ? locate(base, (await pointer(base)).current) : null;
}

// Never recurse into a user-created directory or traverse a directory link.
async function discard(dir) {
  if (!await directory(dir)) return;
  for (const file of indexFiles) {
    await unlink(join(dir, file)).catch(error => { if (error.code !== "ENOENT") throw error; });
  }
  await rmdir(dir);
}

const schema = `
  PRAGMA user_version=1;
  BEGIN;
  CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT);
  CREATE TABLE papers(id TEXT PRIMARY KEY,hashes TEXT,aliases TEXT);
  CREATE TABLE copies(id TEXT,libraryId TEXT,paperId TEXT,hash TEXT,path TEXT,
    title TEXT,authors TEXT,year TEXT,abstract TEXT,category TEXT,tags TEXT,doi TEXT,
    publication TEXT,arxiv TEXT,pages INTEGER,pdfStatus TEXT,categorySuggested INTEGER,suggestedTags TEXT,
    primaryVersion INTEGER,browserId TEXT,titleSource TEXT,metadataPatch TEXT,analysisProfile TEXT,
    titleZh TEXT,titleAliases TEXT,PRIMARY KEY(libraryId,paperId,hash));
  CREATE INDEX copies_hash ON copies(hash);
  CREATE INDEX copies_id ON copies(id);
  CREATE TABLE pdf_pages(hash TEXT,locator TEXT,text TEXT,PRIMARY KEY(hash,locator));
  CREATE TABLE materials(id TEXT,libraryId TEXT,paperId TEXT,hash TEXT,source TEXT,locator TEXT,text TEXT);
  CREATE INDEX materials_id ON materials(id,libraryId);
  CREATE INDEX materials_scope ON materials(libraryId,paperId,hash,source);
  CREATE VIEW documents AS
    SELECT * FROM materials UNION ALL
    SELECT c.id,c.libraryId,c.paperId,c.hash,'pdf',p.locator,p.text
    FROM copies c JOIN pdf_pages p ON c.hash=p.hash;
  CREATE TABLE cards(id TEXT,libraryId TEXT,paperId TEXT,hash TEXT,json TEXT,PRIMARY KEY(libraryId,paperId,hash));
  CREATE INDEX card_id ON cards(id);
  CREATE TABLE evidence(id TEXT, libraryId TEXT, paperId TEXT, hash TEXT, key TEXT PRIMARY KEY,
    kind TEXT, verification TEXT, source TEXT, json TEXT NOT NULL);
  CREATE INDEX evidence_by_copy ON evidence(libraryId,hash,paperId,kind);
  CREATE INDEX evidence_by_paper ON evidence(id,kind);
  CREATE INDEX evidence_by_kind ON evidence(kind,verification);
  CREATE TABLE relations(libraryId TEXT,fromHash TEXT,hash TEXT,score REAL,json TEXT,PRIMARY KEY(libraryId,fromHash,hash));
  CREATE TABLE duplicates(json TEXT);
  CREATE TABLE issues(json TEXT);
`;

async function extractPdf(path, hash) {
  const bytes = await readFile(path);
  if (createHash("sha256").update(bytes).digest("hex") !== hash) throw Error("建立索引时 PDF 指纹发生变化，请重建。");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    cMapUrl: fileURLToPath(new URL("../node_modules/pdfjs-dist/cmaps/", import.meta.url)),
    standardFontDataUrl: fileURLToPath(new URL("../node_modules/pdfjs-dist/standard_fonts/", import.meta.url)),
    cMapPacked: true, isEvalSupported: false, enableXfa: false, verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    const rows = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      try {
        const { items } = await page.getTextContent();
        const text = items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")
          .join("").trim().replaceAll("\0", "");
        if (text) rows.push({ locator: String(n), text });
      } finally { page.cleanup(); }
    }
    return { rows, pages: pdf.numPages, pdfStatus: rows.length ? "ready" : "empty" };
  } catch {
    // A password or damaged PDF must not hide its catalog and Markdown evidence.
    return { rows: [], pages: 0, pdfStatus: "error" };
  } finally { await task.destroy(); }
}

function pageCache(previous) {
  if (!previous) return;
  let db;
  try {
    db = new DatabaseSync(previous.dbPath, { readOnly: true });
    db.exec("PRAGMA trusted_schema=OFF");
    if (db.prepare("PRAGMA user_version").get().user_version !== 1) return db.close();
    const metadata = db.prepare("SELECT pages,pdfStatus FROM copies WHERE hash=? AND pdfStatus='ready' LIMIT 1");
    const pages = db.prepare("SELECT locator,text FROM pdf_pages WHERE hash=?");
    return {
      get(hash) {
        const hit = metadata.get(hash);
        if (hit) return { ...hit, rows: pages.iterate(hash) };
      },
      close() { db.close(); },
    };
  } catch { db?.close(); } // Deleted, invalid or older generations can be rebuilt from scratch.
}

// Keep materialization explicit. Never spread a workspace, a raw model receipt
// or a personal annotation into the public record.
function bibliographicRecord(copy, pdf) {
  const { id, libraryId, paperId, hash, path, title, authors, year, abstract, category, tags, doi, arxiv } = copy;
  const fields = ["status", "venue", "type", "source", "second", "proof", "year", "checkedAt",
    "doi", "arxiv", "alias", "original", "inputTitle", "firstAuthor", "publishedTitle"];
  const publication = copy.publication
    ? Object.fromEntries(fields.filter(k => k in copy.publication).map(k => [k, copy.publication[k]])) : null;
  const fallback = path.split("/")[2].slice(0, -(" -- " + hash + ".pdf").length);
  return [id, libraryId, paperId, hash, path, title || fallback, authors || "", year || "", abstract || "",
    category || "", json(tags || []), doi || "", json(publication), arxiv || "", pdf.pages, pdf.pdfStatus,
    Number(!!copy.categorySuggested), json(copy.suggestedTags || []), Number(!!copy.primaryVersion), copy.browserId || "",
    title ? copy.titleSource || "catalog" : "filename",copy.metadataPatch || "",copy.analysisProfile || "",
    copy.titleZh || "",json(copy.titleAliases || [])];
}

async function indexMaterials(root, c, insert) {
  const materials=[];
  function add(source, locator, text) {
    if (!text?.trim()) return;
    insert.run(c.id, c.libraryId, c.paperId, c.hash, source, locator, text);
    materials.push({source,locator,text});
  }
  const prefix = [c.libraryId, c.paperId, "readings", c.hash];
  const present = await directory(join(root, ...prefix.slice(0, 3))) && await directory(join(root, ...prefix));
  for (const source of ["abstract", "overview", "analysis"]) {
    const locator = [...prefix, source + ".md"].join("/");
    const path = join(root, locator);
    const info = present && await stat(path);
    if (info && (!info.isFile() || info.size > 32 * 1024 * 1024)) throw Error("研读稿必须为 32 MB 以内的普通文件。");
    const text = info && new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path));
    // Until this browser library has been mirrored, expose only explicitly marked suggestions.
    // An accepted, edited or declined browser classification always takes precedence.
    if (!c.browserId && !c.category && source === "analysis" && text) {
      const labels = labelLines(text);
      const name = labels.find(([key]) => key === "主类")?.[1];
      if (validDirection(name)) {
        c.category = seedDirections.find(d => directionKey(d.name) === directionKey(name))?.name || name;
        c.categorySuggested = true;
      }
      c.suggestedTags = [...new Set(labels.filter(([k]) => k === "细分方向")
        .flatMap(([,v]) => v.split(/[、,，;；]/u)).map(s => s.trim()).filter(s => s && s.length <= 80))];
    }
    if (text && text.trim()) add(source, locator, text);
    else if (source === "abstract") add(source, c.abstractSource || "catalog", c.abstract);
  }
  if (materials.some(m=>m.source==="analysis")) {
    const file = join(root,...prefix,"profile.md");
    const marker = await stat(file);
    const id = marker?.isFile() && marker.size<=64 && (await readFile(file,"utf8")).trim();
    c.analysisProfile=pdfProfile(id) ? profileLabel(id) : "legacy";
  }
  for (const guide of c.guides || []) add("guide", guide.url, guide.text);
  for (const mode of ["classify", "value", "digest"]) add(mode, "mirror", c.briefs?.[mode]?.text);
  return materials;
}

async function populate(root, db, catalog, cache) {
  const issues = [...catalog.issues];
  const hashes = new Map();
  let reusedPDFs = 0;
  const paper = db.prepare("INSERT INTO papers VALUES(?,?,?)");
  for (const p of catalog.papers) paper.run(p.id, json(p.hashes), json(p.aliases || []));
  const page = db.prepare("INSERT INTO pdf_pages VALUES(?,?,?)");
  const copy = db.prepare("INSERT INTO copies VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const pageText = db.prepare("SELECT locator,text FROM pdf_pages WHERE hash=?");
  const evidence = db.prepare("INSERT INTO evidence VALUES(?,?,?,?,?,?,?,?,?)");
  const card = db.prepare("INSERT INTO cards VALUES(?,?,?,?,?)");
  const material = db.prepare("INSERT INTO materials VALUES(?,?,?,?,?,?,?)");
  for (const c of catalog.copies) {
    const { libraryId, paperId, hash, path } = c;
    if (!uuid.test(libraryId) || !isPaper(paperId) || !sha.test(hash) ||
        path.split("/").length !== 3 || !path.startsWith(libraryId + "/" + paperId + "/") ||
        /[\\:]/.test(path) || !path.endsWith(" -- " + hash + ".pdf"))
      throw Error("无效的附件路径。");
    const pdf = join(root, path);
    if (!await directory(join(root, libraryId)) || !await directory(join(root, libraryId, paperId))
        || !(await stat(pdf))?.isFile()) throw Error("附件路径发生变化，请重新扫描。");
    if (!hashes.has(hash)) {
      const hit = cache?.get(hash);
      if (hit) reusedPDFs++;
      const { rows, pages, pdfStatus } = hit || await extractPdf(pdf, hash);
      for (const row of rows) page.run(hash, row.locator, row.text);
      hashes.set(hash, { pages, pdfStatus });
    }
    const metadata = hashes.get(hash);
    if (metadata.pdfStatus !== "ready") issues.push({ libraryId, paperId, hash,
      reason: metadata.pdfStatus === "empty" ? "PDF 没有可提取的文字" : "PDF 文字提取失败" });
    const projected = {...c};
    const materials = await indexMaterials(root, projected, material);
    const bib = bibliographicRecord(projected, metadata);
    copy.run(...bib);
    const summary = makeCard({...projected,title:bib[5]},materials);
    card.run(c.id,libraryId,paperId,hash,json(summary));
    if (materials.length) {
      for (const row of extractEvidence(c,materials,pageText.all(hash))) {
        const entry={id:c.id,libraryId,paperId,hash,title:summary.title,analysisProfile:projected.analysisProfile,...row};
        evidence.run(c.id,libraryId,paperId,hash,row.key,row.kind,row.verification,row.source,json(entry));
      }
    }
  }
  for (const [table, records] of [["duplicates", catalog.duplicates], ["issues", issues]]) {
    const insert = db.prepare("INSERT INTO " + table + " VALUES(?)");
    for (const item of records) insert.run(json(item));
  }
  const sourceCounts = Object.fromEntries(db.prepare("SELECT source,count(*) AS n FROM documents GROUP BY source")
    .all().map(({ source, n }) => [source, n]));
  const stats = {
    generatedAt: Date.now(), papers: catalog.papers.length, versions: hashes.size,
    copies: catalog.copies.length, libraries: new Set(catalog.copies.map(c => c.libraryId)).size,
    documents: Object.values(sourceCounts).reduce((sum, n) => sum + n, 0),
    relations:indexRelations(db),
    evidence:db.prepare("SELECT count(*) AS n FROM evidence").get().n,
    cards:catalog.copies.length, sourceCounts, reusedPDFs, duplicates: catalog.duplicates.length, issues: issues.length, mirrors: catalog.mirrors,
  };
  db.prepare("INSERT INTO meta VALUES('stats',?)").run(json(stats));
  db.exec("COMMIT");
  return stats;
}

async function exportRows(dir, db) {
  const summary = db.prepare(`SELECT libraryId,paperId,hash,title,titleZh,titleAliases,titleSource,authors,year,category,tags,
    categorySuggested,suggestedTags,primaryVersion,browserId FROM copies WHERE id=?`);
  function decodeTags(row) {
    if (row.titleAliases) row.titleAliases = JSON.parse(row.titleAliases);
    if (row.tags) row.tags = JSON.parse(row.tags);
    row.suggestedTags = JSON.parse(row.suggestedTags);
    return row;
  }
  function* lines(table) {
    const query = table === "documents"
      ? `SELECT d.*,c.categorySuggested,c.suggestedTags,c.primaryVersion,c.browserId
         FROM documents d JOIN copies c USING(libraryId,paperId,hash)`
      : "SELECT * FROM " + table;
    for (const row of db.prepare(query).iterate()) {
      if (table === "papers") {
        row.hashes = JSON.parse(row.hashes);
        row.aliases = JSON.parse(row.aliases);
        row.copies = summary.all(row.id).map(decodeTags);
      } else if (table === "copies" || table === "documents") {
        decodeTags(row);
        if (table === "copies") row.publication = JSON.parse(row.publication);
      }
      yield (row.json ?? json(row)) + "\n";
    }
  }
  for (const table of tables) {
    await pipeline(lines(table), createWriteStream(join(dir, table + ".jsonl"), { flags: "wx" }));
  }
}

// The caller serializes catalog + index writes. Readers dereference current.json
// exactly once per operation and can finish against the previous generation.
export async function buildIndex(root, catalog) {
  const base = await indexRoot(root, true);
  const old = await pointer(base);
  const current = randomUUID();
  const dir = join(base, current);
  await mkdir(dir);
  let stats;
  try {
    const db = new DatabaseSync(join(dir, "knowledge.sqlite"));
    try {
      db.exec(schema);
      const cache = pageCache(await locate(base, old.current));
      try { stats = await populate(root, db, catalog, cache); }
      finally { cache?.close(); }
      await exportRows(dir, db);
      await writeFile(join(dir, "stats.json"), json(stats) + "\n", { flag: "wx" });
    } finally { db.close(); }
    await atomicJson(join(base, "current.json"), { current, previous: old.current });
  } catch (error) {
    await discard(dir).catch(() => {});
    throw error;
  }
  if (old.previous && old.previous !== old.current)
    await discard(join(base, old.previous)).catch(() => {}); // Busy readers may still have it open.
  return stats;
}
