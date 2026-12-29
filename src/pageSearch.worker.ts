import { withText } from "./pageText";
import { appendPageHits, tokens, type Hit } from "./search";
import type { Attachment } from "./model";

export type Scan = {
  query: string;
  tasks: {id:string; meta:string; files:Attachment[]}[];
};

// A short-lived worker keeps large, lower-cased pages out of the UI heap.
// Only snippets and page coordinates cross back to the app.
self.onmessage = async ({data}: MessageEvent<Scan>) => {
  const words = tokens(data.query);
  const results = new Map<string,Hit[]>();
  try {
    for (let i=0; i<data.tasks.length; i+=8) {
      await Promise.all(data.tasks.slice(i,i+8).map(async ({id,meta,files}) => {
        const hits:Hit[] = [];
        for (const f of files) appendPageHits(hits, (await withText(f,false)).texts, f.hash, words, meta);
        if (hits.length) results.set(id,hits);
      }));
    }
    self.postMessage(results);
  } catch { self.postMessage(null); }
};
