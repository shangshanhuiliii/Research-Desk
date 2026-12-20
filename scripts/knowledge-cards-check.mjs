import assert from "node:assert/strict";
import { makeCard } from "./knowledge-cards.mjs";

const guide={source:"guide",locator:"https://example.org/guide",text:"📌 研究背景\n如何让智能体更准确地选择目标？\n🧠 核心思路\n通过多次采样过滤异常点击位置。\n📊 实验结果\n在同等预算下，准确率提高了 2 个百分点。"};
const analysis={source:"analysis",locator:"analysis.md",text:"### 研究定位\n已有模型容易误选重名菜单。\n### 技术方法\n采用跨步骤的状态约束来排除不可行选项。\n### 证据边界\n无法推断对未见应用也同样有效。\n### 潜在研究机会\n以下是实验提案，尚待查新。\n#### 改为跨应用时能否保留收益？\n### 分类建议\n核心问题：切换应用后如何防止重复操作？\n技术机制：检测状态变化、重用路径\n研究环境：移动端"};
const fields=makeCard({},[guide,analysis]).fields;
assert.equal(fields.problem.source,"analysis");
assert.equal(fields.results.source,"guide");
assert.equal(fields.results.locator,guide.locator);
assert.match(fields.limitations.text,/无法推断/);
assert.match(fields.opportunity.text,/跨应用/);
assert.equal(makeCard({},[guide]).fields.method.source,"guide");
assert.deepEqual(makeCard({},[{source:"raw",text:"How to do it?"}]).fields,{});
console.log("Knowledge cards OK: guide, explicit metadata, mixed sources, limitations and missing materials.");
