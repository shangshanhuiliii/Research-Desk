// Run after npm run build. The deterministic embedding fixture tests retrieval
// and persistence; real-model cross-language quality is a separate evaluation.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { chromium } from "playwright-core";

const assets = new URL("../dist/assets/", import.meta.url);
const workerName = (await readdir(assets)).find((f) => /^ragSearch\.worker-.*\.js$/.test(f));
assert.ok(workerName, "Build the RAG worker before running this test");
const script = await readFile(new URL(workerName, assets));
const queries = new Set(["怎样知道任务是否成功", "verifier", "自己的总结"]);
let batches = [], failAt = Infinity, instructions = 0;
const server = createServer(async (req, res) => {
  if (req.url === "/worker.js") {
    res.writeHead(200, {"Content-Type":"application/javascript"}).end(script);
  } else if (req.url === "/api/rag/embed") {
    const body = [];
    for await (const bytes of req) body.push(bytes);
    const {texts} = JSON.parse(Buffer.concat(body));
    const userQuery = texts[0].split("\nQuery: ")[1];
    const isQuery = texts.length === 1 && queries.has(userQuery ?? texts[0]);
    if (isQuery && userQuery) instructions++;
    if (!isQuery) batches.push(texts);
    res.setHeader("Content-Type","application/json");
    if (!isQuery && batches.length >= failAt)
      return res.writeHead(503).end(JSON.stringify({error:"模拟模型断开"}));
    res.end(JSON.stringify({vectors:texts.map((s) =>
      /verifier|怎样知道任务是否成功/i.test(s) ? [1,0,0] :
      /自己的总结/.test(s) ? [0,0,1] : [0,1,0])}));
  } else res.writeHead(200, {"Content-Type":"text/html"}).end("<!doctype html>");
});
await new Promise((resolve) => server.listen(0,"127.0.0.1",resolve));
let browser;
try {
  browser = await chromium.launch(process.env.BROWSER_PATH
    ? {executablePath:process.env.BROWSER_PATH} : {channel:"msedge"});
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + server.address().port);
  const firstPage = "A verifier tests the final device state to determine success.";
  const files = {
    a:{hash:"a",texts:[firstPage]}, b:{hash:"b",texts:Array.from({length:20},(_,i) => "An unrelated passage " + i)},
    draft:{hash:"draft",texts:["Private inbox verifier."]},
  };
  const paper = (id, hash) => ({id,title:"Title " + id,authors:"",year:"",abstract:"",
    tags:[],status:"待读",added:0,favorite:false,inbox:false,files:[hash]});
  const papers = [paper("one","a"),paper("two","b"),{...paper("draft","draft"),inbox:true}];
  const search = (library="L1", digest="model-v1", text="怎样知道任务是否成功", ids=["one","two","draft"]) =>
    page.evaluate(({library,digest,papers,files,text,ids}) => new Promise((resolve,reject) => {
      const worker = new Worker("/worker.js", {type:"module"});
      const timer = setTimeout(() => {worker.terminate(); reject(new Error("worker timed out"));},15000);
      worker.onerror = (event) => {clearTimeout(timer); worker.terminate(); reject(new Error(event.message));};
      worker.onmessage = ({data}) => {
        if (!data.indexing && !data.asking) {clearTimeout(timer); worker.terminate(); resolve(data);}
      };
      worker.postMessage({kind:"start", library, files, papers, model:digest ? {name:"qwen3-embedding:0.6b",digest} : undefined});
      worker.postMessage({kind:"query", key:"q", text, ids});
    }), {library,digest,papers,files,text,ids});

  failAt = 2;
  const interrupted = await search();
  assert.equal(interrupted.indexed,16);
  assert.match(interrupted.indexError,/模拟模型断开/);
  assert(!batches.flat().some((s) => s.includes("Private inbox")));
  failAt = Infinity;
  batches = [];
  const ready = await search();
  assert.equal(ready.rows[0].id,"one");
  assert.equal(ready.indexed,ready.total);
  assert.equal(batches.flat().length,ready.total-16);
  const [hit] = ready.rows[0].hits;
  assert.equal(hit.hash,"a");
  assert.equal(hit.page,1);
  assert.equal(firstPage.slice(hit.offset,hit.offset+hit.quote.length),hit.quote);
  batches = [];
  const filtered = await search("L1","model-v1","怎样知道任务是否成功",["two"]);
  assert.deepEqual(filtered.rows,[]);
  assert.equal(batches.length,0);
  papers[1].manualSummary = "自己的总结";
  const metadataHit = await search("L1","model-v1","自己的总结");
  assert.equal(batches.flat().length,1);
  assert.equal(metadataHit.rows[0].id,"two");
  assert.deepEqual(metadataHit.rows[0].hits,[]);
  for (const [library,digest] of [["L2","model-v1"],["L1","model-v2"]]) {
    batches = [];
    const rebuilt = await search(library,digest);
    assert.equal(batches.flat().length,rebuilt.total);
  }
  batches = [];
  const lexical = await search("L1","","verifier");
  assert.deepEqual(lexical.rows.map((p) => p.id),["one"]);
  assert.equal(batches.length,0);
  papers[1].readings = {b: {
    revision: "1", abstract: "", overview: "", analysis:
      "## Intro\n" + "unrelated ".repeat(500) + "\n## Deep finding\nAI verifier for a hidden task.",
  }};
  const derived = await search("L1", "model-v1", "怎样知道任务是否成功", ["two"]);
  assert.deepEqual(derived.rows[0].hits, [], "AI passages must never become PDF sources");
  assert.equal(derived.rows[0].readingHits[0].heading, "Deep finding");
  assert.equal(derived.rows[0].readingHits[0].hash, "b");
  papers[1].readings.b.analysis = papers[1].readings.b.analysis.replace("verifier", "checker");
  papers[1].readings.b.revision = "2";
  const refreshed = await search("L1", "model-v1", "怎样知道任务是否成功", ["two"]);
  assert.deepEqual(refreshed.rows, [], "edited Markdown must not reuse stale vectors");
  assert(instructions >= 6, "Qwen3 model should receive query-only retrieval instructions");
  console.log("Passed: local hybrid retrieval, inbox/filter isolation, anchored PDF evidence, metadata-only discovery, 16-entry interruption/resume, model and library isolation, no-model fallback.");
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
