import {auditReading,repairMarkup} from "../src/readingAudit.mjs";
import { abstractPage, extractAbstract, inspectAbstract } from "../src/abstractQuality.mjs";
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
for(const ending of ["\n","\r\n\r\n"]) {
  const wrapped=withTitle(ending+"**A Study of Reading Errors in PDF Documents**");
  assert.equal(checkAnalysis(wrapped,source),null);
  assert.equal(checkAnalysis(withTitle(ending+"A Survey of Robot Manipulation and Physical Control"),source)?.code,"identity");
  assert.equal(checkAnalysis(withTitle(ending+"## 论文概览"),source)?.code,"identity");
  assert.equal(checkAnalysis(withTitle(ending+"《待补充》"),source)?.code,"identity");
}
assert.equal(checkAnalysis(withTitle("A Study of Reading Errors in PDF Documents").replaceAll("\n","\r\n"),source),null);
assert.equal(checkAnalysis("未按结构回答",source)?.code,"structure");
assert.equal(checkAnalysis(draft("正文")),null);
assert.equal(checkAnalysis(draft("图 2 无法读取。","论文考察如何使用 PDF。")),null);
assert.equal(checkAnalysis(draft("图 2 无法读取，PDF 中的数据可见表 3。","在无法读取闭源应用内部状态时核对结果。")),null);
console.log("OK: PDF attachment, placeholder draft, title mismatch, missing title, legacy drafts and partial evidence");

// A wrapped word crosses two columns with author notes in between.
// The original and the independently stored translation must stay separate.
{
  const line = (str, x, y, height = 10) =>
    ({ str, height, hasEOL: true, transform: [height, 0, 0, height, x, y] });
  const front = abstractPage([
    line("A BSTRACT", 65, 165),
    line("A simple exam-", 65, 150),
    line("* Equal contribution.", 65, 127, 8),
    line("ple covers", 300, 670),
    line("7 representative agents.", 300, 658),
    line("1 I NTRODUCTION", 300, 635, 12),
    line("Body text.", 300, 622),
  ]);

  // A page can continue below a running header or a full-width chart.
  const open = "A study of notes\nAbstract\nWe trained with examples from a single\npage: they include text,";
  const end = " and images from a second source.";
  assert.equal(extractAbstract([open,"A study of notes\nand images from a second source.\nV Keywords: demo"]),
    "We trained with examples from a single page: they include text," + end);
  assert.equal(extractAbstract([open,"scores\nFigure 2. A chart.\n\nUI pairs and text.\n1. Introduction"]),
    "We trained with examples from a single page: they include text, UI pairs and text.");
  assert.equal(extractAbstract([open,"A study of notes\nand some other prose."]), "");
  const metric = "Abstract\nThe final improvement was 20% 1";
  assert.equal(extractAbstract([metric]), "");
  assert.equal(extractAbstract([metric + "\n1. Introduction"]), "The final improvement was 20%");

  // An unlabelled summary needs title and author layout plus an end cue.
  const prose = [
    "We investigate which local files help users recover the state of an interrupted task.",
    "Our first study follows an academic editing task and measures the number of edits.",
    "Our second study repeats the same procedure in a different setting with new users.",
    "We compare both cases against a simple procedure that always starts from scratch.",
    "The strongest method helps users return to their previous place with fewer edits.",
  ];
  const content = [
    line("Document recovery", 55, 740, 18), line("Jane Smith", 55, 714),
    line("Fig. 1. Example application.", 55, 580),
    ...prose.map((s,i) => line(s,55,552-i*12)),
  ];
  const contact = line("# Contact: name@example.org", 55, 480);
  assert.equal(extractAbstract([abstractPage([...content, contact])]), prose.join(" "));
  assert.equal(extractAbstract([abstractPage(content)]), "");
  assert.equal(extractAbstract([abstractPage([...content.slice(2), contact])]), "");
  const translation = "## 摘要中译 · AI 翻译\r\n\r\n保留原样。\r\n";
  const broken = "## 作者摘要\n\n- Software -> Evaluation\n\n" + translation;
  const fixed = inspectAbstract(broken, [front]);
  assert.equal(fixed.markdown, "## 作者摘要\n\nA simple example covers 7 representative agents.\n\n" + translation);
  assert.equal(inspectAbstract(fixed.markdown, [front]).issue, "");
  assert.equal(inspectAbstract("个人笔记\n" + broken, [front]).replacement, "");
  assert.equal(inspectAbstract(translation, ["Unlabelled ordinary text, no abstract."]).replacement, "");
}

{
  const analysis='[原页](#page=1 "crossline") [异页](#page=1 "other page") [越界](#page=9) 另见 '+String.fromCharCode(96)+'[示例](#page=9)'+String.fromCharCode(96);
  const docs={overview:"概览",analysis,abstract:"",raw:"## 论文概览\n概览\n## 论文解析\n"+analysis};
  const a=auditReading(docs,["cross-\nline","other page"]);
  assert.equal(a.links,3);
  assert.equal(a.matched,1);
  assert.deepEqual(a.refs.map(r=>r.other),[[2],[]]);
  assert.deepEqual(a.format,[]);
  const bad='$$a=1\n+b$$\n\n[页](#page=1 "words)';
  const fixed=repairMarkup(bad);
  assert.equal(fixed,'$$\na=1\n+b\n$$\n\n[页](#page=1 "words")');
  assert.equal(repairMarkup(fixed),fixed);
}

// Identical page labels can hide a split equation; dotted labels must not
// match unrelated integer markers. Image-only text remains unverified.
{
  const text='[公式 3–4 · 第 2 页](#page=2) [式 (3.2)](#page=2) [图 2](#page=2 "in the diagram")';
  const a=auditReading({abstract:"",overview:"概览",analysis:text,raw:draft(text)},["A (3)\n","B (4)\n"]);
  assert.deepEqual(a.findings.map(r=>[r.kind,r.page,r.other]),[["location",2,[1]]]);
  assert.match(a.refs[0].why,/图内文字/);
  assert.equal(a.matched,0);
  const cross='[第 2 页](#page=2 "alpha bravo")';
  const b=auditReading({abstract:"",overview:"概览",analysis:cross,raw:draft(cross)},["alpha\n1","Heading\nbravo"]);
  assert.match(b.refs[0].why,/跨页/);
  assert.deepEqual(b.refs[0].other,[1]);
}
