import { useMemo, useRef, useState } from "react";
import { ArrowUpRight, BookOpen, FolderOpen, LibraryBig, Search } from "lucide-react";
import { importAtlas, previewAtlas, type AtlasPreview } from "./atlas";
import "./atlas-import.css";
import { usePublications } from "./publications";

type Props = {
  notify: (text: string) => void;
  onDone: (id: string, fresh:boolean) => void;
  disabled?: boolean;
  onBusy?:(state:boolean)=>void;
  osu?: Record<string,string>[];
};

function ExtendedIndex({items}: {items: NonNullable<Props["osu"]>}) {
  const [q,setQ] = useState("");
  const [limit,setLimit] = useState(10);
  const matches = useMemo(() => {
    const terms = q.toLowerCase().trim().split(/\s+/);
    return items.filter(row => {
      const text = Object.values(row).join(" ").toLowerCase();
      return terms.every(t => text.includes(t));
    });
  }, [q,items]);
  return <details className="atlas-index">
    <summary>OSU 扩展题录 · {items.length} 条</summary>
    <label><Search size={16}/><input type="search" placeholder="检索标题、作者或关键词" value={q}
      onChange={e=>{setQ(e.target.value);setLimit(10)}}/></label>
    <p>共 {matches.length} 条匹配，仅作为题录线索。打开论文链接需联网。</p>
    {matches.slice(0,limit).map((row,i) => <article key={i}>
      {/^https?:\/\//i.test(row.link) ? <a target="_blank" rel="noopener noreferrer" href={row.link}>
        {row.title} <ArrowUpRight size={14}/></a> : row.title}
      <p>{[row.dateISO,row.publisher,row.envs].filter(Boolean).join(" · ")}</p>
      <p>{row.authors}</p>
    </article>)}
    {limit < matches.length && <button onClick={()=>setLimit(n=>n+20)}>再显示 20 条</button>}
  </details>;
}

export default function AtlasImport({notify,onDone,disabled,osu,onBusy}: Props) {
  const publications=usePublications();
  const input=useRef<HTMLInputElement>(null);
  const [preview,setPreview]=useState<AtlasPreview>();
  const [error,setError]=useState("");
  const [progress,setProgress]=useState<{n:number;total:number;label:string}>();
  const locked=!!progress || !!disabled;
  const update=(n:number,total:number,label:string)=>setProgress({n,total,label});
  const inspect=async (files: File[])=>{
    if (!files.length || locked) return;
    setError("");
    setPreview(undefined);
    update(0,1,"读取 Atlas 目录");
    try { setPreview(await previewAtlas(files,update)); }
    catch (e) { setError((e as Error).message); }
    finally { setProgress(undefined); }
  };
  const apply=async()=>{
    if (!preview || locked) return;
    setError("");
    onBusy?.(true);
    update(0,preview.count,preview.existing ? "打开已有文献库" : "准备独立文献库");
    try {
      const id=await importAtlas(preview,update);
      notify(preview.existing ? "已切换到原有 Atlas 库" : "已进入 Atlas，全文索引将在后台继续。");
      setPreview(undefined);
      onDone(id,!preview.existing);
    } catch(e) {onBusy?.(false);setError((e as Error).message);}
    finally {setProgress(undefined);}
  };
  return <section className="atlas-import" aria-labelledby="atlas-import-heading">
    <header>
      <div><h2 id="atlas-import-heading"><LibraryBig size={19}/> GUI Atlas</h2>
        <p>迁移原版资料时，选择含 catalog 和 output 的根目录。导入独立库后将进入左侧的 Atlas。新增论文可直接添加 PDF。</p>
      </div>
      <input hidden ref={el=>{input.current=el;el?.setAttribute("webkitdirectory","")}}
        type="file" multiple onChange={e=>{void inspect(Array.from(e.target.files??[]));e.target.value=""}}/>
      <button type="button" disabled={locked} onClick={()=>input.current?.click()}>
        <FolderOpen size={17}/> 选择 Atlas 目录
      </button>
    </header>
    {progress && <div role="status"><progress max={progress.total} value={progress.n}/>
      {progress.label} · {progress.n} / {progress.total}</div>}
    {error && <p role="alert">{error}</p>}
    {preview && !progress && <div className="atlas-preview">
      <div><strong>{preview.records.length} 篇文献 · {preview.count} 份 PDF · {(preview.bytes/1024**3).toFixed(2)} GiB</strong>
        <p>{preview.questions.length} 个研究问题 · {preview.osu.length} 条扩展题录</p>
        <p>{preview.existing ? "这些附件已经导入，可直接打开已有库。" :
          "SHA-256 校验通过。PDF 将各保存一份在本机文献库和浏览器，导入后继续建立全文索引。"}</p>
        {!preview.existing && <label><input type="checkbox" checked={publications.auto}
          onChange={e=>publications.setAuto(e.target.checked)}/> 新论文自动查询发表信息，向公开题录服务发送题名、作者或编号。</label>}
      </div>
      <button type="button" className="primary" disabled={locked} onClick={apply}>
        <BookOpen size={16}/>{preview.existing ? "打开已有库" : preview.resume || error ? "继续导入" : "导入独立库"}
      </button>
    </div>}
    {!!osu?.length && <ExtendedIndex items={osu}/>}
  </section>;
}
