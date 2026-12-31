export type Status = "待读" | "在读" | "已读";
export type Area = "home" | "import" | "inbox" | "assistant" | "atlas" | "ideas" | "library" | "projects" | "notes";
export type BriefMode = "classify" | "value" | "digest";
export type Brief = {id:string; text:string; model:string; started:number; reviewed?:boolean};
export interface Paper {
  briefs?: Record<string,Partial<Record<BriefMode,Brief>>>;
  atlas?:Record<string,string>;
  id: string;
  title: string;
  titleZh?: string;
  titleAliases?: string[];
  authors: string;
  year: string;
  abstract: string;
  labelReviews?:Record<string,{revision:string;applied:Record<string,string[]>}>;
  readings?: Record<string, {overview:string;analysis:string;abstract:string;profile?:string;revision:string}>;
  manualSummary?: string;
  aiSummary?: { text: string; model: string };
  category?: string;
  tags: string[];
  status: Status;
  favorite: boolean;
  added: number;
  inbox: boolean;
  files: string[];
}
export interface Attachment {
  publication?: import("./publicationData.mjs").Publication;
  doi?: string;
  arxiv?: string;
  hasTitle?: boolean;
  hash: string;
  name: string;
  pages: number;
  texts: string[];
  /** Ready immutable pages in this origin. Portable exports inline them. */
  pageIndex?: {
    library: string; version: string; hasText: boolean;
    front: string; arxiv: string; abstract: string; abstractIndex: number;
  };
  indexing: "pending" | "ready" | "error";
  error?: string;
}
export interface Jump {
  hash: string;
  page: number;
  y?: number;
  quote?: string;
  /** UTF-16 start of the quote in the indexed text of this attachment page. */
  offset?: number;
  rects?: [number, number, number, number][];
  prefix?: string;
  suffix?: string;
}
// Page numbers start at 1. Rectangles use normalized top-left x, y, width, height.
export interface Note {
  guideOriginal?:string;
  id: string;
  paperId?: string;
  projectId?: string;
  source?: Jump;
  kind: "note" | "highlight" | "underline" | "bookmark";
  body: string;
  updated: number;
}
export interface Project {
  columns?: string[];
  id: string;
  name: string;
  description: string;
  paperIds: string[];
  updated: number;
}
export interface Cell {
  reading?: import('./search').ReadingHit;
  projectId: string;
  paperId: string;
  column: string;
  body: string;
  personal: boolean;
  sources: string[];
}
export interface AtlasPath {
  title:string; label:string; ids:string[]; why:string; how:string; check:string;
}
export interface Workspace {
  citationReviews?:Record<string,boolean>;
  directions?: import("./directionRules.mjs").Direction[];
  atlasSpaces?: {compare?:string[];id:string;name:string;paperIds:string[];categories:Record<string,string>;updated:number}[];
  reports?: import("./assistantData").Report[];
  chats?: import("./assistantData").Chat[];
  atlasCompare?: string[];
  atlasIdeaStars?: string[];
  research?:import("./researchTypes").ResearchQuestion[];
  atlas?: {paths?:AtlasPath[];questions:Record<string,string>[];osu:Record<string,string>[];fingerprint:string;complete:boolean};
  version: 1;
  librarySort?: "自动" | "最近添加" | "标题顺序";
  papers: Paper[];
  files: Record<string, Attachment>;
  notes: Note[];
  projects: Project[];
  cells: Cell[];
  reading: Record<string, Jump & { updated: number; zoom?: number }>;
}
export type Change = (fn: (draft: Workspace) => void) => Promise<void>;
export function emptyWorkspace(): Workspace {
  return {
    version: 1,
    papers: [],
    files: {},
    notes: [],
    projects: [],
    cells: [],
    reading: {},
  };
}
