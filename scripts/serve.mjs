import { handleKnowledge } from "./knowledge-service.mjs";
import { handleMirror } from "./knowledge-mirror.mjs";
import { handleAssistant } from "./assistant.mjs";
import { handlePublications } from "./publications.mjs";
import { handleAnalysis } from "./analysis.mjs";
import { handleReadings } from "./readings.mjs";
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { handleLocalAi } from "./local-ai.mjs";
import { handleRag } from "./rag-service.mjs";
import { handleLocalPdfs } from "./local-pdfs.mjs";

const root = fileURLToPath(new URL("../dist/", import.meta.url));
const address = "http://127.0.0.1:4173";
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};
async function serveAssets(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end();
    return;
  }
  try {
    const url = new URL(req.url, "http://127.0.0.1:4173");
    const path = resolve(
      root,
      "." +
        decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname),
    );
    if (!path.startsWith(resolve(root) + sep)) {
      res.writeHead(404).end();
      return;
    }
    const info = await stat(path);
    if (!info.isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": types[extname(path)] || "application/octet-stream",
      "Content-Length": info.size,
      "Cache-Control": "no-cache",
    });
    if (req.method === "HEAD") res.end();
    else
      createReadStream(path)
        .on("error", () => res.destroy())
        .pipe(res);
  } catch {
    res.writeHead(404).end();
  }
}
const services = [handleKnowledge,handleMirror,handlePublications,handleAssistant,
  handleAnalysis,handleReadings,handleLocalPdfs,handleRag,handleLocalAi,serveAssets];
const server = createServer((req, res) => {
  let index = 0;
  const next = () => services[index++](req,res,next);
  void next();
});
server.on("error", (e) => {
  console.error(
    e.code === "EADDRINUSE"
      ? "端口 4173 已被使用；请检查是否已经启动工作台。"
      : e.message,
  );
  process.exitCode = 1;
});
server.listen(4173, "127.0.0.1", () => {
  console.log("研读台 " + address);
});
