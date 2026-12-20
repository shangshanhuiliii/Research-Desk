import type { Change, Workspace } from "./model";
import type { Evidence } from "./assistantEngine";
import { readingEntry, restoreReadingEntry } from "./readingFiles";

export interface Turn {
  format?:"library";
  scopeKey?:string;
  question:string; answer:string; model:string; time:number; sources:Evidence[]; usage?:string; sensitive?:boolean;
}
export interface Chat {id:string; ids:string[]; turns:Turn[]}
export interface Report extends Turn {id:string; title:string}
export interface BaseProps {
  ws:Workspace; libraryId:string; change:Change; notify:(s:string)=>void;
}
export type Scope = {ids:string[], question?:string, context?:string};
export const paperIds = (row:Turn)=>Array.from(new Set(row.sources.map(s=>s.paperId)));
export function documentText(turn:Turn,title:string) {
  if(turn.format==="library")return turn.answer;
  return ["# "+title,turn.model+" · "+new Date(turn.time).toLocaleString(),"## 研究问题",turn.question,
    "## 研究分析",turn.answer,"## 检索材料",
    ...turn.sources.map((s,i)=>["### ["+(i+1)+"] "+s.title,
      [s.kind,s.page && "PDF 第 "+s.page+" 页", s.heading, s.hash && "SHA256 "+s.hash].filter(Boolean).join(" · "),
      s.guideUrl && /^https:\/\/www\.xiaohongshu\.com\/explore\/[a-f0-9]{24}$/i.test(s.guideUrl) ? "[导读原帖]("+s.guideUrl+")" : "",
      "> "+s.text.replace(/\n/g,"\n> ")].filter(Boolean).join("\n\n"))].join("\n\n");
}
export async function saveReport(props:BaseProps, turn:Turn, title:string) {
  const id=crypto.randomUUID();
  const report={...turn,id,title};
  const md=documentText(turn,title);
  await restoreReadingEntry(props.libraryId,"research/"+id+".md",new Blob([md],{type:"text/markdown"}));
  await props.change(d=>{
    if(paperIds(turn).some(id=>!d.papers.some(p=>p.id===id)))throw Error("文献已合并，请重新核对来源。");
    (d.reports??=[]).unshift(report);
  });
  return id;
}
export async function loadReport(library:string,r:Report) {
  return (await readingEntry(library,"research/"+r.id+".md")).text();
}
export function downloadMD(title:string,text:string){
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([text],{type:"text/markdown;charset=utf-8"}));
  a.download=(title.replace(/[<>:"/\\|?*]/g," ").slice(0,86)||"专题研究")+".md";
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
export async function keepIdea({change,notify}:BaseProps,turn:Turn){
  const ids=paperIds(turn);
  const question=turn.question.slice(0,240);
  await change(d=>{
    if(!ids.length||ids.some(id=>!d.papers.some(p=>p.id===id)))throw Error("请先核对关联文献。");
    if(d.research?.some(q=>q.origin==="助手建议 · 待验证" && q.question===question))throw Error("已记录这个问题，请在选题灵感中编辑。");
    (d.research??=[]).unshift({id:crypto.randomUUID(),question,origin:"助手建议 · 待验证",
      motivation:documentText(turn,question),experiment:"",baseline:"",metrics:"",hypothesis:"",resources:"",risks:"",stop:"",
      paperIds:ids,projectIds:[],sourceIds:[],updated:Date.now()});
  });
  notify("已存到 Atlas 的选题灵感，可继续补充假设和最小实验。");
}
export function topicDraft(turn:Turn) {
  const mapped:Record<string,string>={};
  for (const line of turn.answer.split("\n")) {
    const row=/^\s*\|?\s*\[(\d+)\]\s*\|\s*([^|]{1,60})\|/.exec(line);
    if (!row) continue;
    const ref=turn.sources[Number(row[1])-1];
    if(ref && row[2].trim())mapped[ref.paperId]??=row[2].trim();
  }
  return mapped;
}
export function showError(e:unknown) {return e instanceof Error?e.message:"操作未完成，请稍后再试。"}
export function validateScope(ws:Workspace,ids:string[]) {
  const available=new Set(ws.papers.map(p=>p.id));
  return [...new Set(ids)].filter(id=>available.has(id));
}
