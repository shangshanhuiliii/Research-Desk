import { handleKnowledge } from "./scripts/knowledge-service.mjs";
import { handleMirror } from "./scripts/knowledge-mirror.mjs";
import { handleAssistant } from "./scripts/assistant.mjs";
import { handlePublications } from "./scripts/publications.mjs";
import { handleAnalysis } from "./scripts/analysis.mjs";
import { handleReadings } from "./scripts/readings.mjs";
import { defineConfig } from "vite";
import { createReadStream, existsSync } from "node:fs";
import { resolve } from "node:path";
import { handleLocalAi } from "./scripts/local-ai.mjs";
import { handleRag } from "./scripts/rag-service.mjs";
import { handleLocalPdfs } from "./scripts/local-pdfs.mjs";
export default defineConfig({
  server:{fs:{deny:[".env",".env.*","*.{crt,pem}","**/.git/**","**/文献库/**","**/.knowledge/**","**/publications.json","**/publications.json.*.tmp"]}},
  esbuild: { jsx: "automatic" },
  build: { target: "es2022" },
  plugins: [
    {
      name: "local-workspace-services",
      configureServer(server) {
        server.middlewares.use(handleKnowledge);
        server.middlewares.use(handleMirror);
        server.middlewares.use(handlePublications);
        server.middlewares.use(handleAssistant);
        server.middlewares.use(handleAnalysis);
        server.middlewares.use(handleReadings);
        server.middlewares.use(handleLocalPdfs);
        server.middlewares.use(handleRag);
        server.middlewares.use(handleLocalAi);
      },
      configurePreviewServer(server) {
        server.middlewares.use(handleKnowledge);
        server.middlewares.use(handleMirror);
        server.middlewares.use(handlePublications);
        server.middlewares.use(handleAssistant);
        server.middlewares.use(handleAnalysis);
        server.middlewares.use(handleReadings);
        server.middlewares.use(handleLocalPdfs);
        server.middlewares.use(handleRag);
        server.middlewares.use(handleLocalAi);
      },
    },
    {
      name: "local-pdf-resources",
      configureServer(server) {
        server.middlewares.use("/pdf-support", (req, res, next) => {
          const path = req.url?.match(/^\/(cmaps|standard_fonts|images)\/([\w.-]+)$/);
          if (!path) return next();
          const folder = path[1] === "images" ? "web/images" : path[1];
          const file = resolve("node_modules", "pdfjs-dist", folder, path[2]);
          if (!existsSync(file)) return next();
          res.setHeader("Content-Type", path[2].endsWith(".svg") ? "image/svg+xml" : "application/octet-stream");
          createReadStream(file).pipe(res);
        });
      },
    },
  ],
});
