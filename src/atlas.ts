import Papa from "papaparse";
import { emptyWorkspace, type AtlasPath, type Paper } from "./model";
import { digest, addRestoredLibrary, modifyLibrary, listWorkspaces, readLibrary, switchWorkspace, verifyAndStoreFile } from "./storage";
import { diskPaperId, writeLocalPdf } from "./localFiles";
import { readReading, writeReading, type ReadingDocs } from "./readingFiles";
import { uniqueLabels } from "./organization";

type Row = Record<string, string>;
type Progress = (done: number, total: number, label: string) => void;
type Edition = { row: Row; file: File; analysis: string; raw?: string };
type Source = { row: Row; versions: Edition[] };
export type AtlasPreview = {
  records: Source[]; bytes: number; count: number; fingerprint: string;
  paths?: AtlasPath[]; questions: Row[]; osu: Row[]; existing?: string; resume: boolean;
};

// The original Atlas stores curated research paths as literal rows in its JS.
// Match only the known data fields. Never execute the selected directory's scripts.
export function readAtlasPaths(text:string): AtlasPath[] {
  const section = text.split(/const\s+paths\s*=\s*\[/)[1]?.split(/^\s*\];/m)[0] ?? "";
  const paths: AtlasPath[] = [];
  for (const line of section.split(/\r?\n/)) {
    const m = /^\s*\['([^']+)','([^']+)',\[([\d, ]+)\],'([^']*)','([^']*)','([^']*)'\],?\s*$/.exec(line);
    if (m) paths.push({title:m[1], label:m[2], ids:m[3].split(",").map(id=>id.trim().padStart(3,"0")),
      why:m[4], how:m[5], check:m[6]});
  }
  return paths;
}

function csv(text: string, cols: string[]) {
  const result = Papa.parse<Row>(text, { header: true, skipEmptyLines: "greedy" });
  if (!result.data.length || result.errors.length || cols.some(k => !result.meta.fields?.includes(k)))
    throw new Error("请使用 GUI Atlas 原始 CSV。必要列为 " + cols.join("、"));
  const ids = result.data.map(row => row.编号);
  if (new Set(ids).size !== ids.length || ids.includes("")) throw new Error("CSV 编号缺失或重复。");
  return result.data;
}

function parseOsu(text: string): Row[] {
  const data = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error("OSU 题录格式无效。");
  return data.map(entry => {
    if (typeof entry?.title !== "string" || typeof entry.link !== "string")
      throw new Error("OSU 题录缺少题名或链接。");
    return Object.fromEntries(Object.entries(entry).map(([k, v]) =>
      [k, Array.isArray(v) ? v.join(" · ") : String(v ?? "")]));
  });
}

function handbook(row: Row) {
  const fields = ["问题", "背景解读", "方法", "创新点解读", "实验条件", "作者结果或注明的复算",
    "局限与解释", "实验设想（待验证）", "原文定位", "核读范围", "手册页码"];
  const link = /^https?:\/\/\S+$/.test(row.原文入口) ? "[原文入口](" + row.原文入口 + ")" : "";
  return ["# GUI Atlas 手册 · " + row.编号 + " " + row.简称,
    [row.主类, row.细分方向, row.环境, row.本地版本, link].filter(Boolean).join(" · "),
    ...fields.filter(k => row[k]).map(k => "## " + k + "\n\n" + row[k]),
  ].join("\n\n");
}

type Claim = { id: string; text: string; page: number; quote: string; location: string; verdict: string; comment: string };
function cite(page: number, quote?: string) {
  const title = quote ? ' "' + quote.replace(/["\r\n]/g," ") + '"' : "";
  return "[第 " + page + " 页](#page=" + page + title + ")";
}

async function analysisFor(files: Map<string,File>, row: Row) {
  const direct = "output/direct/" + row.编号 + "/";
  const review = "output/readings/" + row.编号 + "/";
  async function json(path: string) {
    const file = files.get(path);
    if (file) return JSON.parse(await file.text());
  }
  const md = files.get(direct + "精读.md");
  const report = await json(review + "result.json");
  let analysis = "", raw: string | undefined;
  if (md) {
    const request = await json(direct + "request.json");
    if (request?.sha256 !== row.SHA256) throw new Error(row.编号 + " 的精读稿与附件指纹不符。");
    const parsed = await json(direct + "result.json");
    const items: Claim[] = parsed?.sections?.flatMap((s: {items: Claim[]}) => s.items) ?? [];
    raw = await md.text();
    // Table captions can link the same page as a nearby claim. Only the
    // labelled claim paragraphs follow the original item order.
    let index = 0;
    analysis = raw.replace(/\[本地论文\]\([^)]+\) · \[在 GUI Atlas 中阅读\]\([^)]+\)/, "GUI Atlas 原始 PDF 直读")
      .split(/\r?\n\r?\n/).map(block => block.replace(/\[第 (\d+) 页\]\([^)]+\.pdf#page=\d+\)/g, (_, n) => {
        const item = block.startsWith("**") ? items[index++] : undefined;
        return cite(+n, item?.page === +n ? item.quote : undefined);
      })).join("\n\n");
  }
  if (report) {
    if (report.source?.sha256 !== row.SHA256 || !Array.isArray(report.claims))
      throw new Error(row.编号 + " 的双模型复核与附件指纹不符。");
    const edits = (await json(review + "edits.json"))?.display ?? {};
    const body = report.claims.map((c: Claim) => [
      "### " + c.id + " · " + (c.verdict === "supported" ? "原稿获支持" : "待人工核查"),
      edits[c.id] || c.text,
      cite(c.page, c.quote) + " · " + c.location,
      edits[c.id] ? "**原稿**　" + c.text : "",
      "**复核意见**　" + c.comment,
    ].filter(Boolean).join("\n\n"));
    analysis += ["", "## GUI Atlas 双模型复核", "复核意见针对原稿，后续校注另列。", ...body,
      ...(report.omissions?.length ? ["### 复核模型提示的遗漏", ...report.omissions] : []),
    ].join("\n\n");
  }
  return { analysis, raw };
}

const key = (fingerprint:string) => "ydt-atlas-pending-" + fingerprint;
async function imported(fingerprint: string) {
  for (const {id} of await listWorkspaces()) {
    const {atlas} = await readLibrary(id);
    if (atlas?.complete && atlas.fingerprint === fingerprint) return id;
  }
}

export async function previewAtlas(input: Iterable<File>, progress: Progress): Promise<AtlasPreview> {
  // Only open files named in the catalog and its reading records. No network
  // or arbitrary paths from the CSV are passed to the local filesystem API.
  const files = new Map<string,File>();
  for (const file of input) {
    const path = file.webkitRelativePath.split("/").slice(1).join("/");
    if (path==="assets/content.js" || /^(?:catalog|output\/(?:pdf|direct|readings))\//.test(path)) files.set(path,file);
  }
  async function text(name: string) {
    const f = files.get("catalog/" + name);
    if (!f) throw new Error("找不到 catalog/" + name + "。请选择含有 catalog 和 output 的 GUI Atlas 根目录。");
    return f.text();
  }
  const rows = csv(await text("文献总表.csv"), ["编号","题名","本地PDF","SHA256","主类","细分方向","环境","OSU关键词"]);
  const checks = csv(await text("PDF校验清单.csv"), ["编号","本地路径","SHA256","页数","字节"]);
  const questions = csv(await text("研究选题.csv"), ["编号","研究问题","论文1","论文2"]);
  const supplement = files.get("assets/content.js");
  const paths = supplement && readAtlasPaths(await supplement.text());
  const osu = parseOsu(await text("osu.json"));
  const byPath = new Map(checks.map(r=>[r.本地路径,r]));
  const seen = new Set<string>();
  const records: Source[] = [];
  let bytes = 0;
  for (const row of rows) {
    const versions: Edition[] = [];
    for (const path of [row.本地PDF, row.另存关联稿].filter(Boolean)) {
      const item = byPath.get(path);
      if (!item || !/^output\/pdf\/.+\.pdf$/i.test(path) || !/^\d{3}[a-z]?$/.test(item.编号) ||
          !/^[a-f0-9]{64}$/.test(item.SHA256) || !Number.isSafeInteger(+item.页数) || +item.页数 < 1 ||
          seen.has(item.SHA256) || (!versions.length && (item.编号 !== row.编号 || item.SHA256 !== row.SHA256)))
        throw new Error("文献 " + row.编号 + " 的附件清单不完整或指纹重复。");
      const file = files.get(path);
      progress(seen.size, checks.length, "核对附件 " + item.编号);
      if (!file || file.size !== +item.字节 || await digest(file) !== item.SHA256)
        throw new Error(item.编号 + " 缺失或内容已改变，请检查 " + path);
      versions.push({row:item, file, ...await analysisFor(files,item)});
      seen.add(item.SHA256);
      bytes += file.size;
    }
    if (!versions.length) throw new Error("文献 " + row.编号 + " 缺少主文件。");
    records.push({row,versions});
  }
  if (seen.size !== checks.length) throw new Error("附件清单存在未关联版本，请检查文献总表。");
  const fingerprint = await digest(new Blob([[...seen].sort().join("\n")]));
  progress(seen.size,checks.length,"校验完成");
  return {records, bytes, count: seen.size, fingerprint, questions, osu, paths,
    existing: await imported(fingerprint), resume: !!localStorage.getItem(key(fingerprint))};
}

export async function importAtlas(source: AtlasPreview, progress: Progress) {
  const {fingerprint,records,questions,osu,count} = source;
  return navigator.locks.request(key(fingerprint), async () => {
    const existing = await imported(fingerprint);
    if (existing) {
      if (source.paths?.length) await modifyLibrary(existing, draft=>{
        if (draft.atlas && !draft.atlas.paths?.length) draft.atlas.paths=source.paths;
      });
      await switchWorkspace(existing);
      return existing;
    }
    // A failed import has no published workspace. Reuse its staging ID and
    // deterministic paper IDs so a retry can keep already verified files.
    const token = key(fingerprint);
    const prior = localStorage.getItem(token);
    const id = prior && !(await listWorkspaces()).some(entry=>entry.id === prior) ? prior : crypto.randomUUID();
    localStorage.setItem(token, id);
    const workspace = emptyWorkspace();
    workspace.atlas = {fingerprint,questions,osu,paths:source.paths,complete:true};
    let done = 0;
    for (const {row,versions} of records) {
      const paper: Paper = {
        id:"atlas-"+row.编号, title:row.题名, authors:row["归档作者（部分仅第一作者等）"] || "",
        year:row.日期?.slice(0,4) || "", abstract:"", category:row.主类, atlas:row,
        tags:uniqueLabels([row.细分方向,...row.环境.split("/"),...row.OSU关键词.split("|")]),
        status:"待读",inbox:false,favorite:false,added:Date.now(),files:[],
      };
      const pid = await diskPaperId(paper.id);
      for (const {row:doc,file,analysis,raw} of versions) {
        const hash = doc.SHA256;
        progress(done,count,"保存附件 " + doc.编号);
        try {
          await verifyAndStoreFile(id,hash,file);
          await writeLocalPdf(id,pid,hash,file.name,file);
          const overview = paper.files.length ? "GUI Atlas 关联稿 · " + doc.编号 + " · " + doc.本地版本 +
            "\n\n同组论文的正式版本关系待核，原手册解读保留在主附件。": handbook(row);
          let docs: ReadingDocs = await readReading(id,paper.id,hash);
          if (docs.offline) throw new Error("请启动本机研读台服务后继续。");
          if (!docs.revision) docs = await writeReading(id,paper.id,hash,{ ...docs, overview,analysis,raw });
          (paper.readings??={})[hash] = {analysis:docs.analysis,abstract:docs.abstract,overview:docs.overview,revision:docs.revision};
          paper.files.push(hash);
          workspace.files[hash] = {hash,name:file.name,pages:+doc.页数,texts:[],indexing:"pending"};
        } catch (e) {
          throw new Error("附件 " + doc.编号 + " 导入中断。" + (e as Error).message + " 请修复后重试，已写入的文件会保留。");
        }
        done++;
      }
      workspace.papers.push(paper);
    }
    await addRestoredLibrary(id,workspace,"GUI Agent · Atlas");
    localStorage.removeItem(token);
    progress(done,count,"导入完成");
    return id;
  });
}

