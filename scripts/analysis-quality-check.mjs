import assert from "node:assert/strict";
import { checkAnalysis } from "../src/analysisQuality.mjs";

const pages = "A Study of Reading Errors in PDF Docu-\nments\nExample Authors\nAbstract ...";
const source = { title:"本地译名.pdf", firstPage:pages, requireTitle:true };
const draft = (analysis, overview="概览") => "## 论文概览\n"+overview+"\n## 论文解析\n"+analysis;
const withTitle = title => "论文原题："+title+"\n"+draft("正文");

// Neither Markdown headings nor a long response prove the file was read.
for (const text of [
  "我这边只收到了 [attachment application/pdf]。"+draft("正文"),
  "无法读取 PDF：缺少附件",
  "I cannot access the attached PDF.",
  draft("无法读取。\n### 图表解读\n无法读取。\n### 分类建议\n主类："),
  draft("### 图表解读\n### 潜在研究机会\n### 分类建议\n主类：\n研究主题："),
  draft("请提供原文。","只收到一个 PDF 附件占位符。"),
]) assert.equal(checkAnalysis(text,source)?.code,"unreadable");
assert.equal(checkAnalysis("## 论文解析\n缺少概览",source)?.code,"structure");

for (const text of [
  draft("正文"), withTitle(""), withTitle("《待填写》"),
  withTitle("A Survey of Robot Manipulation and Physical Control"),
]) assert.equal(checkAnalysis(text,source)?.code,"identity");
const old = draft("### 论文身份\n题名 *A Survey of Robot Manipulation and Physical Control*，作者测试");
assert.equal(checkAnalysis(old,{firstPage:pages})?.code,"identity");
assert.equal(checkAnalysis(withTitle("A Study of Reading Errors in PDF Documents"),source),null);
assert.equal(checkAnalysis(withTitle("PDF 文档阅读错误研究"),source),null);
assert.equal(checkAnalysis(withTitle("A Study of Reading Errors in PDF Documents").replaceAll("\n","\r\n"),source),null);
assert.equal(checkAnalysis("未按结构回答",source)?.code,"structure");
assert.equal(checkAnalysis(draft("正文")),null);
assert.equal(checkAnalysis(draft("图 2 无法读取。","论文考察如何使用 PDF。")),null);
assert.equal(checkAnalysis(draft("图 2 无法读取，PDF 中的数据可见表 3。","在无法读取闭源应用内部状态时核对结果。")),null);
console.log("OK: PDF attachment, placeholder draft, title mismatch, missing title, legacy drafts and partial evidence");
