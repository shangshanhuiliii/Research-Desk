import { Pager, usePageRange, PAGE_SIZE } from "./PageRange";
import {localGuide} from "./noteSources";
import {guardCell,useNoteWriter} from "./noteWriter";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Grid2X2,
  Highlighter,
  Inbox as InboxIcon,
  Link2,
  NotebookPen,
  Pencil,
  Plus,
  Table2,
  Upload,
  X,
} from "lucide-react";
import type {
  Cell,
  Change,
  Jump,
  Note,
  Paper,
  Project,
  Workspace,
} from "./model";
import { cleanLabel, labelKey, splitTags, uniqueLabels } from "./organization";
import { directionCatalog } from "./directions";
import { currentId, syncLibraryFiles } from "./storage";
import { readingChapters, readingLabel } from "./search";
import { openReaderTab } from "./readerNavigation";
import { mergePaperTitles, updatePaperTitles } from "./paperTitles";
import "./collections.css";

interface Props {
  libraryId: string;
  ws: Workspace;
  change: Change;
  openPaper: (id: string, target?: Jump) => void;
  openTopics?: (id:string) => void;
  notify: (message: string) => void;
  projectId: string | null;
  setProjectId: (id: string | null) => void;
  onImport: () => void;
  onFolder: () => void;
}

function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef(
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
      const previous = opener.current;
      if (previous?.isConnected && previous.getClientRects().length)
        previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="coll-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        if (
          e.target === e.currentTarget &&
          (e.clientX < box.left ||
            e.clientX > box.right ||
            e.clientY < box.top ||
            e.clientY > box.bottom)
        )
          close();
      }}
    >
      <div className="coll-split-title">
        <h2>{title}</h2>
        <button className="coll-icon-button" aria-label="关闭" onClick={close}>
          <X size={16} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

function Empty({
  icon = <FolderOpen size={28} />,
  title,
  children,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="coll-empty">
      {icon}
      <strong>{title}</strong>
      {children}
    </div>
  );
}

function saveError(notify: Props["notify"]) {
  return (err: unknown) =>
    notify(err instanceof Error ? err.message : "保存失败，请重试");
}

function noteLabel(note: Note) {
  return (
    note.body.trim().split("\n")[0] ||
    note.source?.quote ||
    (note.kind === "bookmark" ? "页码书签" : "未命名笔记")
  ).slice(0, 75);
}

function belongsToProject(note: Note, project: Project) {
  return (
    note.projectId === project.id ||
    Boolean(note.paperId && project.paperIds.includes(note.paperId))
  );
}

type ProjectTab = "概览" | "论文" | "笔记" | "文献矩阵";
const tabs = [
  ["概览", Grid2X2],
  ["论文", BookOpen],
  ["笔记", NotebookPen],
  ["文献矩阵", Table2],
] as const;
const standardColumns = ["研究问题", "方法", "数据集", "贡献"];
type ProjectView = { tab: ProjectTab; paperId?: string; column?: string };

export function Projects(props: Props) {
  const { ws, projectId, setProjectId, change, notify } = props;
  const project = ws.projects.find((p) => p.id === projectId);
  const [create, setCreate] = useState(false);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  async function createProject() {
    if (!name.trim()) return;
    const next: Project = {
      id: crypto.randomUUID(),
      name: name.trim(),
      description: desc.trim(),
      paperIds: [],
      updated: Date.now(),
    };
    try {
      await change((draft) => {
        draft.projects.unshift(next);
      });
      setCreate(false);
      setName("");
      setDesc("");
      setProjectId(next.id);
      notify("项目已创建");
    } catch (err) {
      saveError(notify)(err);
    }
  }
  if (project)
    return <ProjectDetail key={project.id} {...props} project={project} />;
  return (
    <section className="coll-page">
      <div className="coll-head">
        <div>
          <h1>研究项目</h1>
          <p>{ws.projects.length} 个项目</p>
        </div>
        <button className="coll-btn primary" onClick={() => setCreate(true)}>
          <FolderPlus size={16} />
          新建项目
        </button>
      </div>
      {ws.projects.length ? (
        <div className="coll-grid">
          {[...ws.projects]
            .sort((a, b) => b.updated - a.updated)
            .map((p) => (
              <button
                className="coll-project"
                key={p.id}
                onClick={() => setProjectId(p.id)}
              >
                <span className="coll-project-mark">
                  <Folder size={19} />
                </span>
                <div>
                  <h2>{p.name}</h2>
                  {p.description && <p>{p.description}</p>}
                </div>
                <span className="coll-dim">
                  {p.paperIds.length} 篇论文 ·{" "}
                  {ws.notes.filter((n) => belongsToProject(n, p)).length} 则笔记
                </span>
              </button>
            ))}
        </div>
      ) : (
        <div className="coll-list">
          <Empty title="还没有研究项目">
            <p>创建第一个项目，把同一研究主题的论文放在一起。</p>
          </Empty>
        </div>
      )}
      {create && (
        <Dialog title="新建研究项目" close={() => setCreate(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void createProject();
            }}
          >
            <label className="coll-field">
              项目名称
              <input
                autoFocus
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：图形界面智能体评测"
              />
            </label>
            <label className="coll-field">
              研究目标
              <textarea
                rows={3}
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="可选"
              />
            </label>
            <div className="coll-actions">
              <button
                className="coll-btn"
                type="button"
                onClick={() => setCreate(false)}
              >
                取消
              </button>
              <button className="coll-btn primary" disabled={!name.trim()}>
                创建项目
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </section>
  );
}

function ProjectDetail(props: Props & { project: Project }) {
  const { ws, project, setProjectId, change, openPaper, notify } = props;
  const [view, setView] = useState<ProjectView>({ tab: "概览" });
  const [dimension, setDimension] = useState("");
  const matrixDrafts = useRef(new Map<string, {entry:Cell; base?:Cell}>());
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [scopedNote, setScopedNote] = useState<string | null>(null);
  const papers = project.paperIds
    .map((id) => ws.papers.find((p) => p.id === id))
    .filter((p): p is Paper => Boolean(p));
  const notes = ws.notes.filter((n) => belongsToProject(n, project));
  const choices = ws.papers.filter(
    (p) => !p.inbox && !project.paperIds.includes(p.id),
  );
  const columns = [
    ...new Set([
      ...standardColumns,
      ...(project.columns || []),
      ...ws.cells
        .filter((c) => c.projectId === project.id)
        .map((c) => c.column),
    ]),
  ];
  function addDimension() {
    const name = cleanLabel(dimension);
    if (!name || columns.some(c => labelKey(c) === labelKey(name))) {
      notify("请填写新的比较维度。");
      return;
    }
    void change(draft => {
      const current = draft.projects.find(p => p.id === project.id);
      if (!current) throw new Error("研究项目已变更。");
      current.columns = uniqueLabels([...(current.columns ?? []), name]);
      current.updated = Date.now();
    }).then(() => setDimension("")).catch(saveError(notify));
  }
  function navigate(next: ProjectView) {
    setView(next);
  }
  function addPapers() {
    void change((draft) => {
      const current = draft.projects.find((p) => p.id === project.id);
      if (!current) return;
      current.paperIds = [...new Set([...current.paperIds, ...chosen])];
      current.updated = Date.now();
    })
      .then(() => {
        setAdding(false);
        notify("论文已加入项目");
      })
      .catch(saveError(notify));
  }
  const addButton = (
    <button
      className="coll-btn"
      onClick={() => {
        setChosen([]);
        setFilter("");
        setAdding(true);
      }}
    >
      <Plus size={15} />
      添加论文
    </button>
  );
  const paperList = (items: Paper[]) => (
    <div className="coll-list">
      {items.length ? (
        items.map((p) => (
          <div key={p.id} className="coll-row">
            <FileText size={18} />
            <div className="coll-grow">
              <button
                className="coll-name coll-link"
                onClick={() => openPaper(p.id)}
              >
                {p.title}
              </button>
              <span className="coll-dim">
                {[p.authors, p.year].filter(Boolean).join(" · ") ||
                  "作者待补充"}
              </span>
            </div>
            <button
              className="coll-icon-button"
              title="打开阅读器"
              aria-label={"阅读 " + p.title}
              onClick={() => openPaper(p.id)}
            >
              <ArrowUpRight size={15} />
            </button>
          </div>
        ))
      ) : (
        <Empty icon={<BookOpen size={25} />} title="项目中还没有论文">
          <p>从文献库中选择论文，同一篇论文可以加入多个项目。</p>
        </Empty>
      )}
    </div>
  );
  return (
    <section className="coll-page">
      <div className="coll-crumb">
        <button onClick={() => setProjectId(null)}>研究项目</button>
        <ChevronRight size={13} />
        {project.name}
      </div>
      <div className="coll-head">
        <div>
          <h1>{project.name}</h1>
          {project.description && <p>{project.description}</p>}
        </div>
        {addButton}
      </div>
      <div className="coll-tabs" role="tablist" aria-label="研究项目">
        {tabs.map(([tab, Icon], i) => (
          <button
            key={tab}
            id={"project-tab-" + i}
            role="tab"
            aria-selected={view.tab === tab}
            aria-controls="project-tab-panel"
            tabIndex={view.tab === tab ? 0 : -1}
            className={"coll-tab " + (view.tab === tab ? "active" : "")}
            onKeyDown={(e) => {
              const indices: Record<string, number> = {
                ArrowLeft: (i + tabs.length - 1) % tabs.length,
                ArrowRight: (i + 1) % tabs.length,
                Home: 0,
                End: tabs.length - 1,
              };
              const next = indices[e.key];
              if (next === undefined) return;
              e.preventDefault();
              navigate({ ...view, tab: tabs[next][0] });
              document.getElementById("project-tab-" + next)?.focus();
            }}
            onClick={() => navigate({ ...view, tab })}
          >
            <Icon size={15} />
            {tab}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="project-tab-panel"
        aria-labelledby={
          "project-tab-" + tabs.findIndex(([name]) => name === view.tab)
        }
      >
        {view.tab === "概览" && (
          <div className="coll-columns">
            <div className="coll-section">
              <div className="coll-tools">
                <h2>项目论文</h2>
                <span className="coll-count">{papers.length} 篇</span>
              </div>
              {paperList(papers.slice(0, 5))}
              {papers.length > 5 && (
                <button
                  className="coll-btn"
                  onClick={() => navigate({ ...view, tab: "论文" })}
                >
                  查看全部论文
                </button>
              )}
            </div>
            <div className="coll-panel">
              {!!ws.research?.some(q=>q.projectIds.includes(project.id)) && <>
                <h2>研究问题</h2>
                {ws.research.filter(q=>q.projectIds.includes(project.id)).map(q=>
                  <button key={q.id} className="coll-item" onClick={()=>props.openTopics?.(q.paperIds[0])}>
                    <span className="coll-name">{q.question}</span><ArrowUpRight size={16}/>
                  </button>)}
              </>}
              <h2>最近笔记</h2>
              {notes.length ? (
                [...notes]
                  .sort((a, b) => b.updated - a.updated)
                  .slice(0, 4)
                  .map((n) => (
                    <button
                      key={n.id}
                      className="coll-item"
                      onClick={() => {
                        setScopedNote(n.id);
                        navigate({ ...view, tab: "笔记" });
                      }}
                    >
                      <span className="coll-name">{noteLabel(n)}</span>
                    </button>
                  ))
              ) : (
                <p className="coll-dim">项目笔记与论文批注将显示在这里。</p>
              )}
              <button
                className="coll-btn"
                onClick={() => navigate({ ...view, tab: "笔记" })}
              >
                <NotebookPen size={14} />
                打开笔记
              </button>
            </div>
          </div>
        )}
        {view.tab === "论文" && paperList(papers)}
        {view.tab === "笔记" && (
          <NoteBoard {...props} project={project} initialNote={scopedNote} />
        )}
        {view.tab === "文献矩阵" && (
          <>
            <div className="coll-tools">
              <span className="coll-dim">
                {papers.length} 篇论文 · {columns.length} 个维度
              </span>
              <input className="coll-filter" aria-label="比较维度" placeholder="例如，接管后如何恢复" maxLength={80}
                value={dimension} onChange={e => setDimension(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) addDimension(); }}/>
              <button className="coll-btn" disabled={!dimension.trim()} onClick={addDimension}><Plus size={14}/>添加维度</button>
            </div>
            {papers.length ? (
              <div className="coll-matrix">
                <table>
                  <thead>
                    <tr>
                      <th>论文</th>
                      {columns.map((c) => (
                        <th key={c}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {papers.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <button
                            className="coll-link coll-name"
                            onClick={() => openPaper(p.id)}
                          >
                            {p.title}
                          </button>
                        </td>
                        {columns.map((column) => {
                          const cell = ws.cells.find(
                            (c) =>
                              c.projectId === project.id &&
                              c.paperId === p.id &&
                              c.column === column,
                          );
                          const active =
                            view.paperId === p.id && view.column === column;
                          return (
                            <td key={column}>
                              <button
                                aria-label={p.title + " / " + column}
                                className={
                                  "coll-cell " + (active ? "active" : "")
                                }
                                onClick={() =>
                                  navigate({
                                    tab: "文献矩阵",
                                    paperId: p.id,
                                    column,
                                  })
                                }
                              >
                                {cell?.body || (
                                  <span className="coll-dim">填写</span>
                                )}
                                {cell && (
                                  <span className="coll-dim">
                                    {cell.personal ? "个人判断" : "原文依据"} ·{" "}
                                    {cell.sources.length} 处来源{cell.reading && " · 已关联研读稿"}
                                  </span>
                                )}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="coll-list">
                <Empty
                  icon={<Table2 size={25} />}
                  title="添加论文后即可填写矩阵"
                >
                  {addButton}
                </Empty>
              </div>
            )}
            {view.paperId &&
              view.column &&
              papers.some((p) => p.id === view.paperId) && (
                <MatrixEditor
                  key={view.paperId + view.column}
                  {...props}
                  project={project}
                  matrixDrafts={matrixDrafts.current}
                  paper={papers.find((p) => p.id === view.paperId)!}
                  column={view.column}
                  close={() => navigate({ tab: "文献矩阵" })}
                />
              )}
          </>
        )}
      </div>
      {adding && (
        <Dialog title="添加项目论文" close={() => setAdding(false)}>
          <label className="coll-field">
            筛选文献库
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="标题或作者"
            />
          </label>
          <div className="coll-list-scroll">
            {choices
              .filter((p) =>
                ([p.title, p.titleZh, p.authors].join(" "))
                  .toLocaleLowerCase()
                  .includes(filter.trim().toLocaleLowerCase()),
              )
              .map((p) => (
                <label className="coll-choice" key={p.id}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(p.id)}
                    onChange={(e) =>
                      setChosen(
                        e.target.checked
                          ? [...chosen, p.id]
                          : chosen.filter((id) => id !== p.id),
                      )
                    }
                  />
                  {p.title}
                </label>
              ))}
            {!choices.length && (
              <p className="coll-dim">文献库里没有可添加的论文。</p>
            )}
          </div>
          <div className="coll-actions">
            <button
              className="coll-btn primary"
              disabled={!chosen.length}
              onClick={addPapers}
            >
              添加所选论文（{chosen.length}）
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

function isSourceOfPaper(note: Note, paper: Paper) {
  return (
    note.kind !== "bookmark" &&
    note.paperId === paper.id &&
    note.source &&
    paper.files.includes(note.source.hash)
  );
}
function MatrixEditor({
  ws, libraryId,
  change,
  project,
  paper,
  column,
  openPaper,
  notify,
  close,
  matrixDrafts,
}: Props & {
  project: Project;
  paper: Paper;
  column: string;
  close: () => void;
  matrixDrafts: Map<string, {entry:Cell; base?:Cell}>;
}) {
  const cellKey = JSON.stringify([libraryId,project.id, paper.id, column]);
  const existing = ws.cells.find(
    (c) =>
      c.projectId === project.id &&
      c.paperId === paper.id &&
      c.column === column,
  );
  const held=matrixDrafts.get(cellKey);
  const base=useRef(held?held.base:existing);
  const [error,setError]=useState("");
  const [entry, setEntry] = useState<Cell>(
    () =>
      held?.entry ||
      existing || {
        projectId: project.id,
        paperId: paper.id,
        column,
        body: "",
        personal: false,
        sources: [],
      },
  );
  const [pick, setPick] = useState(false);
  const parts = [...readingChapters(paper)];
  const choices = ws.notes.filter((n) => isSourceOfPaper(n, paper));
  const sources = entry.sources.map((id) => choices.find((n) => n.id === id));
  function edit(patch: Partial<Cell>) {
    const next = { ...entry, ...patch };
    matrixDrafts.set(cellKey, {entry:next,base:base.current});
    setEntry(next);
  }
  function persist() {
    const next = { ...entry, body: entry.body.trim() };
    void change((draft) => {
      const currentPaper = draft.papers.find((p) => p.id === paper.id);
      if (
        !currentPaper ||
        entry.sources.some(
          (id) =>
            !draft.notes.some(
              (n) => n.id === id && isSourceOfPaper(n, currentPaper),
            ),
        )
      ) {
        throw new Error("该论文的原文来源已变化，请重新选择来源。");
      }
      const i = draft.cells.findIndex(
        (c) =>
          c.paperId === paper.id &&
          c.projectId === project.id &&
          c.column === column,
      );
      guardCell(draft.cells[i],base.current);
      if (i < 0) draft.cells.push(next);
      else draft.cells[i] = next;
      const active = draft.projects.find((p) => p.id === project.id);
      if (active) active.updated = Date.now();
    })
      .then(() => {
        base.current=next;
        const latest=matrixDrafts.get(cellKey);
        if(latest?.entry===entry)matrixDrafts.delete(cellKey);
        else if(latest)latest.base=next;
        setError("");
        notify("矩阵单元格已保存");
      })
      .catch(e=>{setError(e.message);saveError(notify)(e);});
  }
  return (
    <div className="coll-panel coll-matrix-edit" aria-label="编辑矩阵单元格">
      <div className="coll-split-title">
        <h2>{column}</h2>
        <button
          className="coll-icon-button"
          aria-label="关闭单元格"
          onClick={close}
        >
          <X size={15} />
        </button>
      </div>
      {error && <p role="alert">{error} <button onClick={()=>{matrixDrafts.delete(cellKey);close();}}>放弃本格草稿并关闭</button></p>}
      <p className="coll-dim">{paper.title}</p>
      <label className="coll-field">
        矩阵内容
        <textarea
          rows={3}
          value={entry.body}
          onChange={(e) => edit({ body: e.target.value })}
          placeholder="记录比较结果或个人判断"
        />
      </label>
      {parts.length > 0 && <label className="coll-field">
        关联研读章节（分析意见，需另附原文或标为个人判断）
        <select value="" onChange={e => {
          const selected = parts[Number(e.target.value)];
          if (!selected || !e.target.value) return;
          const snippet = selected.snippet.slice(0, 360);
          edit({ reading: {...selected, snippet}, body: entry.body || snippet });
        }}>
          <option value="">选择章节，可填入空白单元格</option>
          {parts.map((part,i) => <option key={i} value={i}>
            {readingLabel(part)} · {part.hash.slice(0,8)}
          </option>)}
        </select>
      </label>}
      {entry.reading && <div className="coll-tools">
        <button className="coll-link" onClick={() => {
          if (entry.reading && !openReaderTab(libraryId, paper.id, undefined, entry.reading))
            notify("请允许研读台打开新标签页。");
        }}>{readingLabel(entry.reading)} ↗</button>
        <button className="coll-btn" onClick={() => edit({reading:undefined})}>解除章节关联</button>
      </div>}
      <label className="coll-choice">
        <input
          type="checkbox"
          checked={entry.personal}
          onChange={(e) => edit({ personal: e.target.checked })}
        />
        标为个人判断
      </label>
      <div className="coll-tools">
        <strong className="coll-count">
          原文来源（{entry.sources.length}）
        </strong>
        <button className="coll-btn" onClick={() => setPick(!pick)}>
          <Link2 size={13} />
          {pick ? "收起来源选择" : "选择来源"}
        </button>
      </div>
      {pick && (
        <div className="coll-list-scroll">
          {choices.length ? (
            choices.map((n) => (
              <label className="coll-choice" key={n.id}>
                <input
                  type="checkbox"
                  checked={entry.sources.includes(n.id)}
                  onChange={(e) =>
                    edit({
                      sources: e.target.checked
                        ? [...entry.sources, n.id]
                        : entry.sources.filter((id) => id !== n.id),
                    })
                  }
                />
                <span>
                  {n.source?.quote || noteLabel(n)}{" "}
                  <small className="coll-dim">
                    · {ws.papers.find((p) => p.id === n.paperId)?.title} · 第{" "}
                    {n.source?.page} 页
                  </small>
                </span>
              </label>
            ))
          ) : (
            <p className="coll-dim">
              在这篇论文的原文上添加批注或笔记，即可在这里选择一处或多处依据。
            </p>
          )}
        </div>
      )}
      <div className="coll-sources">
        {sources.map((n, i) =>
          n?.paperId && n.source ? (
            <button
              key={n.id}
              className="coll-source"
              onClick={() => openPaper(n.paperId!, n.source)}
            >
              <ArrowUpRight size={14} />
              {ws.papers.find((p) => p.id === n.paperId)?.title} · 第{" "}
              {n.source.page} 页
              {n.source.quote && " · " + n.source.quote.slice(0, 85)}
            </button>
          ) : (
            <span key={entry.sources[i]} className="coll-dim">
              原文来源失效{" "}
              <button
                className="coll-link"
                onClick={() =>
                  edit({
                    sources: entry.sources.filter(
                      (id) => id !== entry.sources[i],
                    ),
                  })
                }
              >
                移除失效来源
              </button>
            </span>
          ),
        )}
      </div>
      <div className="coll-line">
        <button
          className="coll-btn primary"
          disabled={
            !entry.body.trim() ||
            sources.some((n) => !n?.source || !n.paperId) ||
            (!entry.personal && !sources.length)
          }
          onClick={persist}
        >
          <Check size={14} />
          保存单元格
        </button>
        {!entry.personal && !sources.some((n) => n?.source) && (
          <span className="coll-dim">请选择原文来源，或标为个人判断。</span>
        )}
      </div>
    </div>
  );
}

function NoteBoard(
  props: Props & { project?: Project; initialNote?: string | null },
) {
  const { ws, project, change, notify } = props;
  const [active, setActive] = useState<string | undefined>(
    props.initialNote || undefined,
  );
  const [filter, setFilter] = useState("");
  const [scope, setScope] = useState("全部");
  const previousIds = useRef(new Set(ws.notes.map((n) => n.id)));
  const related = ws.notes.filter(
    (n) => !project || belongsToProject(n, project),
  );
  const options = related
    .filter((n) => {
      if (scope === "独立笔记" && (n.paperId || n.projectId)) return false;
      if (scope === "原文批注" && !n.source) return false;
      if (scope === "项目笔记" && !n.projectId) return false;
      const text = [
        n.body,
        n.source?.quote,
        ws.papers.find((p) => p.id === n.paperId)?.title,
      ]
        .join(" ")
        .toLocaleLowerCase();
      return text.includes(filter.trim().toLocaleLowerCase());
    })
    .sort((a, b) => b.updated - a.updated);
  const note = options.find((n) => n.id === active) || options[0];
  function select(id: string) {
    setActive(id);
  }
  useEffect(() => {
    const open = (evt: Event) => {
      const id = (evt as CustomEvent<string>).detail;
      if (typeof id === "string") {
        setFilter("");
        setScope("全部");
        setActive(id);
      }
    };
    document.addEventListener("open-note", open);
    return () => document.removeEventListener("open-note", open);
  }, []);
  useEffect(() => {
    const added = ws.notes.find(
      (n) =>
        !previousIds.current.has(n.id) &&
        (!project || belongsToProject(n, project)),
    );
    previousIds.current = new Set(ws.notes.map((n) => n.id));
    if (added) {
      setFilter("");
      setScope("全部");
      select(added.id);
    }
  }, [ws.notes, project]);
  function newNote() {
    const next: Note = {
      id: crypto.randomUUID(),
      projectId: project?.id,
      body: "",
      kind: "note",
      updated: Date.now(),
    };
    void change((draft) => {
      draft.notes.unshift(next);
    })
      .then(() => {
        setFilter("");
        setScope("全部");
        select(next.id);
      })
      .catch(saveError(notify));
  }
  return (
    <>
      <div className="coll-tools">
        <div className="coll-line">
          <input
            className="coll-filter"
            type="search"
            aria-label="搜索笔记"
            placeholder="搜索笔记或原文摘录"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <select
            className="coll-scope"
            aria-label="笔记类型"
            value={scope}
            onChange={(e) => setScope(e.target.value)}
          >
            {(project
              ? ["全部", "项目笔记", "原文批注"]
              : ["全部", "独立笔记", "项目笔记", "原文批注"]
            ).map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </div>
        <button className="coll-btn primary" onClick={newNote}>
          <Pencil size={14} />
          新建笔记
        </button>
      </div>
      <div className="coll-notes">
        <div className="coll-note-side">
          {options.length ? (
            options.map((n) => (
              <button
                className={
                  "coll-note-item " + (note?.id === n.id ? "active" : "")
                }
                key={n.id}
                onClick={() => select(n.id)}
              >
                <span className="coll-name">{noteLabel(n)}</span>
                <span className="coll-dim">
                  {n.source
                    ? "原文批注"
                    : n.projectId
                      ? "项目笔记"
                      : n.paperId
                        ? "论文笔记"
                        : "独立笔记"}{" "}
                  · {new Date(n.updated).toLocaleDateString("zh-CN")}
                </span>
              </button>
            ))
          ) : (
            <Empty
              icon={<NotebookPen size={20} />}
              title={related.length ? "没有匹配的笔记" : "暂无笔记"}
            />
          )}
        </div>
        {note ? (
          <NoteEditor key={note.id} {...props} note={note} />
        ) : (
          <Empty icon={<NotebookPen size={26} />} title="撰写研究笔记">
            <p>新建笔记，或从左侧选择已有内容。</p>
          </Empty>
        )}
      </div>
    </>
  );
}

function NoteEditor({
  libraryId, note,
  ws,
  change,
  openPaper,
}: Props & { note: Note }) {
  const {body,status,update}=useNoteWriter(libraryId,note.id,note.body,change);
  return (
    <div className="coll-note-edit">
      <div className="coll-tools">
        <span className="coll-line coll-count">
          {note.source ? <Highlighter size={14} /> : <NotebookPen size={14} />}
          {note.source
            ? "原文批注"
            : note.projectId
              ? "项目笔记"
              : note.paperId
                ? "论文笔记"
                : "独立笔记"}
        </span>
        <span role="status" className="coll-dim">
          {status}
        </span>
      </div>
      {note.source && (
        <blockquote className="coll-excerpt">
          {note.source.quote || "页码书签"}
          {note.paperId && (
            <button
              className="coll-source"
              onClick={() => openPaper(note.paperId!, note.source)}
            >
              <ArrowUpRight size={13} />
              返回第 {note.source.page} 页原文
            </button>
          )}
        </blockquote>
      )}
      <label className="coll-field">
        笔记正文
        <textarea
          className="coll-compose"
          rows={8}
          value={body}
          placeholder="写下你的研究想法…"
          onChange={(e) => {
            update({ body: e.target.value });
          }}
        />
      </label>
      {!note.guideOriginal && localGuide(note) && <button className="coll-btn" disabled={body!==note.body}
        onClick={()=>{if(confirm("将当前整条笔记保存为可供导读分析的来源。确认没有私人补充？"))
          update({guideOriginal:body});}}>核对并确认第三方导读原文</button>}
      {status.startsWith("保存失败") && (
        <button className="coll-btn" onClick={() => update({ body })}>
          重试保存
        </button>
      )}
      <label className="coll-field">
        关联项目
        <select
          value={note.projectId || ""}
          onChange={(e) => update({ projectId: e.target.value || undefined })}
        >
          <option value="">无关联项目</option>
          {ws.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label className="coll-field">
        关联论文
        <select
          disabled={Boolean(note.source)}
          value={note.paperId || ""}
          onChange={(e) => update({ paperId: e.target.value || undefined })}
        >
          <option value="">无关联论文</option>
          {ws.papers
            .filter((p) => !p.inbox || p.id === note.paperId)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
        </select>
      </label>
    </div>
  );
}

export function Notes(props: Props) {
  return (
    <section className="coll-page">
      <div className="coll-head">
        <div>
          <h1>笔记</h1>
          <p>{props.ws.notes.length} 则笔记与批注</p>
        </div>
      </div>
      <NoteBoard {...props} />
    </section>
  );
}

type Metadata = Required<Pick<Paper, "titleZh" | "title" | "authors" | "year" | "abstract">> & {
  category: string;
  tagText: string;
};
type MetadataDraft = { base: Partial<Metadata>; fields: Partial<Metadata> };
const fieldNames: Record<keyof Metadata, string> = {
  title: "原文题名", titleZh: "中文题名", authors: "作者", year: "年份",
  abstract: "摘要", category: "主分类", tagText: "标签",
};
function metadata(p: Paper): Metadata {
  return {
    title: p.title,
    titleZh: p.titleZh ?? "",
    authors: p.authors,
    year: p.year,
    abstract: p.abstract,
    category: p.category ?? "",
    tagText: p.tags.join("，"),
  };
}
function conflictingFields(p: Paper, patch?: MetadataDraft): (keyof Metadata)[] {
  if (!patch) return [];
  const saved = metadata(p);
  return (Object.keys(patch.fields) as (keyof Metadata)[]).filter(
    field => saved[field] !== patch.base[field] && saved[field] !== patch.fields[field],
  );
}
function applyMetadata(ws: Workspace, p: Paper, patch?: MetadataDraft) {
  if (!patch) return;
  // Check inside the write transaction as well as before showing merge choices.
  const [conflict] = conflictingFields(p, patch);
  if (conflict) throw new Error(fieldNames[conflict] + "已更新，请先核对收集箱草稿。");
  const edit = patch.fields;
  updatePaperTitles(p, edit);
  if (edit.authors !== undefined) p.authors = edit.authors.trim();
  if (edit.year !== undefined) p.year = edit.year.trim();
  if (edit.abstract !== undefined) p.abstract = edit.abstract.trim();
  if (edit.tagText !== undefined) p.tags = splitTags(edit.tagText, directionCatalog(ws));
  if (edit.category !== undefined) {
    const name = cleanLabel(edit.category);
    if (name) p.category = name;
    else delete p.category;
  }
}
function normalTitle(title: string) {
  return title
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\s\p{P}]+/gu, "");
}

function mergeAttachment(draft: Workspace, source: Paper, target: Paper, savedTitle: string) {
  mergePaperTitles(target, { title: savedTitle, titleZh: source.titleZh, titleAliases: source.titleAliases });
  target.files = [...new Set([...target.files, ...source.files])];
  if(source.briefs)target.briefs={...source.briefs,...target.briefs};
  if(source.labelReviews)target.labelReviews={...source.labelReviews,...target.labelReviews};
  if(source.atlas && !target.atlas)target.atlas=source.atlas;
  const remap = (ids:string[])=>[...new Set(ids.map(id=>id===source.id?target.id:id))];
  for (const space of draft.atlasSpaces??[]) {
    space.paperIds=remap(space.paperIds);
    if (space.compare) space.compare=remap(space.compare);
    if(space.categories[source.id]){
      space.categories[target.id] ||= space.categories[source.id];
      delete space.categories[source.id];
    }
  }
  for(const chat of draft.chats??[])chat.ids=remap(chat.ids);
  for (const item of [...(draft.reports??[]),...(draft.chats??[]).flatMap(c=>c.turns)]) {
    for (const ref of item.sources) if(ref.paperId===source.id)ref.paperId=target.id;
  }
  if(draft.atlasCompare) draft.atlasCompare=[...new Set(draft.atlasCompare.map(id=>id===source.id?target.id:id))];
  for(const q of draft.research??[])q.paperIds=[...new Set(q.paperIds.map(id=>id===source.id?target.id:id))];
  target.tags = uniqueLabels([...target.tags, ...source.tags]);
  if (!cleanLabel(target.category ?? "") && source.category)
    target.category = source.category;
  target.authors ||= source.authors;
  target.year ||= source.year;
  target.abstract ||= source.abstract;
  if (source.readings) target.readings = {...source.readings,...target.readings};
  if (
    source.manualSummary?.trim() &&
    source.manualSummary !== target.manualSummary
  ) {
    target.manualSummary = [target.manualSummary, source.manualSummary]
      .filter(Boolean)
      .join("\n\n");
  }
  if (source.aiSummary) {
    if (!target.aiSummary) target.aiSummary = source.aiSummary;
    else if (target.aiSummary.text !== source.aiSummary.text) {
      draft.notes.push({
        id: crypto.randomUUID(),
        paperId: target.id,
        kind: "note",
        updated: Date.now(),
        body: `合并附件的 AI 总结（${source.aiSummary.model}）\n\n${source.aiSummary.text}`,
      });
    }
  }
  target.favorite ||= source.favorite;
  for (const note of draft.notes)
    if (note.paperId === source.id) note.paperId = target.id;
  for (const project of draft.projects)
    if (project.paperIds.includes(source.id)) {
      project.paperIds = [
        ...new Set(
          project.paperIds.map((id) => (id === source.id ? target.id : id)),
        ),
      ];
    }
  for (const cell of draft.cells.filter((c) => c.paperId === source.id)) {
    const existing = draft.cells.find(
      (c) =>
        c.paperId === target.id &&
        c.column === cell.column &&
        c.projectId === cell.projectId,
    );
    if (!existing) {
      cell.paperId = target.id;
      continue;
    }
    existing.body = [
      ...new Set([existing.body, cell.body].filter(Boolean)),
    ].join("\n\n");
    existing.sources = [...new Set([...existing.sources, ...cell.sources])];
    existing.personal ||= cell.personal;
    draft.cells = draft.cells.filter((c) => c !== cell);
  }
  const reading = draft.reading[source.id];
  if (
    reading &&
    (!draft.reading[target.id] ||
      reading.updated > draft.reading[target.id].updated)
  )
    draft.reading[target.id] = reading;
  delete draft.reading[source.id];
  draft.papers = draft.papers.filter((p) => p.id !== source.id);
}

export function Inbox({
  visible = true,
  ws,
  change,
  notify,
  onImport,
  onFolder,
  openPaper,
}: Props & { visible?: boolean }) {
  const [active, setActive] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [edits, setEdits] = useState<Record<string, MetadataDraft>>({});
  const [review, setReview] = useState<string[] | null>(null);
  const [versions, setVersions] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const pending = visible ? ws.papers.filter((p) => p.inbox) : [];
  const paged = usePageRange(pending);
  if (!visible) return null;
  const current = paged.items.find((p) => p.id === active) || paged.items[0];
  const saved = current && metadata(current);
  const value = current && { ...saved, ...edits[current.id]?.fields };
  const conflicts = current ? conflictingFields(current, edits[current.id]) : [];
  const categories = uniqueLabels(ws.papers.map((p) => p.category ?? "")).sort(
    (a, b) => a.localeCompare(b, "zh-CN"),
  );
  const checked = new Set(selected);
  const chosen = pending
    .filter((p) => checked.has(p.id))
    .map((p) => p.id);
  const titleOf = (p: Paper) => edits[p.id]?.fields.title ?? p.title;
  const library = ws.papers.filter((p) => !p.inbox);
  function sameTitle(source: Paper, pool: Paper[]) {
    const title = normalTitle(titleOf(source));
    return title
      ? pool.filter(
          (p) => p.id !== source.id && normalTitle(titleOf(p)) === title,
        )
      : [];
  }
  function reviewChoices(ids: string[], id: string) {
    const source = pending.find((p) => p.id === id);
    if (!source) return [];
    const earlier = ids
      .slice(0, ids.indexOf(id))
      .map((key) => pending.find((p) => p.id === key))
      .filter((p): p is Paper => Boolean(p));
    return sameTitle(source, [...library, ...earlier]);
  }
  function editField(field: keyof Metadata, text: string, keepDraft = false) {
    if (busy || !current) return;
    setEdits(prev => {
      const fields = { ...prev[current.id]?.fields };
      const base = { ...prev[current.id]?.base };
      const next = { ...prev };
      if (text === saved[field]) {
        delete fields[field];
        delete base[field];
      } else {
        if (keepDraft || base[field] === undefined) base[field] = saved[field];
        fields[field] = text;
      }
      if (Object.keys(fields).length) next[current.id] = { fields, base };
      else delete next[current.id];
      return next;
    });
  }
  function saveFields() {
    if (busy || !current || !value?.title.trim()) return;
    const patch = edits[current.id];
    setBusy(true);
    void change((draft) => {
      const p = draft.papers.find((p) => p.id === current.id);
      if (!p?.inbox) throw new Error("这篇文献已移出收集箱，请重新核对。");
      applyMetadata(draft, p, patch);
    })
      .then(() => {
        setEdits((prev) => {
          const copy = { ...prev };
          if (copy[current.id] === patch) delete copy[current.id];
          return copy;
        });
        notify("文献信息已保存");
      })
      .catch(saveError(notify))
      .finally(() => setBusy(false));
  }
  async function admit(ids: string[], targets: Record<string, string>) {
    if (busy) return;
    setBusy(true);
    try {
      const library = Object.values(targets).some(Boolean) ? await currentId() : undefined;
      await change((draft) => {
        const redirects: Record<string, string> = {};
        for (const id of ids) {
          const p = draft.papers.find((item) => item.id === id);
          if (!p?.inbox) continue;
          const savedTitle = p.title;
          applyMetadata(draft, p, edits[id]);
          if (!p.title.trim()) throw new Error("请先填写论文标题");
          const match = targets[id];
          if (match) {
            const target = draft.papers.find(
              (item) => item.id === (redirects[match] || match),
            );
            if (
              !target ||
              target.inbox ||
              normalTitle(p.title) !== normalTitle(target.title)
            )
              throw new Error("同题记录已变化，请重新核对");
            mergeAttachment(draft, p, target, savedTitle);
            redirects[id] = target.id;
          } else p.inbox = false;
        }
      });
      setReview(null);
      setSelected((prev) => prev.filter((id) => !ids.includes(id)));
      setEdits((prev) =>
        Object.fromEntries(
          Object.entries(prev).filter(([id]) => !ids.includes(id)),
        ),
      );
      const unsaved = library ? await syncLibraryFiles(library).catch(() => null) : 0;
      notify("已整理 " + ids.length + " 条文献" +
        (unsaved === null || unsaved > 0 ? "。可在导入页重试整理本地文件夹。" : ""));
    } catch (err) {
      saveError(notify)(err);
    } finally {
      setBusy(false);
    }
  }
  function confirm(ids: string[]) {
    if (busy || !ids.length) return;
    const changed = pending.find(
      p => ids.includes(p.id) && conflictingFields(p, edits[p.id]).length,
    );
    if (changed) {
      paged.change(Math.floor(pending.indexOf(changed) / PAGE_SIZE));
      setActive(changed.id);
      notify("文献信息已更新，请先核对收集箱草稿。");
      return;
    }
    const missing = pending.find(
      (p) => ids.includes(p.id) && !titleOf(p).trim(),
    );
    if (missing) {
      paged.change(Math.floor(pending.indexOf(missing) / PAGE_SIZE));
      setActive(missing.id);
      notify("请先填写论文标题");
      return;
    }
    if (ids.some((id) => reviewChoices(ids, id).length)) {
      setReview(ids);
      setVersions({});
    } else void admit(ids, {});
  }
  const matches = current ? sameTitle(current, library) : [];
  const mergeConflicts = new Map<string, string>();
  if (review) {
    // Batch merges can target an earlier row that is itself being merged.
    const classifications = new Map(
      ws.papers.map((p) => [
        p.id,
        {
          name: cleanLabel(edits[p.id]?.fields.category ?? p.category ?? ""),
        },
      ]),
    );
    for (const id of review) {
      const source = classifications.get(id);
      const target = classifications.get(versions[id]);
      if (!source || !target) continue;
      if (
        source.name &&
        target.name &&
        labelKey(source.name) !== labelKey(target.name)
      )
        mergeConflicts.set(id, target.name);
      target.name ||= source.name;
      classifications.set(id, target);
    }
  }
  return (
    <section className="coll-page">
      <div className="coll-head">
        <div>
          <h1>收集箱</h1>
          <p>{pending.length} 篇文献待整理</p>
        </div>
        <div className="coll-actions">
          <button className="coll-btn" onClick={onFolder}>
            <FolderOpen size={15} />
            导入文件夹
          </button>
          <button className="coll-btn primary" onClick={onImport}>
            <Upload size={15} />
            导入 PDF
          </button>
        </div>
      </div>
      {current && value ? (
        <div className="coll-columns">
          <div>
            <div className="coll-tools">
              <label className="coll-choice">
                <input
                  type="checkbox"
                  checked={chosen.length === pending.length}
                  ref={(el) => {
                    if (el)
                      el.indeterminate =
                        chosen.length > 0 && chosen.length < pending.length;
                  }}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked ? pending.map((p) => p.id) : [],
                    )
                  }
                />
                全选
              </label>
              <button
                className="coll-btn"
                disabled={!chosen.length || busy}
                onClick={() => confirm(chosen)}
              >
                <Check size={14} />
                批量入库（{chosen.length}）
              </button>
            </div>
            <Pager label="收集箱分页" count={pending.length} page={paged.page} change={paged.change} />
            <div className="coll-list" key={paged.page}>
              {paged.items.map((p) => {
                const files = p.files.map((h) => ws.files[h]).filter(Boolean);
                const state = files.some((f) => f.indexing === "error")
                  ? "索引失败"
                  : files.some((f) => f.indexing === "pending")
                    ? "正在索引"
                    : "待核对";
                return (
                  <div
                    className={
                      "coll-row " + (p.id === current.id ? "coll-current" : "")
                    }
                    key={p.id}
                  >
                    <input
                      type="checkbox"
                      aria-label={"选择 " + titleOf(p)}
                      checked={selected.includes(p.id)}
                      onChange={(e) =>
                        setSelected((prev) =>
                          e.target.checked
                            ? [...prev, p.id]
                            : prev.filter((id) => id !== p.id),
                        )
                      }
                    />
                    <FileText size={17} />
                    <button
                      className="coll-pick-row coll-grow"
                      onClick={() => setActive(p.id)}
                    >
                      <span className="coll-name">
                        {titleOf(p) || "未命名文献"}
                      </span>
                      {(edits[p.id]?.fields.titleZh ?? p.titleZh) && <span className="title-zh">{edits[p.id]?.fields.titleZh ?? p.titleZh}</span>}
                      <span className="coll-dim">
                        {[files[0]?.name, state].filter(Boolean).join(" · ")}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="coll-panel">
            <div className="coll-split-title">
              <h2>核对文献信息</h2>
              <button
                className="coll-icon-button"
                aria-label="预览原文"
                title="预览原文"
                onClick={() => openPaper(current.id)}
              >
                <BookOpen size={15} />
              </button>
            </div>
            {conflicts.map(field => (
              <div key={field} className="coll-alert" role="alert">
                <p>{fieldNames[field]}已在别处修改。当前保存的内容为「{saved[field] || "空"}」，下方仍是你的草稿。</p>
                <div className="coll-actions">
                  <button className="coll-btn" disabled={busy} onClick={() => editField(field, saved[field])}>采用已保存内容</button>
                  <button className="coll-btn" disabled={busy} onClick={() => editField(field, value[field], true)}>保留此项草稿</button>
                </div>
              </div>
            ))}
            <label className="coll-field">
              标题
              <textarea
                rows={2}
                readOnly={busy}
                value={value.title}
                onChange={(e) => editField("title", e.target.value)}
              />
            </label>
            <label className="coll-field">
              中文题名
              <textarea rows={2} readOnly={busy} value={value.titleZh} onChange={e=>editField("titleZh", e.target.value)} />
            </label>
            <label className="coll-field">
              作者
              <input
                readOnly={busy}
                value={value.authors}
                onChange={(e) => editField("authors", e.target.value)}
              />
            </label>
            <label className="coll-field">
              年份
              <input
                readOnly={busy}
                value={value.year}
                onChange={(e) => editField("year", e.target.value)}
              />
            </label>
            <label className="coll-field">
              主分类
              <input
                readOnly={busy}
                list="inbox-category-options"
                value={value.category}
                placeholder="选择或输入分类"
                onChange={(e) => editField("category", e.target.value)}
              />
            </label>
            <datalist id="inbox-category-options">
              {categories.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <label className="coll-field">
              标签
              <input
                readOnly={busy}
                value={value.tagText}
                onChange={(e) => editField("tagText", e.target.value)}
                placeholder="用逗号分隔"
              />
            </label>
            <label className="coll-field">
              摘要
              <textarea
                rows={3}
                readOnly={busy}
                value={value.abstract}
                onChange={(e) => editField("abstract", e.target.value)}
              />
            </label>
            {!!matches.length && (
              <p className="coll-alert">
                文献库已有同题记录。入库时可将此 PDF 合并为附件版本。
              </p>
            )}
            <div className="coll-actions">
              <button
                className="coll-btn"
                disabled={busy || conflicts.length > 0 || !edits[current.id] || !value.title.trim()}
                onClick={saveFields}
              >
                保存修改
              </button>
              <button
                className="coll-btn primary"
                disabled={busy || conflicts.length > 0 || !value.title.trim()}
                onClick={() => confirm([current.id])}
              >
                <Check size={14} />
                确认入库
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="coll-list">
          <Empty icon={<InboxIcon size={29} />} title="收集箱已清空">
            <p>将 PDF 拖入工作区，或点击「导入 PDF」收集论文。</p>
          </Empty>
        </div>
      )}
      {review && (
        <Dialog
          title="核对同题文献"
          close={() => {
            if (!busy) setReview(null);
          }}
        >
          <p className="coll-dim">
            合并会保留全部附件、标签和原文旧名。主分类和中文题名沿用目标论文的内容，缺失时用导入论文补齐。
          </p>
          {review.map((id) => {
            const p = pending.find((item) => item.id === id);
            const options = reviewChoices(review, id);
            return p && options.length ? (
              <div key={id}>
                <label className="coll-field">
                  {titleOf(p)}
                  <select
                    value={versions[id] || ""}
                    onChange={(e) =>
                      setVersions((prev) => ({ ...prev, [id]: e.target.value }))
                    }
                  >
                    <option value="">作为独立论文入库</option>
                    {options.map((target) => (
                      <option key={target.id} value={target.id}>
                        合并为附件版本 · {titleOf(target)} ·{" "}
                        {target.year ||
                          ws.files[target.files[0]]?.name ||
                          target.authors}
                      </option>
                    ))}
                  </select>
                </label>
                {mergeConflicts.has(id) && (
                  <p className="coll-alert">
                    两篇论文的主分类不同。合并后保留「{mergeConflicts.get(id)}
                    」。
                  </p>
                )}
              </div>
            ) : null;
          })}
          <div className="coll-actions">
            <button
              className="coll-btn"
              disabled={busy}
              onClick={() => setReview(null)}
            >
              取消
            </button>
            <button
              className="coll-btn primary"
              disabled={busy}
              onClick={() => void admit(review, versions)}
            >
              确认处理
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
