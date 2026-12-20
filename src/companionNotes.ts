import Papa from "papaparse";
import { digest } from "./storage";

export const companionList = "论文与笔记对照.csv";
export type Companion = {
  hash: string;
  title?: string;
  notes: { id: string; body: string }[];
};
export type CompanionPlan = {
  entries: Map<File, Companion>;
  linkCount: number;
  noteCount: number;
  omitted: number;
};
const path = (file: File) => (file.webkitRelativePath || file.name).replace(/^[^/]+\//, "");
const fingerprint = /^[a-f0-9]{64}$/;
export const hasCompanionList = (files: File[]) => files.some(f => path(f) === companionList);

export async function parseCompanions(files: File[], progress?: (done:number,total:number)=>void): Promise<CompanionPlan> {
  const byPath = new Map(files.map(file => [path(file), file]));
  if (byPath.size !== files.length) throw Error("所选文件中存在重复路径，请重新选择一个文件夹。");
  const manifest = byPath.get(companionList);
  type Row = Record<string,string>;
  const pairs: {pdf: File; md: File; row?: Row}[] = [];
  if (manifest) {
    const table = Papa.parse<Row>(await manifest.text(), {header:true, skipEmptyLines:"greedy"});
    const required = ["论文文件","笔记文件","论文SHA256","笔记SHA256"];
    if (table.errors.length || !table.data.length || required.some(k => !table.meta.fields?.includes(k)))
      throw Error("论文与笔记对照表无法读取。请检查表头和 UTF-8 编码。");
    for (const row of table.data) {
      const pdf = byPath.get(row.论文文件), md = byPath.get(row.笔记文件);
      if (!pdf || !/\.pdf$/i.test(pdf.name)) throw Error("找不到对照表中的 PDF · " + row.论文文件);
      if (!md || !/\.md$/i.test(md.name)) throw Error("找不到对照表中的笔记 · " + row.笔记文件);
      if (!fingerprint.test(row.论文SHA256) || !fingerprint.test(row.笔记SHA256))
        throw Error("对照表中的 SHA-256 格式错误 · " + row.论文文件);
      pairs.push({pdf,md,row});
    }
  } else {
    // Only accept an exact sibling match. Never pair by order or a similar title.
    for (const [name,pdf] of byPath) {
      if (!/\.pdf$/i.test(name)) continue;
      const stem = name.slice(0,-4);
      const md = byPath.get(stem+".md") ?? byPath.get(stem+".MD");
      if (md) pairs.push({pdf,md});
    }
  }
  if (!pairs.length) throw Error("没有找到配套笔记。请选择含对照表的根文件夹，或把同名 PDF 和 .md 放在一起。");

  const entries = new Map<File,Companion>();
  const texts = new Map<File,{hash:string;body:string}>();
  let linkCount = 0;
  for (const {pdf,md,row} of pairs) {
    progress?.(linkCount,pairs.length);
    let entry = entries.get(pdf);
    if (!entry) {
      entry = {hash:await digest(pdf),title:row?.论文标题?.trim(),notes:[]};
      entries.set(pdf,entry);
    }
    let text = texts.get(md);
    if (!text) {
      const bytes = await md.arrayBuffer();
      let body = new TextDecoder("utf-8",{fatal:true}).decode(bytes).trim();
      if (manifest) body = body.replace(/\s+---\s+\[返回目录\]\(\.\/00-目录\.md\)\s*$/, "");
      if (!body) throw Error("笔记内容为空 · " + md.name);
      text = {hash:await digest(bytes),body};
      texts.set(md,text);
    }
    if (row && row.论文SHA256 !== entry.hash) throw Error("PDF 与对照表指纹不符 · " + pdf.name);
    if (row && row.笔记SHA256 !== text.hash) throw Error("笔记与对照表指纹不符 · " + md.name);
    // This id survives edits to the imported copy, merges and backup restores.
    const id = "md-" + entry.hash + "-" + text.hash;
    if (!entry.notes.some(note => note.id === id)) {
      entry.notes.push({id,body:text.body});
      linkCount++;
    }
  }
  return {entries,linkCount,noteCount:texts.size,
    omitted:files.filter(f=>/\.pdf$/i.test(f.name)).length-entries.size};
}
