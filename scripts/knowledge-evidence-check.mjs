import assert from "node:assert/strict";
import { extractEvidence } from "./knowledge-evidence.mjs";

const copy = { libraryId:"A", paperId:"p", hash:"a".repeat(64) };
const pages = [
  {locator:"1", text:"A small inter-\nvention in task training. Same long phrase. Same long phrase."},
  {locator:"2", text:"The task success rate improved by nine points."},
];
const analysis = [
  "### 技术方法",
  "方法：动态采样；训练方式：冻结编码器。[第 1 页](#page=1 \"A small intervention in task training\")",
  "没有验证迁移能力。[第 2 页](#page=2)",
  "### 实验结果",
  "| 方法 | 模型 | 基准 | 成功率 | 正确率 | 基线 | 条件 |",
  "| --- | --- | --- | --- | --- | --- | --- |",
  "| A | Model B | WebArena | 73.1% [表 2](#page=2 \"task success rate improved\") | 90% | SFT | 27 项 |",
  "",
  "数据集：Demo；干预：替换记忆；消融：去掉验证器；成本：10 秒。",
  "成功率从 60% 提升到 72% [第 1 页](#page=1 \"the task success rate improved\")。",
  "### 作者结论",
  "正文报告了重复短引 [第 1 页](#page=1 \"Same long phrase\")。",
  "无效的题注 [第 2 页](#page=1 \"A small intervention in task training\")。",
  "不存在的页 [第 7 页](#page=7)。",
  "### 局限性",
  "失败模式：未能回到目标页面。",
  "### 潜在研究机会",
  "#### 如何控制训练预算？",
  "核心假设：保持历史有益；复现条件：提供训练数据。",
  "~~~","### 伪造实验结果","假样例成功率为 100%。","~~~",
  "### 分类建议",
  "主类：不应索引的建议",
].join("\n");
const drafts = [
  {source:"analysis",locator:"readings/analysis.md",text:analysis},
  {source:"guide",locator:"https://example.org/",text:"📊 实验结果\n成功率为 78%。"},
  {source:"raw",locator:"raw.md",text:"### 实验结果\n私人记录"},
  {source:"note",locator:"note.md",text:"### 实验结果\n私人笔记"},
];
const rows = extractEvidence(copy,drafts,pages);
const get = snippet => rows.find(r => r.text.includes(snippet));
assert.deepEqual(new Set(rows.map(r=>r.kind)),new Set(["method","experiment","limitation","opportunity","claim"]));
assert.ok(!JSON.stringify(rows).match(/伪造|假样例|私人|不应索引/));
assert.equal(get("动态采样").verification,"matched");
assert.equal(get("动态采样").training,"冻结编码器");
assert.equal(get("没有验证").verification,"page");
const score = rows.find(r=>r.result === "73.1%");
assert.equal(score.kind, "experiment");
assert.equal(score.page,2);
assert.equal(score.verification,"matched");
assert.equal(score.method,"A");
assert.equal(score.metric,"成功率");
assert.equal(score.model,"Model B");
assert.equal(score.benchmark,"WebArena");
assert.equal(score.baseline,"SFT");
assert.equal(score.conditions,"27 项");
assert.equal(rows.find(r=>r.result==="90%").page,null);
assert.equal(get("替换记忆").dataset,"Demo");
assert.equal(get("替换记忆").cost,"10 秒");
assert.equal(get("替换记忆").ablation,"去掉验证器");
assert.equal(get("替换记忆").intervention,"替换记忆");
assert.equal(get("未能回到").failure,"未能回到目标页面");
assert.equal(get("保持历史").assumption,"保持历史有益");
assert.equal(get("保持历史").reproducibility,"提供训练数据");
assert.equal(get("提升到").result,"从 60% 提升到 72%");
for(const snippet of ["提升到","重复短引","无效的题注","不存在的页","78%"])
  assert.equal(get(snippet).verification,"unverified");
assert.equal(get("78%").source,"guide");
assert.equal(get("78%").locator,"https://example.org/");
assert.deepEqual(extractEvidence(copy,[...drafts,drafts[0]],pages),rows);
assert.deepEqual(extractEvidence(copy,drafts,[]).map(r=>r.key),rows.map(r=>r.key));
assert.notEqual(extractEvidence({...copy,libraryId:"B"},drafts,pages)[0].key,rows[0].key);
const examples = extractEvidence(copy,[{source:"analysis",locator:"test",text:[
  "发布日期为 2021-03-01。","",
  "### 方法","方法：X","",
  "### 实验结果","对照组为 Frozen，在 27 个任务上进行消融实验。","",
  "研究第一组 [表 1](#page=1 \"A small intervention\")。第二组仅提供页面 [表 2](#page=2)。","",
  "### 潜在研究机会","#### 是否缩短交互？","最小实验只改变操作顺序。","","检查样本和假设。"
].join("\n")}],pages);
assert.ok(!examples.some(x => x.text.includes("2021")));
assert.equal(examples.find(x => x.method==="X").kind,"method");
const control = examples.find(x => x.baseline);
assert.match(control.ablation,/消融实验/);
assert.match(control.conditions,/27 个任务/);
assert.equal(examples.find(x => x.text.includes("第一组")).verification,"matched");
assert.equal(examples.find(x => x.text.includes("第二组")).verification,"page");
assert.equal(examples.filter(x => x.kind==="opportunity").length,1);
console.log("Evidence OK: source scope, page/quote uniqueness, table axes, research and stable IDs.");
