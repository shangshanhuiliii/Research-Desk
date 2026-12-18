import assert from "node:assert/strict";
import { abstractTypography } from "../src/abstractTypography.mjs";

const author = "## 作者摘要\r\n\r\n";
const rest = "\r\n\r\n## 摘要中译 · AI 翻译\r\n保留 1 . 2 和 https: //sample.org\r\n";
const input = author + "Accuracy rises from 24. 5 to 31 . 25%. See https: //github.com/test/ demo-app ." + rest;
const {replacement, messages} = abstractTypography(input);
assert.equal(replacement, author + "Accuracy rises from 24.5 to 31.25%. See https://github.com/test/demo-app ." + rest);
assert.equal(messages.length, 2);
for (const text of [replacement, "## 摘要中译\nfrom 1 . 2%", author + "Figure 1. 2 tasks. Version 3. 7 runs. Total of 9. 3 were valid.",
  author + "See https://example.org/ for examples.", author + "[note](#page=1) by 1 . 2%", author + "## 我的笔记\nby 1 . 2%"]) {
  assert.deepEqual(abstractTypography(text), {replacement:text, messages:[]});
}
console.log("PASS: abstract decimals, split URLs, author-only scope, ambiguous prose and repeated repair.");
