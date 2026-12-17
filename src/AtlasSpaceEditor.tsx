import { useEffect, useMemo, useRef, useState } from "react";
import { Check, FolderOpen, Search, Trash2, X } from "lucide-react";
import type { Workspace, Change } from "./model";
import { directionCatalog } from "./directions";
import { libraryClassifications, searchText, shortName, unique } from "./atlasView";
import { rememberSpace, saveSpace, type AtlasSpace } from "./atlasSpaces";
import "./AtlasSpaceEditor.css";

type Props = {
  ws: Workspace; change: Change; ids: string[]; close: () => void;
  notify: (s:string) => void; initialName?: string; initialCategories?: Record<string,string>;
  space?: AtlasSpace; libraryId?: string; focusId?: string; onSaved?: (id:string) => void;
};

export default function AtlasSpaceEditor({
  ws, change, ids, close, notify, initialName, initialCategories, space, libraryId, focusId, onSaved
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(initialName ?? space?.name ?? "");
  const [chosen, setChosen] = useState(() => new Set([...space?.paperIds ?? [], ...ids]));
  const [overrides, setOverrides] = useState(initialCategories ?? space?.categories ?? {});
  const [only, setOnly] = useState(!!space || ids.length > 0);
  const [focused, focus] = useState(focusId);
  const [query, setQuery] = useState(""), [topic, setTopic] = useState("");
  const [project, setProject] = useState(""), [tag, setTag] = useState("");
  const [bulk, setBulk] = useState("");
  const [error, setError] = useState(""), [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const classified=useMemo(()=>libraryClassifications(ws),[ws]);
  const topics=unique(ws.papers.map(p=>overrides[p.id]||classified.get(p.id)!.primary));
  const tags=useMemo(()=>unique([...classified.values()].flatMap(v=>v.tags)).sort(),[classified]);
  const directions=unique([...directionCatalog(ws).map(d=>d.name),...topics]);
  const matched = useMemo(() => {
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const projectIds = new Set(ws.projects.find(p => p.id === project)?.paperIds);
    return ws.papers.filter(p => {
      if (focused && p.id!==focused) return false;
      const info=classified.get(p.id)!;
      const direction=overrides[p.id]||info.primary;
      if ((topic && topic !== direction) || (tag && !info.tags.includes(tag)) ||
          (project && !projectIds.has(p.id))) return false;
      if (!terms.length) return true;
      const text = searchText(p,ws)+"\n"+[direction,...info.tags].join("\n").toLowerCase();
      return terms.every(t => /^#\d+$/.test(t)
        ? Number(t.slice(1)) === Number(p.atlas?.编号)
        : text.includes(t));
    });
  }, [ws,classified,overrides,query,topic,tag,project,focused]);
  const rows = only ? matched.filter(p => chosen.has(p.id)) : matched;
  const target = rows.filter(p => chosen.has(p.id));
  const all = rows.length > 0 && rows.length === target.length;
  function setMembership(ids: string[], checked: boolean) {
    setChosen(old => {
      const next = new Set(old);
      for (const id of ids) if (checked) next.add(id); else next.delete(id);
      return next;
    });
  }
  function resetFilters() { focus(undefined); setQuery(""); setTopic(""); setTag(""); setProject(""); }
  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      const id = space?.id ?? crypto.randomUUID();
      await change(draft => {
        if (deleting && space) {
          const current = draft.atlasSpaces?.find(s => s.id === id);
          if (current?.updated !== space.updated) throw Error("专题已更新，请重新打开。");
          draft.atlasSpaces = draft.atlasSpaces!.filter(s => s.id !== id);
        } else {
          saveSpace(draft, {id, name, paperIds:[...chosen], categories:overrides, updated:0}, space);
        }
      });
      const next = deleting ? "" : id;
      if (libraryId) rememberSpace(libraryId, next);
      if (onSaved) onSaved(next);
      else if (libraryId) window.dispatchEvent(new CustomEvent("atlas-space-saved",{detail:{libraryId,id:next}}));
      notify(deleting ? "已删除专题，文献及笔记保留在全库。" :
        "已保存专题「" + name.trim() + "」 · " + chosen.size + " 篇");
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "专题保存失败，请重试。");
      setSaving(false);
    }
  }
  return <dialog className="ga-space-editor" ref={dialog} aria-label={space?"编辑专题":"新建专题"}
    onCancel={e=>{e.preventDefault(); if(!saving) close();}}>
    <header>
      <h2><FolderOpen size={20}/>{space ? "编辑专题" : "新建专题"}</h2>
      <button aria-label="关闭专题编辑器" disabled={saving} onClick={close}><X/></button>
    </header>
    {deleting ? <p>确定删除专题「{space?.name}」和其中的独立方向？原文、收藏及研究笔记将保留。</p> : <>
      <label className="ga-space-name">专题名称
        <input value={name} disabled={saving} autoFocus={!space} onChange={e=>setName(e.target.value)}
          placeholder="例如，用户意图与智能体接管"/>
      </label>
      {focused ? <div className="ga-space-tools">
        正在编辑当前文献的专题方向 <button onClick={()=>focus(undefined)}>显示专题全部文献</button>
      </div> : <div className="ga-space-filters">
        <label><Search/><input type="search" aria-label="专题关键词" placeholder="搜索全库关键词或 #编号"
          value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <select aria-label="按研究方向筛选" value={topic} onChange={e=>setTopic(e.target.value)}>
          <option value="">全部研究方向</option>
          {topics.map(t=><option key={t}>{t}</option>)}
        </select>
        <select aria-label="按项目筛选" value={project} onChange={e=>setProject(e.target.value)}>
          <option value="">全部项目</option>
          {ws.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select aria-label="按标签筛选" value={tag} onChange={e=>setTag(e.target.value)}>
          <option value="">全部标签</option>
          {tags.map(t=><option key={t}>{t}</option>)}
        </select>
      </div>}
      {!focused && <div className="ga-space-tools">
        <button aria-pressed={!only} onClick={()=>setOnly(false)}>在全库中选取 · {matched.length}</button>
        <button aria-pressed={only} onClick={()=>setOnly(true)}>已选文献 · {chosen.size}</button>
        {(query||topic||tag||project) && <button onClick={resetFilters}>重置筛选</button>}
        <label><input type="checkbox" aria-label="全选专题筛选结果" checked={all} disabled={!rows.length}
          ref={el=>{if(el) el.indeterminate=target.length>0 && !all}}
          onChange={e=>setMembership(rows.map(p=>p.id), e.target.checked)}/>全选结果</label>
      </div>}
      {!focused && <div className="ga-space-batch">
        <span>专题方向</span>
        <input aria-label="批量专题方向" list="ga-space-directions" placeholder="自定义方向，留空沿用全库"
          value={bulk} onChange={e=>setBulk(e.target.value)}/>
        <button disabled={!target.length} onClick={()=>setOverrides(prev=>({
          ...prev, ...Object.fromEntries(target.map(p=>[p.id,bulk.trim()]))
        }))}>{bulk.trim()?"应用于":"恢复默认"} {target.length} 篇</button>
      </div>}
      <datalist id="ga-space-directions">{directions.map(t=><option key={t} value={t}/>)}</datalist>
      <div className="ga-space-rows" style={focused?{height:"auto"}:undefined}>
        {rows.map(p=><div key={p.id}>
          <label title={p.title}>
            {!focused && <input type="checkbox" checked={chosen.has(p.id)} aria-label={"纳入专题 "+shortName(p)}
              onChange={e=>setMembership([p.id], e.target.checked)}/>}
            <span><b>{shortName(p)}</b><small>{[p.year,classified.get(p.id)!.primary,p.authors].filter(Boolean).join(" · ")}</small></span>
          </label>
          {chosen.has(p.id) && <input autoFocus={!!focused} aria-label={"专题方向 "+shortName(p)} list="ga-space-directions"
            value={overrides[p.id] || ""} placeholder={classified.get(p.id)!.primary}
            onChange={e=>setOverrides({...overrides,[p.id]:e.target.value})}/>}
        </div>)}
        {!rows.length && <p>{only?"当前范围没有已选文献。":"没有匹配的论文。"}
          <button onClick={()=>{setOnly(false); resetFilters();}}>从全库选择</button></p>}
      </div>
      <p>保存勾选的文献，可随时增减。专题方向只在这里生效，全库的分类、文件与笔记保持不变。</p>
    </>}
    {error && <p role="alert">{error}</p>}
    <footer>
      {space && !deleting && !focused && <button className="ga-space-delete" disabled={saving} onClick={()=>setDeleting(true)}>
        <Trash2/>删除专题</button>}
      <button disabled={saving} onClick={()=>deleting?setDeleting(false):close()}>取消</button>
      <button className="primary" disabled={saving || (!deleting && (!name.trim() || !chosen.size))} onClick={save}>
        <Check/>{deleting?"确认删除":saving?"保存中…":"保存专题"}</button>
    </footer>
  </dialog>;
}
