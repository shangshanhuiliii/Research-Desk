import type {Note} from "./model";
import {fields,loadIdeas} from "./ideaFiles";

export const sourceNames = {
  abstract:"题名与摘要", guide:"第三方导读", analysis:"AI 精读",
  pdf:"PDF 原文", notes:"个人笔记", ideas:"关联想法",
};
export type KnowledgeSources = Record<keyof typeof sourceNames,boolean>;
export const defaultSources:KnowledgeSources = {
  abstract:true, guide:true, analysis:true, pdf:true, notes:false, ideas:false,
};

// Generic companion Markdown may be private. Recognize the collector's source header
// rather than treating every imported file as an external article.
export const isCompanion = (n:Pick<Note,"id">) => n.id.startsWith("md-");
export function localGuide(n:Pick<Note,"id"|"body">) {
  if (!isCompanion(n)) return;
  const m = /^## 笔记正文[ \t]*\r?$/m.exec(n.body);
  if(!m) return;
  const header = n.body.slice(0,m.index);
  const author = /^- 博主 · (.+)$/m.exec(header)?.[1].trim();
  const url = /\[小红书原帖\]\((https:\/\/www\.xiaohongshu\.com\/explore\/[a-f0-9]{24})\)/i.exec(header)?.[1];
  if(!author || !url) return;
  return {author,url,title:header.split("\n")[0].replace(/^#\s*/,"").trim(),text:n.body.slice(m.index+m[0].length).trim()};
}
export function guideMeta(n:Pick<Note,"id"|"guideOriginal">) {
  return n.guideOriginal ? localGuide({id:n.id,body:n.guideOriginal}) : undefined;
}
export const isGuide = (n:Note) => !!(guideMeta(n)||localGuide(n));
export const privateBody=(n:Note)=>n.guideOriginal&&n.body.startsWith(n.guideOriginal)
  ?n.body.slice(n.guideOriginal.length).trim():n.body;
export const guideText = (n:Note) => guideMeta(n)?.text || "";

export async function loadLinkedIdeas(libraryId:string) {
  const {ideas}=await loadIdeas(libraryId);
  return ideas.filter(i=>i.paperIds.length).map(i=>({
    id:i.id,title:i.title,paperIds:i.paperIds,
    body:(Object.keys(fields) as (keyof typeof fields)[]).filter(k=>i[k].trim())
      .map(k=>fields[k]+" · "+i[k]).join("\n\n"),
  }));
}
