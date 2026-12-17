import { cp, readdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, relative, resolve, sep } from "node:path";

const root = resolve("dist");
for (const name of ["cmaps", "standard_fonts"]) {
  await cp(
    join("node_modules", "pdfjs-dist", name),
    join(root, "pdf-support", name),
    { recursive: true },
  );
}
const annotationIcons = join("node_modules", "pdfjs-dist", "web", "images");
for (const name of (await readdir(annotationIcons)).filter(name => name.startsWith("annotation-") && name.endsWith(".svg"))) {
  await cp(join(annotationIcons, name), join(root, "pdf-support", "images", name));
}
async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((e) =>
        e.isDirectory() ? walk(join(dir, e.name)) : join(dir, e.name),
      ),
    )
  ).flat();
}
const files = (await walk(root))
  .filter((f) => !f.endsWith(sep + "sw.js"))
  .sort();
const hash = createHash("sha256");
for (const f of files) {
  hash.update(relative(root, f));
  hash.update(await readFile(f));
}
const cache = "yandutai-assets-" + hash.digest("hex").slice(0, 16);
const urls = files.map((f) => "/" + relative(root, f).split(sep).join("/"));
const script = `
const cacheName=${JSON.stringify(cache)};
const assets=${JSON.stringify(urls)};
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(cacheName);
  for(let index=0;index<assets.length;index+=24)await cache.addAll(assets.slice(index,index+24));
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('yandutai-assets-') && key!==cacheName)await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET'||new URL(event.request.url).origin!==self.location.origin)return;
  if(new URL(event.request.url).pathname.startsWith('/api/')){
    if(event.request.destination==='image' && new URL(event.request.url).pathname.startsWith('/api/readings/')){
      event.respondWith((async()=>{
        const cache=await caches.open('yandutai-readings');
        try {
          const response=await fetch(event.request);
          if(response.ok)await cache.put(event.request,response.clone());
          return response;
        } catch {return (await cache.match(event.request))||Response.error();}
      })());
    }
    return;
  }
  event.respondWith((async()=>{
    const cache=await caches.open(cacheName);
    const stored=await cache.match(event.request.mode==='navigate'?'/index.html':event.request);
    return stored||fetch(event.request);
  })());
});`;
await writeFile(join(root, "sw.js"), script);
console.log("Offline cache prepared:", urls.length, "application resources");
