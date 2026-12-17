import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { handleRag } from "./rag-service.mjs";
import { buildCloudPayload } from "../src/ragPayload.mjs";

const upstream = [];
const fetchFromClient = globalThis.fetch;
const json = value => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
let returnFailure = false;
globalThis.fetch = async (url, options = {}) => {
  const body = options.body && JSON.parse(options.body);
  upstream.push({url, options, body});
  switch (url) {
    case "http://127.0.0.1:11434/api/tags":
      return json({models: [
        {name:"embed:local", digest:"sha-a"}, {name:"chat:local", digest:"sha-b"},
        {name:"remote", digest:"sha-r", remote_host:"remote"},
        {name:"masked", digest:"sha-m"},
      ]});
    case "http://127.0.0.1:11434/api/show":
      return json(body.model === "masked" ?
        {capabilities:["embedding", "completion"], remote_model:"hosted"} :
        {capabilities:[body.model === "embed:local" ? "embedding" : "completion"]});
    case "http://127.0.0.1:11434/api/embed":
      return json({ embeddings: body.input.map(() => [.5,.5]) });
    case "http://127.0.0.1:11434/api/chat":
      return json({ message: {content: "根据原文 [1]"} });
    case "https://fixture.example/v1/chat/completions":
      if (returnFailure) return new Response("PRIVATE-MUST-NOT-LEAK", {status:403});
      return json({choices:[{message:{content:"根据原文 [1]"}}]});
    default: throw Error("Unexpected outbound request: " + url);
  }
};
const app = createServer((req,res) => handleRag(req,res,() => res.writeHead(404).end()));
app.listen(0, "127.0.0.1");
await once(app,"listening");
const origin = "http://127.0.0.1:" + app.address().port;
async function request(path, body, headers = {}) {
  const res = await fetchFromClient(origin + "/api/rag/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {"content-type":"application/json","X-Research-Workspace":"rag", ...headers},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {status:res.status, data:await res.json()};
}
const excerpt = "研究问题\n怎样验证成功？\n\n编号原文\n[1] Example · 第 2 页\nThe evaluator checks final state.";
try {
  assert.equal((await request("cloud-config")).data.configured, false);
  assert.equal((await request("cloud-config", undefined, {Origin:"https://other.example"})).status,403);
  assert.equal(upstream.length,0);
  const options = await request("embedding-models");
  assert.deepEqual(options.data.models, [{name:"embed:local",digest:"sha-a"}]);
  assert.deepEqual((await request("embed",{model:options.data.models[0], texts:["查询","英文段落"]})).data.vectors,[[.5,.5],[.5,.5]]);
  for (const model of [{name:"embed:local",digest:"other"},{name:"masked",digest:"sha-m"},{name:"remote",digest:"sha-r"}]) {
    const prev = upstream.filter(r=>r.url.endsWith("/api/embed")).length;
    assert.equal((await request("embed",{model,texts:["私有材料"]})).status,409);
    assert.equal(upstream.filter(r=>r.url.endsWith("/api/embed")).length,prev);
  }
  assert.equal((await request("local-answer",{model:"masked",material:excerpt})).status,400);
  assert.equal((await request("local-answer",{model:"chat:local",material:excerpt})).data.answer,"根据原文 [1]");
  assert.deepEqual(upstream.at(-1).body,buildCloudPayload("chat:local",excerpt));
  assert.ok(upstream.every(r=>r.url.startsWith("http://127.0.0.1:11434/")));
  const credentials={baseUrl:"https://fixture.example/v1/",model:"example",apiKey:"PRIVATE-MUST-NOT-LEAK"};
  const before = upstream.length;
  const config = (await request("cloud-config",credentials)).data;
  assert.equal(config.baseUrl,"https://fixture.example/v1");
  assert.ok(config.configured);
  assert.deepEqual((await request("cloud-config")).data,config);
  assert.ok(!JSON.stringify(config).includes(credentials.apiKey));
  assert.equal((await request("cloud-config",{...credentials,baseUrl:"http://not-tls.example/v1"})).status,400);
  const payload=buildCloudPayload(config.model,excerpt);
  assert.equal((await request("cloud-answer",{revision:"stale",payload})).status,409);
  assert.equal((await request("cloud-answer",{revision:config.revision,payload:{...payload,extra:"hidden"}})).status,400);
  assert.equal(upstream.length,before);
  assert.equal((await request("cloud-answer",{revision:config.revision,payload})).status,200);
  assert.equal(upstream.length,before+1);
  assert.deepEqual(upstream.at(-1).body,payload);
  assert.equal(upstream.at(-1).options.headers.Authorization, "Bearer " + credentials.apiKey);
  assert.equal(upstream.at(-1).options.redirect,"error");
  returnFailure=true;
  const failed=await request("cloud-answer",{revision:config.revision,payload});
  assert.equal(failed.status,502);
  assert.ok(!JSON.stringify(failed.data).includes(credentials.apiKey));
  assert.equal((await request("cloud-config",{clear:true})).data.configured,false);
  assert.equal((await request("cloud-answer",{revision:config.revision,payload})).status,409);
  console.log("RAG service passed: local-only model filtering, digest checks, same-origin guard, preview parity, volatile credentials and redacted provider errors (simulated providers).");
} finally {
  globalThis.fetch=fetchFromClient;
  await new Promise(resolve => app.close(resolve));
}
