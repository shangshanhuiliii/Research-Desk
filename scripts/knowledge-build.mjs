import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { knowledgeRoot, scanCatalog, withCatalogLock } from "./knowledge-catalog.mjs";
import { buildIndex, currentIndex } from "./knowledge-index.mjs";

export async function rebuild(root = knowledgeRoot()) {
  return withCatalogLock(root, async () => {
    const catalog = await scanCatalog(root);
    const stats = await buildIndex(root,catalog);
    return {...stats,...await currentIndex(root)};
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await rebuild())); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
