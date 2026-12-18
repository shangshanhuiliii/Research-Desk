import assert from "node:assert/strict";
import { evidenceChecks } from "../src/evidenceChecks.mjs";

const check = (analysis, overview="", pages=[]) => evidenceChecks({analysis,overview},pages);
const findings = check(
  "结果\n\n真正落后于该 1.5B 对照的是 A：表 2 所列为 52.5% 对 49.0%，这里它也领先。对这款 1.5B 模型在三项上均领先。[表 2](#page=2)",
  "[表 2](#page=2) 方法 P 对 1.5B 的模型 S 在三项中赢了两项。",
  ["", "Table 2"]
);
assert.deepEqual(findings.map(f=>[f.kind,f.part,f.line,f.page]),[
  ["baseline","analysis",3,2], ["baseline","analysis",3,2]
]);
assert.equal(check("对 8B 在三项上均领先。","对 3B 在三项中赢了两项。").length,0);
assert.equal(check("表 2 对 Base 在三项上均领先。","表 1 对 Base 在三项中赢了两项。").length,0);

assert.deepEqual(check([
  "$(9-12)/40=-7.50$ 个百分点", "$7/25=18\\%$", "正确率从 15.0% → 25.0%，提升 6 个百分点",
  "12.3% - 5.1% = 22 个百分点"
].join("\n")).map(f=>[f.kind,f.line]),[["unit",1],["number",2],["number",3],["number",4]]);
assert.equal(check("50.0% → 60.0%，下降 10 个百分点")[0]?.kind,"number");
assert.equal(check("$6/25=24$ 和 $3/25=12$ 个百分点").length,2);
assert.deepEqual(check([
  "$100\\times(9-12)/40\\approx-7.50$ 个百分点",
  "$\\frac{2}{3}\\approx66.7\\%$ 与 $24.63/36.40≈67.65\\%$",
  "两组等权平均为 17.5/2=8.75 个百分点。约从 21% → 39%（+18.4 个百分点）。",
  "`1/4=51%`", "~~~", "1/4=51%", "~~~",
].join("\n")),[]);

const overview="准确率由 33.3% 升至 64.3%。[表格](#page=1)";
assert.deepEqual(check("",overview,["33 . 3   0.643"]),[]);
assert.deepEqual(check("",overview,["表格不可提取"]),[]);
assert.equal(check("",overview,["33 . 3   42.0"])[0]?.kind,"number");
console.log("PASS: local evidence review for win counts, direction, units, arithmetic, PDF scores and rounding");
