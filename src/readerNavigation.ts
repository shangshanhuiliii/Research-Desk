import type { ReadingHit } from "./search";
import type { Jump } from "./model";

export function openReaderTab(library: string, paper: string, target?: Jump, study: boolean | ReadingHit = false, topics: boolean | "guide" = false) {
  const params = new URLSearchParams({ reader: paper, library });
  if (topics) params.set(topics==="guide" ? "guide" : "topics","1");
  if (study) params.set("study", "1");
  if (typeof study === "object") {
    params.set("edition", study.hash);
    params.set("section", study.section);
    params.set("chapter", String(study.chapter));
    params.set("revision", study.revision);
  }
  if (target) {
    const { hash, page, offset, quote, prefix, suffix, y, rects } = target;
    params.set("source", JSON.stringify({hash,page,offset,y,rects}));
    if(quote||prefix||suffix){
      const key="ydt-jump-"+crypto.randomUUID();
      try{
        sessionStorage.setItem(key,JSON.stringify({quote,prefix,suffix}));
        params.set("jump",key);
        window.setTimeout(()=>sessionStorage.removeItem(key),15000);
      }catch{/* Page and coordinates are still usable. */}
    }
  }
  const url = new URL(location.href);
  url.hash = params.toString();
  return window.open(url.href, "_blank");
}
