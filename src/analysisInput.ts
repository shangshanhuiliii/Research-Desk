import { withText } from "./pageText";
import type { Attachment } from "./model";
import { arxivId } from "./arxiv.mjs";
import { digest, getLibraryFile } from "./storage";
import { loadPdf } from "./pdf";

export const inputNames = {
  auto:"智能选择", text:"逐页全文", illustrated:"全文＋关键页图", pdf:"完整 PDF", arxiv:"arXiv 在线读取",
};
export type InputChoice = keyof typeof inputNames;
export type Delivery = Exclude<InputChoice,"auto">;
export type InputPlan = {
  inputKind: Delivery;
  inputHash?: string;
  imagePages?: number[];
  arxiv?: string;
};
export type Prepared = {
  plan: InputPlan;
  why: string;
  chars?: number;
  // Keep the existing immutable index, not a second copy of every paper.
  texts?: string[];
  indexFile?: Attachment;
};

export function pagedText(texts:string[]) {
  return texts.map((text,i)=>"[PDF 第 "+(i+1)+" 页]\n"+text.trim()).join("\n\n");
}

function pinnedArxiv(file:Attachment) {
  const known=[arxivId(file.arxiv),arxivId(file.publication?.arxiv)].filter(Boolean);
  const matches=file.texts?.[0]?.matchAll(/\barxiv\s*:\s*(\d{4}\.\d{4,5}v[1-9]\d*)\b(?=\s*(?:\[|$))/gim);
  const ids = new Set(Array.from(matches??[], m=>m[1].toLowerCase()));
  const [v]=ids;
  return ids.size===1 && arxivId(v) && known.every(id=>id===arxivId(v)) ? v : "";
}

function weak(text:string) {
  // Mathematical symbols and axis ticks are normal on a readable page.
  const letters=text.replace(/[^\p{L}\p{N}]/gu,"").length;
  if(letters<45)return true;
  const broken=text.match(/\ufffd|[\ue000-\uf8ff]|\(cid:\d+\)/gi)?.length??0;
  if(broken>=6 && broken>letters*0.02)return true;
  const fragments=text.match(/^[ \t\d.+−=±×<>∑∫√α-ω]{1,5}$/gm)?.length??0;
  return fragments>=12 && fragments>letters*0.05;
}

function keyPages(texts:string[], weakPages:number[]) {
  const picked = new Set(weakPages);
  // Prefer figure captions for mechanisms and table captions for results.
  // Reserve an ablation page before choosing the main comparison, since the
  // same page may contain both. Fall back to section text for unlabelled PDFs.
  const topics=[
    {caption:/^(?:fig|图)/i, words:/架构|框架|流程|概览|overview|architecture|framework|pipeline|on-policy|workflow|training procedure|system design/i},
    {caption:/^(?:table|表)/i, words:/消融|敏感性|ablation|sensitivity|component analysis/i},
    {caption:/^(?:table|表)/i, words:/主实验|结果|results?|performance|accuracy/i},
  ];
  const captions=texts.map(text=>text.match(/(?:\b(?:fig(?:ure)?\.?|table)|图|表)\s*(?:[A-Z]\.)?[\d一二三四五六七八九]+\s*[.:：][^\n]{0,120}/gi)??[]);
  for(const {caption,words} of topics) {
    if(picked.size>=3)break;
    const scores=texts.map((text,i)=>{
      if(picked.has(i+1))return -1;
      const relevant=captions[i].filter(line=>caption.test(line));
      const hit=relevant.some(line=>words.test(line));
      // Do not let a late appendix win just because it has more captions.
      return (hit?8:0)+(relevant.length?2:0)+(words.test(text)?4:0);
    });
    const best=Math.max(...scores);
    if(best>0)picked.add(scores.indexOf(best)+1);
  }
  for(let n=1;picked.size<3 && n<=texts.length;n++)picked.add(n);
  return [...picked].sort((a,b)=>a-b);
}

// A manual selection is strict. Only auto may change material before confirmation.
export async function prepareInput(file:Attachment, choice:InputChoice):Promise<Prepared | {skip:string}> {
  if(choice==="pdf")return {plan:{inputKind:"pdf"},why:"按指定方式发送原文件"};
  const indexed = file.pageIndex ? file : undefined;
  file=await withText(file,false);
  if(choice==="arxiv"){
    const arxiv=pinnedArxiv(file);
    return arxiv ? {plan:{inputKind:"arxiv",arxiv},why:"按首页版本标记读取公开原文"}
      : {skip:"未能从首页确认唯一且与题录一致的 arXiv 版本，请换用本地材料。"};
  }
  const fallback=(why:string)=>choice==="auto" ? {plan:{inputKind:"pdf" as const},why} : {skip:why+"，请检查索引或改选完整 PDF。"};
  const texts=file.texts;
  if(file.indexing!=="ready" || texts?.length!==file.pages)return fallback("逐页文字索引未就绪");
  const poor:number[]=[];
  let readable=0;
  for(let i=0;i<file.pages;i++){
    if(typeof texts[i]!=="string")return fallback("逐页索引缺页");
    if(weak(texts[i])) poor.push(i+1);
    else readable++;
  }
  if(!readable || poor.length>3)return fallback("有 "+poor.length+" 页缺字或文字稀少");
  if(choice==="text" && poor.length)return {skip:"第 "+poor.join("、")+" 页文字不完整，请核对后改用图文或 PDF。"};
  const illustrated=choice==="illustrated" || poor.length>0;
  const text=pagedText(texts);
  if(text.length>1_000_000)return fallback("逐页文字超过 100 万字符，未截断");
  const plan:InputPlan={inputKind:illustrated?"illustrated":"text",inputHash:await digest(new Blob([text]))};
  if(illustrated)plan.imagePages=choice==="illustrated"?keyPages(texts,poor):poor;
  return {plan,...(indexed?{indexFile:indexed}:{texts}),chars:text.length,why:poor.length?"补充文字稀少或异常的页面":illustrated?"按图表标题、方法、结果和消融选页":"各页均有可用文字"};
}

export async function pageImages(library:string,hash:string,numbers:number[]) {
  const file=await getLibraryFile(library,hash);
  if(await digest(file)!==hash)throw Error("原文件已变化，未生成页图。");
  const pdf=await loadPdf(file);
  const images:{page:number;url:string}[]=[];
  try {
    for(const n of numbers){
      const page=await pdf.getPage(n);
      const canvas=document.createElement("canvas");
      try {
        const size=page.getViewport({scale:1});
        const viewport=page.getViewport({scale:1600/Math.max(size.width,size.height)});
        canvas.width=Math.ceil(viewport.width);
        canvas.height=Math.ceil(viewport.height);
        await page.render({canvasContext:canvas.getContext("2d")!,viewport}).promise;
        images.push({page:n,url:canvas.toDataURL("image/jpeg",0.9)});
      } finally {canvas.width=canvas.height=0;page.cleanup();}
    }
    return images;
  } finally {await pdf.destroy();}
}

export async function inputPayload(library:string,hash:string,prepared:Prepared) {
  const {plan}=prepared;
  if(plan.inputKind==="pdf")return getLibraryFile(library,hash);
  if(plan.inputKind==="arxiv")return {arxiv:plan.arxiv};
  const text=await checkedText(prepared, library, hash);
  return {text,...(plan.imagePages && {images:await pageImages(library,hash,plan.imagePages)})};
}

export async function checkedText(prepared:Prepared,library:string,hash:string) {
  const {plan,indexFile}=prepared;
  if(indexFile && (indexFile.pageIndex?.library!==library || indexFile.hash!==hash)) throw Error('预览版本已变化。');
  const text=pagedText(indexFile ? (await withText(indexFile,false)).texts : prepared.texts!);
  if(await digest(new Blob([text]))!==plan.inputHash)throw Error("预览后文字已变化，请重新预览。");
  return text;
}
