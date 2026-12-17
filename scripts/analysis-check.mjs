import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { handleAnalysis } from "./analysis.mjs";
import { splitAnalysis } from "../src/analysisMarkdown.mjs";

const answer="## **论文概览**\r\n简要\r\n## 论文解析\r\n正文\r\n### 分类建议\r\n主类：测试";
const docs=splitAnalysis(answer,"Abstract");
assert.equal(docs.raw,answer);
assert.equal(docs.abstract,"## 作者摘要\n\nAbstract");
assert.equal(docs.overview,"简要");
assert.equal(docs.analysis,"正文\n### 分类建议\n主类：测试");
assert.equal(splitAnalysis("## 论文概览\n未写完\n~~~md\n## 论文解析\n~~~").analysis,"");
assert.equal(splitAnalysis("## 论文概览\n没有正文\n## 论文解析").analysis,"");
assert.equal(splitAnalysis("## 论文解析\n没有概览").overview,"");

// Send nothing to a model. Only this process's ephemeral HTTP server is real.
const root = await mkdtemp(join(tmpdir(), "ydt-analysis-"));
process.env.YDT_PDF_ROOT = root;
const original = globalThis.fetch, calls = [];
const app = createServer((req, res) => handleAnalysis(req, res, () => res.writeHead(404).end()));
await new Promise(resolve => app.listen(0, "127.0.0.1", resolve));
const server = "http://127.0.0.1:" + app.address().port + "/api/analysis/";
const libraryId = randomUUID();
const baseUrl = "http://127.0.0.1:3425";
const model = "fixture/reader";
let fail = false;
globalThis.fetch = async (url, init) => {
  if (url === baseUrl + "/v1/models") return Response.json({ data: [{ id: model }] });
  calls.push({ url, body: JSON.parse(init.body) });
  if (fail) throw new TypeError("simulated lost connection");
  return Response.json({
    model, status: "completed", usage: { input_tokens: 91, output_tokens: 14 },
    output: [{ type: "message", content: [{ type: "output_text", text: "## 论文解析\n\n样例" }] }],
  });
};
async function call(path, data, status = 200) {
  const binary = Buffer.isBuffer(data);
  const result = await original(server + path, {
    method: !data ? "GET" : binary ? "PUT" : "POST",
    headers: { "X-Research-Workspace": "analysis", "Content-Type": binary ? "application/pdf" : "application/json" },
    body: binary ? data : JSON.stringify(data),
  });
  const value = await result.json();
  assert.equal(result.status, status, JSON.stringify(value));
  return value;
}
try {
  const pdfs = ["A", "B"].map(s => Buffer.from("%PDF-1.7\n" + s + "\n%%EOF"));
  const files = pdfs.map(pdf => ({ hash: createHash("sha256").update(pdf).digest("hex"), pages: 1 }));
  await call("models", { baseUrl: "https://example.net" }, 400);
  assert.deepEqual((await call("models", { baseUrl })).models, [model]);
  const { prompt } = await call("prompt");
  assert.ok(prompt.includes("论文概览") && prompt.includes("分类建议"));
  const plan = { libraryId, baseUrl, model, prompt, files, limit: 1 };
  const { ticket } = await call("preview", plan);
  const stale = await call("preview", plan);
  const route = (ticket, index) => "run/" + ticket + "/" + files[index].hash;
  await call(route(ticket, 0), pdfs[1], 400);
  assert.equal(calls.length, 0);
  const result = await call(route(ticket, 0), pdfs[0]);
  assert.equal(result.status, "completed");
  assert.equal(result.usage.input_tokens, 91);
  assert.equal(calls[0].url, baseUrl + "/v1/responses");
  const payload = calls[0].body;
  assert.equal(payload.model, model);
  assert.equal(payload.store, false);
  assert.deepEqual(payload.input, [{ role: "user", content: [
    { type: "input_file", filename: "paper.pdf", file_data: "data:application/pdf;base64," + pdfs[0].toString("base64") },
    { type: "input_text", text: prompt },
  ] }]);
  await call(route(ticket, 1), pdfs[1], 409);
  await call(route(stale.ticket, 0), pdfs[0], 409);
  const resume = await call("preview", plan);
  assert.equal(resume.files[0].blocked, true);
  assert.equal(resume.files[1].blocked, false);
  fail = true;
  const uncertain = await call(route(resume.ticket, 1), pdfs[1]);
  assert.equal(uncertain.status, "review");
  assert.ok((await call("preview", plan)).files.every(f => f.blocked));
  const history = await call("history/" + libraryId);
  assert.equal(history.length, 2);
  assert.equal((await call("history/" + libraryId + "/" + result.id)).text, result.text);
  assert.equal((await call("history/" + randomUUID())).length, 0);
  assert.equal(calls.length, 2);
  console.log("OK: simulated gateway, raw PDF and prompt, receipt recovery, quota, stale preview, uncertain response, library isolation");
} finally {
  globalThis.fetch = original;
  await new Promise(resolve => app.close(resolve));
  await rm(root, { recursive: true, force: true });
}
