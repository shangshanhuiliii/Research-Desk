import { emptyWorkspace, type Workspace } from "./model";
import { withPaperText } from "./pageText";
import { scheduleMirror } from "./knowledgeSync";
import { mirrorRequest, readView } from "./storage";

const requestType = "ydt-reader-view-v1";

// A display-only projection. All writes must still go through modifyLibrary
// against a fresh canonical draft. Keep the cross-paper citation picker usable.
export function readerScope(source: Workspace, id: string): Workspace {
  const paper = source.papers.find(p => p.id === id);
  if (!paper) return emptyWorkspace();
  const files:Workspace["files"] = {};
  for (const h of paper.files) if (source.files[h]) files[h] = source.files[h];
  const research = source.research?.filter(q=>q.paperIds.includes(id));
  const linked = new Set(research?.flatMap(q=>q.sourceIds));
  const position = source.reading[id];
  return {
    ...emptyWorkspace(),
    files,
    papers: source.papers.map(p => p.id===id ? p : {
      id:p.id, title:p.title, authors:p.authors, year:p.year, files:p.files,
      inbox:p.inbox, category:p.category, tags:p.tags, status:p.status,
      favorite:p.favorite, added:p.added, abstract:"",
      ...(p.atlas && {atlas:{"编号":p.atlas.编号}}),
    }),
    reading: position ? {[id]:position} : {},
    projects: source.projects,
    research,
    notes: source.notes.filter(n=>n.paperId===id || linked.has(n.id) || (!!n.source && n.kind!=="bookmark")),
    chats: source.chats?.filter(c=>c.ids.length===1 && c.ids[0]===id),
    directions:source.directions,
    ...(source.atlas && {atlas:{...source.atlas,osu:[],paths:undefined}}),
  };
}

// Same-origin reader windows get a small structured clone from the desk.
// Resolve through the revision check, never the component's last render.
export function serveReader(library:string) {
  const listener = (event:MessageEvent) => {
    const {data,ports,origin} = event;
    if (origin!==location.origin || !ports[0]) return;
    if (data?.type===mirrorRequest && library && library===data.library) {
      scheduleMirror(library,readView);
      ports[0].postMessage(true);
      ports[0].close();
      return;
    }
    if (data?.type!==requestType) return;
    const port=ports[0];
    if (!library || library!==data.library || typeof data.paper!=="string") {
      port.postMessage(null);
      port.close();
      return;
    }
    void readView(library).then(ws=>port.postMessage(readerScope(ws,data.paper)))
      .catch(()=>port.postMessage(null)).finally(()=>port.close());
  };
  window.addEventListener("message",listener);
  return ()=>window.removeEventListener("message",listener);
}

function fromDesk(library:string,paper:string) {
  return new Promise<Workspace | null>(resolve=>{
    if (!window.opener || window.opener.closed) return resolve(null);
    const channel=new MessageChannel();
    function finish(value:Workspace|null) {
      clearTimeout(timer);
      channel.port1.close();
      resolve(value);
    }
    const timer=setTimeout(()=>finish(null),900);
    channel.port1.onmessage=event=>finish(event.data);
    channel.port1.onmessageerror=()=>finish(null);
    try { window.opener.postMessage({type:requestType,library,paper},location.origin,[channel.port2]); }
    catch { finish(null); }
  });
}

export async function readerView(library:string,paper:string) {
  // Direct links, a closed opener or a different active library still work offline.
  const view=await fromDesk(library,paper) ?? readerScope(await readView(library),paper);
  return withPaperText(view, Object.keys(view.files), true);
}
