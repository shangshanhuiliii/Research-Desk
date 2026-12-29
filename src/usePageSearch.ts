import { useEffect, useState } from "react";
import type { Workspace } from "./model";
import { metadata, type Hit } from "./search";
import type { Scan } from "./pageSearch.worker";

export function usePageSearch({papers,files}: Workspace, term:string) {
  const query = term.trim();
  const scan = !!query && Object.values(files).some(f=>f.pageIndex);
  const [last, set] = useState<{papers:typeof papers; files:typeof files; query:string; hits:Map<string,Hit[]> | null}>();
  useEffect(()=>{
    set(undefined);
    if (!scan) return;
    let active = true, worker: Worker | undefined;
    const finish = (hits:Map<string,Hit[]> | null) => {
      worker?.terminate();
      if (active) set({papers,files,query,hits});
    };
    const timer = setTimeout(()=>{
      try {
        worker = new Worker(new URL("./pageSearch.worker.ts",import.meta.url),{type:"module"});
        worker.onmessage = e => finish(e.data);
        worker.onerror = () => finish(null);
        const tasks = papers.flatMap(p=>{
          const lazy = p.files.map(h=>files[h]).filter(f=>f?.pageIndex && !f.texts.length);
          return lazy.length ? [{id:p.id,meta:metadata(p),files:lazy}] : [];
        });
        worker.postMessage({query,tasks} satisfies Scan);
      } catch { finish(null); }
    },180);
    return ()=>{ active=false; clearTimeout(timer); worker?.terminate(); };
  },[papers,files,query,scan]);
  const ready = scan && last?.query===query && last.papers===papers && last.files===files ? last : undefined;
  return {hits:ready?.hits, status:!scan ? "" : !ready ? "正在检索本机逐页正文…" :
    !ready.hits ? "部分正文未能读取，结果仅含可用材料。" : ""};
}
