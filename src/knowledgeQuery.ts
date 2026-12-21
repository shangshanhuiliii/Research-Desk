export type Page<T> = {items:T[]; next:number|null; total:number; generatedAt:number};

export async function query<T>(action:string,params:URLSearchParams,signal:AbortSignal):Promise<T> {
  const unavailable = "请检查研读台本机服务是否已启动。";
  const response = await fetch("/api/knowledge/query/"+action+"?"+params,{
    headers:{"X-Research-Workspace":"knowledge"},cache:"no-store",redirect:"error",
    signal:AbortSignal.any([signal,AbortSignal.timeout(60000)]),
  }).catch(()=>{ throw Error(unavailable); });
  if (!response.headers.get("content-type")?.includes("application/json")) throw Error(unavailable);
  const data = await response.json();
  if (!response.ok) throw Error(data.error || unavailable);
  return data;
}

// Never combine two generations of an index during pagination.
export async function listFromIndex<T extends {hash:string;libraryId:string}>(
  action:"cards"|"evidence"|"list", library:string, signal:AbortSignal, hash?:string,
) {
  const items:T[] = [];
  let offset=0, generatedAt=0;
  for (;;) {
    const params = new URLSearchParams({library,limit:"200",offset:String(offset)});
    if (hash) params.set("hash",hash);
    const page = await query<Page<T>>(action,params,signal);
    if (offset && generatedAt!==page.generatedAt) throw Error("读取期间索引已更新，请刷新后重试。");
    generatedAt=page.generatedAt;
    for (const item of page.items) {
      if (item.libraryId===library && (!hash || hash===item.hash)) items.push(item);
    }
    if (page.next===null) return {items,generatedAt};
    if (!(page.next>offset)) throw Error("题录分页异常，请更新索引。");
    offset=page.next;
  }
}
