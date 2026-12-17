// Exercise the actual panel and API client with deterministic provider responses.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const titles = ["State validator", "Action replay", "Metadata only"];
const question = "这些论文怎样判断任务成功？";
const quote = "A state validator reads the committed final value.";
const missing = "现有原文证据不足，无法回答这个问题。";
const papers = titles.map((title, i) => ({
  paper: { id: String(i), title, manualSummary: "PRIVATE_DRAFT" },
  sources: i === 2 ? [] : [{
    hash: "PRIVATE_FILE_" + i, page: i + 2, offset: 104, quote: i ? "Action replay compares reference actions." : quote,
    prefix: "PRIVATE_PREFIX",
  }],
}));
const harness = `
  import { createElement as h, useState } from "react";
  import { createRoot } from "react-dom/client";
  import RagAnswer from "/src/RagAnswer.tsx";
  function Harness() {
    const [target, setTarget] = useState(null);
    return h("main", null,
      h("div", {hidden: !!target}, h(RagAnswer, {
        query: ${JSON.stringify(question)}, papers: ${JSON.stringify(papers)},
        openPaper: (id, jump) => setTarget({id, jump}), onClose: () => {}
      })),
      target && h("section", null, h("output", null, JSON.stringify(target)),
        h("button", {onClick: () => setTarget(null)}, "返回"))
    );
  }
  createRoot(document.querySelector("main")).render(h(Harness));
`;
const cacheDir = await mkdtemp(join(tmpdir(), "ydt-answer-check-"));
const server = await createServer({
  cacheDir,
  configFile: false, logLevel: "error", esbuild: { jsx: "automatic" },
  optimizeDeps: { include: ["react", "react/jsx-runtime", "react-dom/client", "lucide-react"] },
  server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  plugins: [{
    name: "answer-panel-fixture",
    resolveId(id) { if (id === "/rag-fixture.jsx") return id; },
    load(id) { if (id === "/rag-fixture.jsx") return harness; },
  }],
});
let browser;
try {
  await server.listen();
  const origin = server.resolvedUrls.local[0];
  browser = await chromium.launch(process.env.BROWSER_PATH
    ? { executablePath: process.env.BROWSER_PATH } : { channel: "msedge" });
  const context = await browser.newContext({ serviceWorkers: "block", permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  const errors = [], requests = [], external = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", async (route) => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (new URL(req.url()).origin !== new URL(origin).origin) {
      external.push(req.url());
      return route.abort();
    }
    if (path === "/rag-answer-check")
      return route.fulfill({ contentType: "text/html; charset=utf-8",
        body: '<html><body><main></main><script type="module" src="/rag-fixture.jsx"></script></body></html>' });
    if (!path.startsWith("/api/")) return route.continue();
    const body = req.postDataJSON();
    requests.push({ path, body });
    const reply = json => route.fulfill({ json });
    if (path === "/api/local-ai/models") return reply({ models: ["local-fixture"] });
    if (path === "/api/rag/cloud-config") return reply({ baseUrl: "https://example.invalid/v1", model: "cloud-fixture", configured: true, revision: "test" });
    if (path === "/api/rag/cloud-answer") return reply({ answer: "论文核对操作后的已提交状态 [1]。" });
    assert.equal(path, "/api/rag/local-answer");
    if (body.material.includes("无效编号")) return reply({ answer: "错误引文 [999]。" });
    if (body.material.includes("没有出处")) return reply({ answer: "第一句 [1]。\n这个新结论没有参考。" });
    if (body.material.includes("证据不足测试")) return reply({ answer: missing + " [1]" });
    return reply({ answer: "论文核对操作后的已提交状态 [1]。" });
  });
  await page.goto(origin + "rag-answer-check");
  const button = (label) => page.getByRole("button", { name: label, exact: true });
  await page.getByRole("heading", {name:"综合回答"}).waitFor();
  await page.locator(".rag-scope summary").click();
  await page.getByRole("checkbox", {name:/Action replay/}).uncheck();
  assert.equal(await page.getByRole("checkbox", {name:/Metadata only/}).isDisabled(), true);
  await button("复制给其他 AI").click();
  await button("复制问题和编号原文").click();
  await page.getByText("材料已复制。").waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  for (const term of [question, quote, "[1]", titles[0], "第 2 页"]) assert(copied.includes(term));
  for (const term of [titles[1], "PRIVATE_"]) assert(!copied.includes(term));
  assert.deepEqual(requests, []);

  const follow = page.getByRole("textbox", {name:"继续追问"});
  await follow.fill("它核对的是什么？");
  await button("本机 AI").click();
  await button("连接本机回答模型").click();
  await button("根据原文回答").click();
  const cite = page.locator(".rag-cite").last();
  await cite.click();
  const target = JSON.parse(await page.locator("output").textContent());
  assert.deepEqual(target, { id: "0", jump: papers[0].sources[0] });
  await button("返回").click();
  assert.equal(await page.locator(".rag-turn").count(), 2);
  assert(requests.at(-1).body.material.includes(question));

  for (const [q, expected] of [["无效编号", "模型引用了材料中没有的编号。"], ["没有出处", "回答中有结论缺少可核对的出处。"]]) {
    await follow.fill(q);
    await button("根据原文回答").click();
    await page.getByRole("status").filter({hasText:expected}).waitFor();
    assert.equal(await page.locator(".rag-turn").count(), 2);
  }
  for (const q of ["证据不足测试：具体成本？", "证据不足测试：训练日期？", "证据不足测试：设备耗电？"]) {
    const count = await page.locator(".rag-turn").count();
    await follow.fill(q);
    await button("根据原文回答").click();
    await page.locator(".rag-turn").nth(count).getByText(missing, {exact:true}).waitFor();
  }
  await follow.fill("研究检查了什么？");
  await button("设计最小实验").click();
  assert.match(await follow.inputValue(), /可证伪.*何种结果构成反证/);
  await button("云端 API").click();
  const preview = page.getByLabel("云端请求预览");
  await preview.waitFor();
  const payload = JSON.parse(await preview.textContent());
  assert(!JSON.stringify(payload).includes("PRIVATE_"));
  assert(!JSON.stringify(payload).includes(titles[1]));
  assert(!requests.some(r => r.path === "/api/rag/cloud-answer"));
  await button("确认发送并回答").click();
  await page.locator(".rag-turn").filter({hasText:"云端 · cloud-fixture"}).waitFor();
  const sent = requests.filter(r => r.path === "/api/rag/cloud-answer");
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body, { revision: "test", payload });
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log("RAG answer panel passed: scope, clipboard-only, local, anchored citations and return, unsupported questions, invalid citations, opt-in cloud and exact preview.");
} finally {
  await browser?.close();
  await server.close();
  const target = resolve(cacheDir);
  assert.equal(dirname(target), resolve(tmpdir()));
  assert(basename(target).startsWith("ydt-answer-check-"));
  await rm(target, { recursive: true, force: true });
}
