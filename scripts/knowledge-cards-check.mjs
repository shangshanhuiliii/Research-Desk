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
const scoreCard=text=>makeCard({},[{source:"overview",locator:"overview.md",text}]).fields.results;
assert.match(scoreCard("在独立留出集上，F1 从 12.34 升到 19.06。").text,/19\.06/);
assert.match(scoreCard("分析组的平均得分从 13.5 降至 12.5。").text,/降至/);
assert.equal(scoreCard("本轮把批次从 10 提高到 80，并将参数写入配置。"),undefined);
console.log("Knowledge cards OK: guide, explicit metadata, mixed sources, limitations and missing materials.");

// Repeat copies are distinct evidence owners but share one similarity edge.
{
  const {DatabaseSync}=await import("node:sqlite");
  const {indexRelations,comparePapers}=await import("./knowledge-relations.mjs");
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("CREATE TABLE cards(libraryId,paperId,hash,json);CREATE TABLE evidence(libraryId,paperId,hash,kind,json);CREATE TABLE relations(libraryId,src,dest,score,json,UNIQUE(libraryId,src,dest))");
    for(const [paperId,hash] of [["p1","A"],["p2","A"],["p3","B"]]){
      const card={id:hash,hash,paperId,title:paperId,tags:["shared"],suggestedTags:[],fields:{}};
      db.prepare("INSERT INTO cards VALUES(?,?,?,?)").run("lib",paperId,hash,JSON.stringify(card));
    }
    assert.equal(indexRelations(db),2);
    const row=JSON.parse(db.prepare("SELECT json FROM relations WHERE src='B'").get().json);
    assert.deepEqual(row.paperIds,["p1","p2"]);
    assert.throws(()=>comparePapers(db,"lib",["A","B"],1),{status:409});
    const report=comparePapers(db,"lib",["A","B"],1,["p2","p3"]);
    assert.equal(report.items[0].paperId,"p2");
    assert.match(report.markdown,/副本 p2/);
  }finally{db.close();}
}
