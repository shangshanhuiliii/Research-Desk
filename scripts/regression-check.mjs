// npm run test:isolated after building. No shared browser profile or daily library.
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { preview } from "vite";

async function run(...args) {
  console.log("Checking", args.at(-1));
  await new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, args, { stdio: "inherit", windowsHide: true });
    proc.on("error", reject);
    proc.on("exit", code => code === 0 ? resolve() : reject(new Error("Check failed " + args.at(-1))));
  });
}

const temp = await mkdtemp(join(tmpdir(), "research-desk-check-"));
process.env.YDT_PDF_ROOT = temp;
process.env.YDT_PUBLICATION_NETWORK = "off";
let server;
try {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  process.env.APP_URL = "http://127.0.0.1:" + server.httpServer.address().port;
  const selected = process.argv.slice(2);
  if (!selected.length || selected.includes("--smoke")) await run("scripts/check.mjs");
  const suites = ["agent-desk-ui","agent-tunnel","mcp-audit","agent-journal","research-mcp","knowledge-ideas","knowledge-ideas-ui","coverage", "coverage-ui", "knowledge-evidence", "knowledge-cards", "knowledge-cards-ui", "knowledge-catalog", "knowledge-mirror", "knowledge-index", "knowledge-query", "knowledge-ui",
    "publication-lookup", "publications-service", "publications-ui", "matrix", "cards", "batch-memory", "organization", "rag-service", "rag-answer", "rag-index",
    "analysis-quality", "abstract-typography", "evidence", "analysis", "analysis-ui", "assistant", "assistant-ui", "reading-files", "research", "study", "page-text", "refactor-scale", "list-scale"];
  for (const name of selected) if(name !== "--smoke" && !suites.includes(name)) throw Error("Unknown isolated suite " + name);
  for (const suite of suites) {
    if (selected.length && !selected.includes(suite)) continue;
    await run("scripts/" + suite + "-check.mjs");
  }
} finally {
  server?.httpServer.closeAllConnections();
  await server?.close();
  await rm(temp, { recursive: true, force: true, maxRetries: 3 });
}
