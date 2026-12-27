import { useEffect, useMemo, useState } from "react";
import { BookOpen, Download, FilePenLine, Plus, Save } from "lucide-react";
import type { Change, Note, Paper, Workspace } from "./model";
import { openReaderTab } from "./readerNavigation";
import Markdown from "./Markdown";
import { researchFields, type ResearchQuestion, validQuestion } from "./researchTypes";
import "./research-notes.css";

type Props = {
  ws: Workspace; paper: Paper; libraryId: string; hash: string; analysis: string;
  change: Change; notify: (text: string) => void; onCite: (page: number, quote?: string) => void;
};
type Draft = { kind: "question"; card: ResearchQuestion } | { kind: "note"; note: Note };
const fields = Object.keys(researchFields) as (keyof typeof researchFields)[];
const unique = (values: string[]) => [...new Set(values)];
const toggle = (ids: string[], id: string) => ids.includes(id) ? ids.filter(i=>i!==id) : [...ids, id];

function download(title: string, markdown: string) {
  const link = document.createElement("a");
  link.download = title.replace(/[<>:"/\\|?*\n\r]/g, "-").slice(0, 68) + ".md";
  link.href = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

function cardText(q: ResearchQuestion, ws: Workspace) {
  const names = q.paperIds.map(id => ws.papers.find(p => p.id === id)?.title);
  const refs = ws.notes.filter(n => q.sourceIds.includes(n.id)).map(n => {
    const title = ws.papers.find(p => p.id === n.paperId)?.title;
    return "- " + title + " · 第 " + n.source!.page + " 页 · " + n.source!.hash.slice(0, 12) +
      "\n\n  " + [n.source!.quote, n.body].filter(Boolean).join("\n\n  ");
  });
  return [
    "# " + q.question, q.origin,
    ...fields.slice(1).filter(k => q[k]).map(k => "## " + researchFields[k] + "\n\n" + q[k]),
    "## 相关文献\n\n- " + names.join("\n- "),
    refs.length ? "## 关联证据\n\n" + refs.join("\n\n") : "",
  ].filter(Boolean).join("\n\n");
}

function blank(paperId: string): ResearchQuestion {
  return {
    id: crypto.randomUUID(), updated: 0, origin: "个人想法", paperIds: [paperId], projectIds: [], sourceIds: [],
    question: "", motivation: "", hypothesis: "", experiment: "", baseline: "", metrics: "", resources: "", risks: "", stop: "",
  };
}

function ideaSection(text: string) {
  const lines = text.split("\n");
  const at = lines.findIndex(s => /^#{1,5}\s+.*(研究机会|研究启发|研究设想|选题建议|研究方向|潜在选题)/.test(s));
  if (at < 0) return "";
  const level = lines[at].indexOf(" ");
  const body = lines.slice(at + 1);
  const end = body.findIndex(s => /^#+\s/.test(s) && (s.indexOf(" ") <= level || s.includes("分类建议")));
  return body.slice(0, end < 0 ? undefined : end).join("\n").trim();
}

// Accept a question heading or the numbered bold questions in older readings.
// Free-form prose stays together. Never turn experimental steps into separate ideas.
function proposals(text: string) {
  const body = ideaSection(text);
  if (!body) return [];
  const titles = [...body.matchAll(/^(?:#{2,6}\s+|\d+[.)、]\s+\*\*)([^\n]+?[？?])(?:\*\*)?(?=\s|$)/gm)];
  if (!titles.length) return [{ question:"", body, intro:"" }];
  const intro = body.slice(0,titles[0].index).trim();
  return titles.map((title,i) => ({
    question: title[1].replace(/^\*\*|^\d+[.)、]\s*/g,"").trim(),
    body: body.slice(title.index!+title[0].length,titles[i+1]?.index).trim(),
    intro,
  }));
}

// Only populate fields the author explicitly labelled. Other prose and its
// citations remain in the motivation, ready for the reader to edit.
function proposalDraft(idea: ReturnType<typeof proposals>[number]) {
  const data: Partial<ResearchQuestion> = {question:idea.question};
  for (const paragraph of idea.body.split(/\n(?:\s*\n|(?=(?:[-*]\s+)?\*{0,2}[^：:* \n]{2,6}\*{0,2}[：:]))/)) {
    const match=/^(?:[-*]\s+)?(\*\*)?([^：:* \n]{2,6})(\*\*)?[:：]\s*/.exec(paragraph);
    const field=fields.find(k=>k!=="question" && researchFields[k]===match?.[2]);
    const key=field || "motivation";
    let value=paragraph;
    if (field && match) {
      value=paragraph.slice(match[0].length);
      if (match[1] && !match[3]) value=value.replace("**","").trim();
    }
    data[key]=[data[key],value].filter(Boolean).join("\n\n");
  }
  return data;
}

export default function ResearchNotes({ ws, paper, libraryId, hash, analysis, change, notify, onCite }: Props) {
  const key = "ydt-thought:" + libraryId + ":" + paper.id + ":" + hash;
  const [draft, setDraft] = useState<Draft | null>(() => {
    try { return JSON.parse(sessionStorage.getItem(key) || "null"); } catch { return null; }
  });
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [section, setSection] = useState("");
  const [error, setError] = useState("");
  const q = draft?.kind === "question" ? draft.card : undefined;
  const note = draft?.kind === "note" ? draft.note : undefined;
  const mine = ws.notes.filter(n => n.paperId === paper.id && n.kind !== "bookmark" &&
    (!n.source || n.source.hash === hash));
  const questions = ws.research?.filter(item => item.paperIds.includes(paper.id)) ?? [];
  const atlas = ws.atlas?.questions || [];
  const atlasCode = (s: string) => /^#(\d{3}b?)\b/.exec(s)?.[1];
  const mentions = (r: Record<string,string>) => [atlasCode(r.论文1), atlasCode(r.论文2)];
  const found = atlas.filter(r => !filter || Object.values(r).join(" ").toLowerCase().includes(filter.toLowerCase()));
  const relevant = (r: Record<string,string>) => !!paper.atlas?.编号 && mentions(r).includes(paper.atlas.编号);
  const ideas = useMemo(() => proposals(analysis), [analysis]);
  const [choice, choose] = useState(0);
  const idea = ideas[choice] ?? ideas[0];
  const sections = [...analysis.matchAll(/^#{1,5}\s+(.+)$/gm)].map(m=>m[1]);
  const related = ws.papers.filter(p=>p.id!==paper.id && !p.inbox).map(p=>{
    const labels = p.tags.filter(t=>paper.tags.includes(t));
    if (p.category && p.category === paper.category) labels.push(p.category);
    if (p.atlas?.编号 && atlas.some(r=>relevant(r) && mentions(r).includes(p.atlas!.编号)))
      labels.unshift("同一候选问题");
    return { p, labels };
  }).filter(r=>r.labels.length).sort((a,b)=>b.labels.length-a.labels.length).slice(0,5);

  useEffect(() => {
    try {
      if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
      else sessionStorage.removeItem(key);
    } catch {
      if (draft) setError("暂存失败。切换页面前请保存编辑内容。");
    }
    if (!draft) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener("beforeunload",warn);
    return () => window.removeEventListener("beforeunload",warn);
  }, [key, draft]);

  function edit(value: Draft | null) {
    setError(""); setFilter(""); setPreview(false); setQuery(""); setSection(""); setDraft(value);
  }
  function patch(values: Partial<ResearchQuestion>) {
    if (q) setDraft({ kind: "question", card: { ...q, ...values } });
  }
  function patchNote(values: Partial<Note>) {
    if (note) setDraft({ kind:"note", note: { ...note, ...values } });
  }
  function start(values: Partial<ResearchQuestion> = {}) {
    edit({ kind: "question", card: { ...blank(paper.id), ...values } });
  }
  function fromAtlas(r: Record<string,string>) {
    const ids = ws.papers.filter(p=>p.atlas?.编号 && mentions(r).includes(p.atlas.编号)).map(p=>p.id);
    start({ origin: "手册 " + r.编号 + " · " + r.具体切口 + " · 待验证",
      paperIds: unique([paper.id,...ids]), question: r.研究问题,
      motivation: [r.待分辨的因素, ...[1,2].map(n=>[r["论文"+n], r["证据"+n], "第 "+r["PDF页序"+n]+" 页"].join(" · "))].join("\n\n"),
      experiment: r.首个对照, metrics: r.主指标与分母, stop: r.何时改判,
      resources: [r.起步方式, r.实验场景].filter(Boolean).join(" · ") });
  }
  async function save() {
    if (!draft || busy) return;
    setBusy(true);
    try {
      await change(ws => {
        const conflict = () => { throw new Error("内容已在其他窗口更新，请保留当前草稿并核对新版本。"); };
        if (draft.kind === "question") {
          const row = draft.card;
          if (!validQuestion(ws, row)) throw new Error("请填写研究问题，并检查论文、项目及证据链接。");
          const list = ws.research ??= [];
          const index = list.findIndex(r => r.id === row.id);
          if ((list[index]?.updated ?? 0) !== row.updated) conflict();
          const saved = { ...row, updated: Date.now() };
          if (index < 0) list.unshift(saved); else list[index] = saved;
        } else {
          const row = draft.note;
          if (!row.body.trim()) throw new Error("请输入笔记内容。");
          if (!ws.papers.some(p => p.id === paper.id && p.files.includes(hash)) ||
            (row.projectId && !ws.projects.some(p => p.id === row.projectId))) throw new Error("论文或项目已变化，请重新核对。");
          const index = ws.notes.findIndex(n=>n.id===row.id);
          if ((ws.notes[index]?.updated ?? 0) !== row.updated) conflict();
          const saved = { ...row, updated: Date.now() };
          if (index < 0) ws.notes.unshift(saved); else ws.notes[index] = saved;
        }
      });
      notify(q ? "已保存研究问题" : "已保存个人笔记");
      edit(null);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  function citation(n: Note) {
    if (!n.paperId || !n.source) return null;
    const { source, paperId } = n;
    return <button className="rq-source" onClick={() => {
      if (source.hash === hash) onCite(source.page, source.quote);
      else openReaderTab(libraryId,paperId,source,true);
    }}><BookOpen />第 {source.page} 页 · {ws.papers.find(p=>p.id===paperId)?.title}</button>;
  }
  const noteMarkdown = note && note.body + (note.source ?
    "\n\n> " + (note.source.quote || "") + "\n\n" + paper.title + " · 第 " + note.source.page + " 页 · " + hash.slice(0,12) : "");
  const current = q ? cardText(q, ws) : noteMarkdown || "";
  const header = <div className="rq-heading"><h2>{draft ? (q ? "研究问题" : "个人笔记") : "选题与笔记"}</h2>
    {draft ? <>
      <button onClick={()=>setPreview(!preview)}>{preview ? "继续编辑" : "预览"}</button>
      <button onClick={()=>download(q?.question || paper.title,current)}><Download/>导出</button>
    </> : <>
      <button onClick={()=>edit({ kind:"note", note:{id:crypto.randomUUID(),updated:0,kind:"note",body:"",paperId:paper.id} })}><FilePenLine/>写笔记</button>
      <button className="study-primary" onClick={()=>start()}><Plus/>研究问题</button>
    </>}
  </div>;

  if (draft) return <div className="rq">
    {header}
    <fieldset disabled={busy}>
      {preview ? <Markdown text={current} onCite={onCite}/> : q ?
        <>
          <small>{q.origin} · 只有研究问题必填，其他字段可稍后补充。</small>
          {fields.map(k=><label className="rq-field" key={k}>{researchFields[k]}
            <textarea value={q[k]} rows={k==="experiment" || k==="motivation" ? 4 : 2}
              onChange={e=>patch({[k]:e.target.value})}/>
          </label>)}
          <details open><summary>相关论文 · {q.paperIds.length}</summary>
            <input type="search" placeholder="查找要关联的论文" value={query} onChange={e=>setQuery(e.target.value)}/>
            <div className="rq-list">{ws.papers.filter(p=>q.paperIds.includes(p.id) ||
              (!p.inbox && p.title.toLowerCase().includes(query.toLowerCase())))
              .sort((a,b)=>Number(q.paperIds.includes(b.id))-Number(q.paperIds.includes(a.id)))
              .map(p=><label key={p.id}><input type="checkbox" checked={q.paperIds.includes(p.id)}
                disabled={p.id===paper.id} onChange={()=>{
                  const paperIds = toggle(q.paperIds,p.id);
                  patch({paperIds,sourceIds:q.sourceIds.filter(id=>ws.notes.some(n=>n.id===id && n.paperId && paperIds.includes(n.paperId)))});
                }}/>{p.title}</label>)}</div>
          </details>
          <details open><summary>关联证据 · {q.sourceIds.length}</summary>
            <small>选中相关论文中已有的原文批注。可先在 PDF 中高亮或摘录。</small>
            {ws.notes.filter(n=>n.paperId && n.kind !== "bookmark" && n.source && q.paperIds.includes(n.paperId))
              .map(n=><label key={n.id}><input type="checkbox" checked={q.sourceIds.includes(n.id)}
                onChange={()=>patch({sourceIds:toggle(q.sourceIds,n.id)})}/>{ws.papers.find(p=>p.id===n.paperId)?.title}
                {" · 第 "}{n.source!.page} 页 · {n.body || n.source!.quote || "原文批注"}</label>)}
          </details>
          <details open><summary>关联项目 · {q.projectIds.length}</summary>
            {!ws.projects.length && <small>可在工作台的「项目」中创建。</small>}
            {ws.projects.map(p=><label key={p.id}><input type="checkbox" checked={q.projectIds.includes(p.id)}
              onChange={()=>patch({projectIds:toggle(q.projectIds,p.id)})}/>{p.name}</label>)}
          </details>
        </> : note && <>
          {citation(note)}
          <label className="rq-field">Markdown 笔记
            <textarea value={note.body} rows={10} onChange={e=>patchNote({body:e.target.value})}/>
          </label>
          {sections.length>0 && <div className="rq-inline">
            <select aria-label="关联研读章节" value={section} onChange={e=>setSection(e.target.value)}>
              <option value="">选择研读章节</option>
              {sections.map((title,i)=><option value={title} key={i}>{title}</option>)}
            </select>
            <button disabled={!section} onClick={()=>patchNote({body:(note.body+
              "\n\n> 研读稿 · " + section + " · " + hash.slice(0,12)).trim()})}>插入章节出处</button>
          </div>}
          <label className="rq-field">关联项目<select value={note.projectId || ""} onChange={e=>patchNote({projectId:e.target.value || undefined})}>
            <option value="">无关联项目</option>{ws.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
        </>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <div className="rq-actions"><button disabled={busy} onClick={()=>edit(null)}>取消编辑</button>
      <button className="study-primary" disabled={busy} onClick={save}><Save/>{q ? "保存研究问题" : "保存笔记"}</button>
    </div>
  </div>;

  const imported = mine.filter(n => n.id.startsWith("md-"));
  const personal = mine.filter(n => !n.id.startsWith("md-"));
  function noteRow(n: Note) {
    return <details key={n.id}>
      <summary>{(n.id.startsWith("md-") ? n.body.split("\n",1)[0].replace(/^#+\s*/,"") :
        n.body || n.source?.quote || "原文批注").slice(0,90)}</summary>
      {citation(n)}
      <Markdown text={n.body} onCite={onCite}/>
      <button onClick={()=>edit({ kind:"note",note:n })}>编辑笔记</button>
      <button onClick={()=>start({ motivation:n.body,sourceIds:n.source?[n.id]:[] })}>转为研究问题</button>
      <button onClick={()=>download(paper.title,n.body)}>导出笔记</button>
    </details>;
  }

  return <div className="rq">
    {header}
    <section className="rq-idea">
      <h3>研究启发 · 待验证</h3>
      {idea ? <>
        {idea.intro && <Markdown text={idea.intro} onCite={onCite}/>}
        {ideas.length>1 ? <div className="rq-choices" role="group" aria-label="选择研究问题">
          {ideas.map((item,i)=><button key={i} aria-pressed={item===idea} onClick={()=>choose(i)}>
            <span>{i+1}</span>{item.question}
          </button>)}
        </div> : idea.question && <h4>{idea.question}</h4>}
        <Markdown text={idea.body} onCite={onCite}/>
        <button onClick={()=>start({ origin:"研读稿建议 · " + hash.slice(0,12) + " · 待验证", ...proposalDraft(idea) })}><Plus/>由此创建研究问题</button></>
        : <p>可从论文的失败案例、未验证的假设或实验条件出发，记录一个能用对照实验检验的问题。</p>}
    </section>
    <h3>我的研究问题 · {questions.length}</h3>
    {!questions.length && <small>使用上方「研究问题」按钮建立第一张卡片。</small>}
    {questions.map(item=><details key={item.id}>
      <summary>{item.question}</summary>
      <Markdown text={cardText(item,ws)} onCite={item.paperIds[0]===paper.id ? onCite : undefined}/>
      {ws.notes.filter(n=>item.sourceIds.includes(n.id)).map(n=><div key={n.id}>{citation(n)}</div>)}
      <button onClick={()=>edit({kind:"question",card:item})}>编辑问题</button>
      <button onClick={()=>download(item.question,cardText(item,ws))}>导出问题</button>
    </details>)}
    {imported.length > 0 && <>
      <h3>配套 Markdown 笔记 · {imported.length}</h3>
      {imported.map(noteRow)}
    </>}
    <h3>个人笔记与批注 · {personal.length}</h3>
    {!personal.length && <small>可用 Markdown 记录判断，也可以先在原文选中段落。</small>}
    {personal.map(noteRow)}
    {atlas.length>0 && <details>
      <summary>选题手册 · {atlas.filter(relevant).length} 条关联 / 全部 {atlas.length} 条</summary>
      <input type="search" placeholder="搜索研究问题、论文或实验" value={filter} onChange={e=>setFilter(e.target.value)}/>
      {found.sort((a,b)=>Number(relevant(b))-Number(relevant(a))).map(r=><details key={r.编号}>
        <summary>{relevant(r) ? "本篇 · " : ""}{r.编号} · {r.具体切口}</summary>
        <p>{r.研究问题}</p><small>{r.论文1} · {r.论文2}</small>
        <p>{r.首个对照}</p><p>{r.主指标与分母}</p><p>{r.何时改判}</p>
        <button onClick={()=>fromAtlas(r)}>使用此问题与对照</button>
      </details>)}
    </details>}
    {related.length>0 && <section>
      <h3>相关文献</h3>
      {related.map(({p,labels})=><div key={p.id} className="rq-related">
        <button onClick={()=>openReaderTab(libraryId,p.id,undefined,true)}>{p.title}</button>
        <small>{labels.slice(0,4).join(" · ")}</small>
        <button onClick={()=>start({ paperIds:[paper.id,p.id] })}>关联研究问题</button>
      </div>)}
    </section>}
  </div>;
}
