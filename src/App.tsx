import { AgentCenter } from "./AgentDesk";
import { KnowledgeIndex } from "./KnowledgeIndex";
import { syncMetadata, useKnowledgeMirror } from "./knowledgeSync";
import { syncMissingReadings } from "./readingIndex";
import { PublicationContext, usePublicationController } from "./publications";
import { ViewMemory } from "./PageRange";
import { useCallback, useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import {
  Plug, House, Network, Sparkles, Lightbulb,
  Inbox as InboxIcon,
  LibraryBig,
  Folder,
  NotebookPen,
  Bookmark,
  History,
  Search,
  Plus,
  Settings,
  PanelLeft,
  ChevronRight,
  HardDrive,
  BookOpen,
  X,
  Monitor,
  Sun,
  Moon,
  Download,
  Upload,
  Command,
  FilePlus2,
  FolderOpen,
  Check,
  Keyboard,
} from "lucide-react";
import { Projects, Notes, Inbox } from "./Collections";
import {version} from "./version";
import Library from "./Library";
import { RagSettings } from "./RagSettings";
import { openReaderTab } from "./readerNavigation";
import { useAppTheme, useNotice, workspaceShortcut } from "./windowUi";
import Home from "./Home";
import IdeaBank from "./IdeaBank";
import AtlasImport from "./AtlasImport";
import AtlasDesk from "./AtlasDesk";
import AssistantDesk from "./AssistantDesk";
import AssistantDrawer from "./AssistantDrawer";
import ImportPdfs from "./ImportPdfs";
import {hasCompanionList, companionMatches, parseCompanions, type CompanionPlan} from "./companionNotes";
import {
  emptyWorkspace,
  type Workspace,
  type Area,
  type Jump,
  type Change,
} from "./model";
import {
  importFiles,
  currentId,
  displayPatch, onLibraryChange,
  readView,
  bindWorkspaceWriter,
  resumeIndexing, syncLibraryFiles,
  listWorkspaces,
  switchWorkspace,
} from "./storage";
import { exportBackup, restoreBackup, restoreDirectory, pickBackupFolder } from "./backup";
import { serveReader } from "./readerScope";
import { usePageSearch } from "./usePageSearch";
import { locate, readingLabel } from "./search";

const nav = [
  { id: "home", name: "首页", icon: House },
  { id: "import", name: "导入 PDF", icon: FilePlus2 },
  { id: "inbox", name: "收集箱", icon: InboxIcon },
  { id: "library", name: "文献库", icon: LibraryBig },
  { id: "assistant", name: "AI 助手", icon: Sparkles },
  { id: "atlas", name: "Atlas", icon: Network },
  { id: "ideas", name: "想法库", icon: Lightbulb },
  { id: "projects", name: "项目", icon: Folder },
  { id: "notes", name: "笔记", icon: NotebookPen },
] as const;
type Modal = "commands" | "search" | "settings" | "agents" | null;
const label = (e: unknown) => (e instanceof Error ? e.message : String(e));
// Keep stable writer closures out of App's render scope. The first render
// can otherwise retain the initial document set through the callback context.
function useLibraryWriter(libraryId: string, setWs: (ws: Workspace) => void, notify: (message: string) => void) {
  const write = useMemo(() => bindWorkspaceWriter(), [libraryId]);
  return useCallback<Change>(
    async (fn) => {
      try {
        const saved = await write(fn);
        if (saved) setWs(saved);
      } catch (e) {
        notify("保存失败：" + label(e));
        throw e;
      }
    },
    [write, notify],
  );
}
export default function App() {
  const [libraryId, setLibraryId] = useState("");
  const [interrupted, setInterrupted] = useState(
    () => sessionStorage.getItem("ydt-import-active") === "yes",
  );
  const [offlineReady, setOfflineReady] = useState(
    !!navigator.serviceWorker?.controller,
  );
  useEffect(() => {
    if (import.meta.env.PROD && "serviceWorker" in navigator)
      void navigator.serviceWorker.ready.then(() => setOfflineReady(true));
  }, []);
  const [ws, setWs] = useState<Workspace>(emptyWorkspace),
    [ready, setReady] = useState(false),
    [migration, setMigration] = useState(""),
    [fatal, setFatal] = useState("");
  const [reportId,openReport]=useState<string>();
  const [aiStart,startAI] = useState<{library:string; ids:string[]; question?:string; context?:string; key:number}>();
  const [drawer,showDrawer] = useState<typeof aiStart>();
  const [area, setArea] = useState<Area>(()=>location.hash==="#ideas" ? "ideas" : "home"),
    [special, setSpecial] = useState(""),
    [query, setQuery] = useState(""),
    [projectId, setProjectId] = useState<string | null>(null);
  const [modal, setModal] = useState<Modal>(null),
    [term, setTerm] = useState(""),
    [sidebar, setSidebar] = useState(() => innerWidth > 800);
  useEffect(() => {
    const wide = matchMedia("(min-width:801px)");
    const resize = () => setSidebar(wide.matches);
    wide.addEventListener("change", resize);
    return () => wide.removeEventListener("change", resize);
  }, []);
  const [pairPlan,setPairPlan] = useState<CompanionPlan & {library:{id:string;name:string}}>();
  const [importStage,setImportStage] = useState("");
  useEffect(()=>setPairPlan(undefined),[libraryId]);
  const [busy, setBusy] = useState(false),
    [importResult, setImportResult] = useState(""),
    [settingsBusy, setSettingsBusy] = useState(false);
  const [theme, setTheme] = useAppTheme();
  const { notify, notice } = useNotice();
  const [stores, setStores] = useState<
      { id: string; name: string; active: boolean }[]
    >([]),
    [drag, setDrag] = useState(false);
  const pick = useRef<HTMLInputElement>(null),
    folder = useRef<HTMLInputElement>(null),
    restore = useRef<HTMLInputElement>(null);
  const actionRef = useRef(false),
    dragDepth = useRef(0),
    modalRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(()=>serveReader(libraryId),[libraryId]);
  const sync = useCallback(async () => {
    try {
      setWs(await readView(await currentId()));
    } catch (e) {
      notify(label(e));
    }
  }, [notify]);
  useEffect(() => {
    currentId()
      .then(async (id) => {
        const v = await readView(id, message => {
          if (message.startsWith("索引分离未完成")) notify(message);
          else setMigration(message);
        });
        setLibraryId(id);
        setWs(v);
        setReady(true);
        if (Object.values(v.files).some(file => file.indexing !== "ready")) return resumeIndexing(setWs);
      })
      .catch((e) => setFatal(label(e)));
  }, []);
  useEffect(() => {
    if (!libraryId) return;
    let active = true;
    let running = false, pending = false;
    const refresh = () => {
      if (running) { pending = true; return; }
      running = true;
      void readView(libraryId).then(value => { if (active && !pending) setWs(value); })
        .catch(e => { if (active) notify(label(e)); })
        .finally(() => {
          running = false;
          if (active && pending) { pending = false; refresh(); }
        });
    };
    const unsubscribe = onLibraryChange(libraryId, refresh,patch=>{if(running)pending=true; if(active)setWs(ws=>ws?displayPatch(ws,patch):ws);});
    window.addEventListener("focus", refresh);
    return () => { active = false; unsubscribe(); window.removeEventListener("focus", refresh); };
  }, [libraryId, notify]);
  useEffect(() => {
    if (modal === "settings" || modal === "agents")
      void listWorkspaces()
        .then(setStores)
        .catch((e) => notify(label(e)));
    if (!modal) return;
    const prior = document.activeElement as HTMLElement;
    const id = requestAnimationFrame(() =>
      modalRef.current
        ?.querySelector<HTMLElement>("input:not([type=file]),button,select")
        ?.focus(),
    );
    return () => {
      cancelAnimationFrame(id);
      prior?.focus();
    };
  }, [modal, notify]);
  const change = useLibraryWriter(libraryId, setWs, notify);
  const mirror = useKnowledgeMirror(libraryId,readView);
  const publications = usePublicationController(libraryId,ws,change,notify);
  // Run once on entry, not on every per-paper workspace update.
  useEffect(() => {
    if (!libraryId) return;
    const controller=new AbortController();
    void syncMetadata(libraryId,ws,change,controller.signal)
      .then(n=>{ if(n && !controller.signal.aborted) notify("已从本机补全 "+n+" 篇论文的题录信息。"); })
      .catch(e=>{ if(!controller.signal.aborted) notify("补全题录失败："+label(e)); });
    void syncMissingReadings(libraryId, ws, change, controller.signal)
      .then(n=>{ if(n && !controller.signal.aborted) notify("已从本机同步 "+n+" 篇解析稿，未调用模型。"); })
      .catch(e=>{ if(!controller.signal.aborted) notify("同步已有解析稿失败："+label(e)); });
    return () => controller.abort();
  }, [libraryId,change,notify]);
  const positions = useMemo(() => new Map<string, number>(), [libraryId]);
  const viewKey = area + "/" + special;
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = positions.get(viewKey) ?? 0;
  }, [viewKey, positions]);
  const go = (a: Area, s = "") => {
    if (a !== area) {showDrawer(undefined);startAI(undefined);openReport(undefined)}
    if ((a !== area || s !== special) && contentRef.current)
      positions.set(viewKey, contentRef.current.scrollTop);
    if (a==="ideas" || location.hash==="#ideas") history.replaceState(null,"",location.pathname+location.search+(a==="ideas"?"#ideas":""));
    setArea(a);
    setSpecial(s);
    setModal(null);
    if (innerWidth < 800 || ((a==="atlas" || a==="assistant") && innerWidth<1320)) setSidebar(false);
  };
  const analyzeSelection = (ids:string[]) => {
    if (!ids.length) return;
    go("assistant");
    startAI({library:libraryId,ids,key:Date.now()});
  };
  const openPaper = (id: string, target?: Jump) => {
    if (openReaderTab(libraryId, id, target)) setModal(null);
    else notify("浏览器阻止了新标签页。请允许研读台打开新标签页后重试。");
  };
  const show = (m: Modal) => {
    setTerm("");
    setModal(m);
  };
  const newNote = async () => {
    const id = crypto.randomUUID();
    await change((d) => {
      d.notes.unshift({ id, kind: "note", body: "", updated: Date.now() });
    });
    go("notes");
    notify("已新建笔记");
  };
  useEffect(() => {
    const runShortcut = (command: ReturnType<typeof workspaceShortcut>) => {
      if (command === "new-note") void newNote();
      else if (command === "commands" || command === "search") show(command);
    };
    const fromReader = (event: MessageEvent) => {
      if (event.origin === location.origin && event.data?.type === "ydt-workspace-shortcut")
        runShortcut(event.data.command);
    };
    const handler = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const command = workspaceShortcut(e), k = e.key.toLowerCase();
      if (command) {
        e.preventDefault();
        runShortcut(command);
      } else if (k === "escape" && modal) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setModal(null);
      } else if (k === "tab" && modalRef.current) {
        const buttons = Array.from(
          modalRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]),input:not([type=file]),select,[tabindex="0"]',
          ),
        );
        if (
          buttons.length &&
          e.shiftKey &&
          document.activeElement === buttons[0]
        ) {
          e.preventDefault();
          buttons.at(-1)?.focus();
        } else if (!e.shiftKey && document.activeElement === buttons.at(-1)) {
          e.preventDefault();
          buttons[0].focus();
        }
      }
    };
    window.addEventListener("keydown", handler, true);
    window.addEventListener("message", fromReader);
    return () => {
      window.removeEventListener("keydown", handler, true);
      window.removeEventListener("message", fromReader);
    };
  });
  function dismissInterruptedImport() {
    sessionStorage.removeItem("ydt-import-active");
    setInterrupted(false);
  }
  async function previewFolder(files: File[]) {
    if (!files.length || actionRef.current || settingsBusy) return;
    actionRef.current = true;
    setBusy(true);
    setPairPlan(undefined);
    setImportResult("");
    try {
      const library = (await listWorkspaces()).find(l => l.id === libraryId);
      if (!library?.active) throw Error("当前库已切换，请重新选择文件夹。");
      const plan = await parseCompanions(files, (i,total) =>
        setImportStage("正在核对论文和笔记的文件指纹 · " + (i+1) + " / " + total));
      setPairPlan({...plan, library});
    } catch (e) {
      setImportResult("没有导入任何文件。" + label(e));
    } finally {
      setImportStage("");
      actionRef.current = false;
      setBusy(false);
    }
  }
  const ingest = async (files: File[], fromImportPage = area === "import", pairing?: CompanionPlan & {library:{id:string}}) => {
    if (actionRef.current || settingsBusy || !files.length) return;
    const report = fromImportPage ? setImportResult : notify;
    const pdfs = files.filter(
      (f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf",
    );
    if (!pdfs.length) {
      report("所选文件中没有 PDF，请选择或拖入 PDF 文件。");
      return;
    }
    if (pairing && pairing.library.id !== libraryId) {
      setImportResult("文献库已切换，请重新选择文件夹。");
      return;
    }
    setPairPlan(undefined);
    actionRef.current = true;
    setBusy(true);
    setImportResult("");
    if (!fromImportPage && area !== "atlas") go("inbox");
    try {
      sessionStorage.setItem("ydt-import-active", "yes");
      setInterrupted(false);
      const result = await importFiles(pdfs, setWs, publications.imported, pairing?.entries,
        pairing ? (i,total)=>setImportStage("导入论文与笔记 · " + i + " / " + total + (i===total ? "，随后完成全文索引。" : "")) : undefined,
        pairing?.library.id);
      dismissInterruptedImport();
      report(result);
      await sync();
    } catch (e) {
      setInterrupted(true);
      report("导入失败 · " + label(e));
    } finally {
      setImportStage("");
      setBusy(false);
      actionRef.current = false;
    }
  };
  const selectFiles = (el: HTMLInputElement | null) => {
    setModal(null);
    el?.click();
  };
  const onImport = () => go("import");
  const onFolder = () => {
    go("import");
    selectFiles(folder.current);
  };
  const dataAction = async (fn: () => Promise<void>) => {
    setSettingsBusy(true);
    try {
      await fn();
    } catch (e) {
      notify(label(e));
    } finally {
      setSettingsBusy(false);
    }
  };
  const [backupInfo,setBackupInfo]=useState("");
  useEffect(()=>setBackupInfo(""),[libraryId]);
  const verifyDisk=async (id:string)=>{
    setBackupInfo("正在逐份核验磁盘 PDF…");
    const missed=await syncLibraryFiles(id,true).catch(()=>null);
    setBackupInfo((missed===0?"磁盘 PDF 已核验。":missed===null?"磁盘未核实。":missed+" 份 PDF 待补齐或修复。")+" Agent 索引请在知识库单独核对。");
  };
  const finishRestore=async (task:ReturnType<typeof restoreBackup>)=>{
    setWs(await task);
    const id=await currentId();
    setLibraryId(id);
    setImportResult("");
    setQuery("");
    setProjectId(null);
    go("home");
    notify("备份已在独立的新库中恢复，请在设置查看磁盘状态");
    await verifyDisk(id);
    void resumeIndexing(setWs);
  };
  const common = {
    ws, libraryId,
    openTopics:(id:string)=>{
      if(!openReaderTab(libraryId,id,undefined,true,true))notify("请允许研读台打开新标签页。");
    },
    change,
    openPaper,
    notify,
    projectId,
    setProjectId,
    onImport,
    onFolder,
  };
  const cmd = [
    ...nav.map((n) => ({
      name: n.id === "import" ? n.name : "打开" + n.name,
      icon: n.icon,
      run: () => go(n.id),
    })),
    { name: "选择文献文件夹", icon: FolderOpen, run: onFolder },
    { name: "新建笔记", icon: NotebookPen, run: newNote },
    { name: "Agent 连接中心", icon: Plug, run: () => show("agents") },
    { name: "设置与备份", icon: Settings, run: () => show("settings") },
  ].filter((c) => c.name.includes(term));
  const pagesFound = usePageSearch(ws,modal==="search" ? term : "");
  const searchResults =
    modal === "search"
      ? ws.papers
          .filter((p) => !p.inbox)
          .map((p) => ({ p, ...locate(ws, p, term, pagesFound.hits?.get(p.id)) }))
          .filter((r) => r.matches)
          .sort((a, b) => b.rank - a.rank || b.p.added - a.p.added)
          .slice(0, 24)
      : [];
  const searchNotes =
    modal === "search" && term.trim()
      ? ws.notes
          .filter((n) =>
            (n.body + " " + (n.source?.quote || ""))
              .toLowerCase()
              .includes(term.trim().toLowerCase()),
          )
          .slice(0, 5)
      : [];
  const searchProjects =
    modal === "search" && term.trim()
      ? ws.projects
          .filter((p) =>
            (p.name + " " + p.description)
              .toLowerCase()
              .includes(term.trim().toLowerCase()),
          )
          .slice(0, 5)
      : [];
  const name =
    special === "favorites"
      ? "我的收藏"
      : special === "recent"
        ? "最近阅读"
        : nav.find((n) => n.id === area)!.name;
  return (
    <div
      className="app"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        dragDepth.current++;
        if (!busy && !settingsBusy) setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDrag(false);
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = busy || settingsBusy ? "none" : "copy";
        }
      }}
      onDrop={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          dragDepth.current = 0;
          setDrag(false);
          if (busy || settingsBusy) return;
          if (area !== "atlas") go("import");
          void ingest(Array.from(e.dataTransfer.files), area !== "atlas");
        }
      }}
    >
      <input
        hidden
        ref={pick}
        type="file"
        multiple
        accept=".pdf,application/pdf"
        onChange={(e) => {
          void ingest(Array.from(e.target.files || []));
          e.target.value = "";
        }}
      />
      <input
        hidden
        ref={(el) => {
          folder.current = el;
          el?.setAttribute("webkitdirectory", "");
        }}
        type="file"
        multiple
        onChange={(e) => {
          const files=Array.from(e.target.files || []);
          if (hasCompanionList(files)) void previewFolder(files);
          else void ingest(files);
          e.target.value = "";
        }}
      />
      <input
        hidden
        ref={restore}
        type="file"
        accept=".zip"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file)
            void dataAction(()=>finishRestore(restoreBackup(file)));
        }}
      />
      <div className="shell">
        {sidebar && (
          <aside className="sidebar">
            <div className="brand">
              <img src="/mark.svg" alt="" />
              <div>
                <b>研读台</b>
                <small>科研工作台 v{version}</small>
              </div>
            </div>
            <button
              className="import-btn"
              disabled={busy || !ready || settingsBusy}
              aria-current={area === "import" ? "page" : undefined}
              onClick={onImport}
            >
              <Plus />
              {busy ? "正在导入…" : "导入 PDF"}
            </button>
            <div className="nav-label">工作空间</div>
            <nav aria-label="工作空间">
              {nav.filter((n) => n.id !== "import").map((n) => (
                <button
                  key={n.id}
                  aria-current={area === n.id && !special ? "page" : undefined}
                  onClick={() => go(n.id)}
                >
                  <n.icon />
                  {n.name}
                  {n.id === "inbox" && ws.papers.some((p) => p.inbox) && (
                    <em>{ws.papers.filter((p) => p.inbox).length}</em>
                  )}
                </button>
              ))}
            </nav>
            <div className="nav-label extra">快速访问</div>
            <nav aria-label="快速访问">
              <button
                aria-current={special === "favorites" ? "page" : undefined}
                onClick={() => go("library", "favorites")}
              >
                <Bookmark />
                我的收藏
              </button>
              <button
                aria-current={special === "recent" ? "page" : undefined}
                onClick={() => go("library", "recent")}
              >
                <History />
                最近阅读
              </button>
            </nav>
            <div className="sidebar-bottom">
              <button onClick={() => show("agents")} disabled={!libraryId}>
                <Plug />
                Agent 连接中心
              </button>
              <button onClick={() => show("settings")}>
                <Settings />
                设置与备份
              </button>
              <div className="local-profile">
                <span>
                  <HardDrive />
                </span>
                <div>
                  <strong>本地工作空间</strong>
                  <small>
                    <i />
                    仅此设备
                  </small>
                </div>
              </div>
            </div>
          </aside>
        )}
        <div className="workspace">
          <header className="topbar">
            <div>
              <button
                className="icon-btn"
                aria-label="切换主导航"
                onClick={() => setSidebar(!sidebar)}
              >
                <PanelLeft />
              </button>
              <span className="crumb">工作空间</span>
              <ChevronRight size={14} />
              <strong>{name}</strong>
            </div>
            <div>
              <button className="top-search" onClick={() => show("search")}>
                <Search />
                搜索工作空间<kbd>Ctrl P</kbd>
              </button>
              <button
                className="icon-btn"
                aria-label="命令面板"
                title="命令面板 · Ctrl K"
                onClick={() => show("commands")}
              >
                <Command />
              </button>
            </div>
          </header>
          {!ready ? (
            <main className="page">
              <h1>{fatal ? "打开本地库失败" : "正在打开本地文献库…"}</h1>
              {fatal && <p>{fatal}</p>}
              {!fatal && migration && <p role="status">{migration}</p>}
            </main>
          ) : (
            <PublicationContext.Provider value={publications}>
            <div className={area==="atlas" || area==="assistant" ? "content showing-atlas" : "content"} ref={contentRef} key={libraryId}>
              <ViewMemory>
              {area==="ideas" && <IdeaBank {...common}/>}
              {area==="assistant" && <AssistantDesk key={aiStart?.key??libraryId} {...{ws,libraryId,change,notify,onImport}}
                initial={aiStart?.library===libraryId?aiStart:undefined} atlas={id=>{go("atlas");openReport(id)}}/>}
              {drawer?.library===libraryId && <AssistantDrawer key={drawer.key} {...{ws,libraryId,change,notify}} ids={drawer.ids} question={drawer.question} context={drawer.context}
                close={()=>showDrawer(undefined)} expand={()=>{
                  go("assistant"); startAI({...drawer,key:Date.now()});
                }}/>}
              {area === "atlas" && <AtlasDesk analyzeSelection={analyzeSelection} initialReport={reportId} assist={(ids,question,context)=>showDrawer({library:libraryId,ids,question,context,key:Date.now()})} ws={ws} libraryId={libraryId} change={change} notify={notify}
                pdf={openPaper} busy={busy || settingsBusy} addPdf={()=>selectFiles(pick.current)}
                onImport={onImport} inbox={()=>go("inbox")}
                switchLibrary={id=>void dataAction(async()=>{
                  setWs(await switchWorkspace(id));
                  setLibraryId(id);
                  setQuery("");
                  setImportResult("");
                  setProjectId(null);
                  void resumeIndexing(setWs).catch(e=>notify(label(e)));
                })}/>}

              <div hidden={area !== "home"}>
                <Home
                  ws={ws}
                  openPaper={openPaper}
                  go={go}
                  openProject={(id) => {
                    setProjectId(id);
                    go("projects");
                  }}
                />
              </div>
              <div hidden={area !== "import"}>
                <ImportPdfs
                  busy={busy || settingsBusy}
                  drag={drag}
                  result={importResult}
                  pairPlan={pairPlan}
                  matches={pairPlan?companionMatches(ws,pairPlan):[]}
                  existing={pairPlan ? [...pairPlan.entries.values()].filter(p=>ws.files[p.hash]).length : 0}
                  stage={importStage}
                  onPreview={previewFolder}
                  onConfirm={()=>{if(pairPlan)void ingest([...pairPlan.entries.keys()],true,pairPlan)}}
                  onCancel={()=>setPairPlan(undefined)}
                  interrupted={interrupted}
                  pending={ws.papers.filter((p) => p.inbox).length}
                  onPick={() => selectFiles(pick.current)}
                  onFolder={() => selectFiles(folder.current)}
                  onInbox={() => go("inbox")}
                  onDismissInterrupted={dismissInterruptedImport}
                >
                  <AtlasImport disabled={busy||settingsBusy} notify={notify} osu={ws.atlas?.osu}
                    onBusy={setSettingsBusy}
                    onDone={(id,fresh)=>{void dataAction(async()=>{
                      const opened=await readView(id);
                      if(fresh)for(const hash of Object.keys(opened.files))publications.imported(id,hash);
                      setWs(opened);
                      setLibraryId(id);
                      setImportResult("");
                      setQuery("");
                      setProjectId(null);
                      go("atlas");
                      void resumeIndexing(setWs).catch(e=>notify(label(e)));
                    })}}/>
                </ImportPdfs>
              </div>
              <div hidden={area !== "library"}>
                <Library visible={area === "library"}
                  assist={analyzeSelection}
                  {...common}
                  libraryId={libraryId}
                  query={query}
                  setQuery={setQuery}
                  onlyFavorites={special === "favorites"}
                  onlyRecent={special === "recent"}
                />
              </div>
              <div hidden={area !== "inbox"}>
                {busy && (
                  <p className="batch-status" role="status">
                    正在导入与索引，已出现在收集箱的论文可以先行整理。
                  </p>
                )}
                {interrupted && !busy && (
                  <div className="batch-status">
                    <p>
                      上次批量导入尚未完成。已保存的附件会继续索引，重新选择原文件夹即可补齐其余
                      PDF。
                    </p>
                    <button onClick={onFolder}>重新选择文件夹</button>
                    <button onClick={dismissInterruptedImport}>
                      关闭提示
                    </button>
                  </div>
                )}
                <Inbox {...common} visible={area === "inbox"} />
              </div>
              </ViewMemory>
              <div hidden={area !== "projects"}>
                <Projects {...common} />
              </div>
              <div hidden={area !== "notes"}>
                <Notes {...common} />
              </div>
            </div>
            </PublicationContext.Provider>
          )}
        </div>
      </div>
      {modal && (
        <div
          className="overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setModal(null);
          }}
        >
          <div
            ref={modalRef}
            className={modal === "agents" ? "dialog agent-dialog" : "dialog"}
            role="dialog"
            aria-modal="true"
            aria-label={
              modal === "agents" ? "Agent 连接中心" : modal === "settings"
                ? "设置与备份"
                : modal === "search"
                  ? "搜索工作空间"
                  : "命令面板"
            }
          >
            {modal === "agents" ? (
              <>
                <header className="dialog-header">
                  <h2>Agent 连接中心</h2>
                  <button aria-label="关闭" onClick={() => setModal(null)}><X /></button>
                </header>
                <AgentCenter key={libraryId} libraryId={libraryId}
                  libraryName={stores.find(s => s.id === libraryId)?.name}/>
              </>
            ) : modal === "settings" ? (
              <>
                <header className="dialog-header">
                  <h2>设置与备份</h2>
                  <button aria-label="关闭" onClick={() => setModal(null)}>
                    <X />
                  </button>
                </header>
                <h3>界面主题</h3>
                <div className="theme-buttons">
                  {[
                    { key: "light", name: "浅色", icon: Sun },
                    { key: "dark", name: "深色", icon: Moon },
                    { key: "system", name: "跟随系统", icon: Monitor },
                  ].map((t) => (
                    <button
                      className={theme === t.key ? "pressed" : ""}
                      key={t.key}
                      onClick={() => setTheme(t.key)}
                    >
                      <t.icon />
                      {t.name}
                    </button>
                  ))}
                </div>
                <RagSettings />
                <h3>离线阅读</h3>
                <p>
                  {offlineReady
                    ? "应用与 PDF 阅读资源已缓存，可断网重开。"
                    : import.meta.env.DEV
                      ? "开发预览中，正式版本支持离线启动。"
                      : "正在准备离线资源，请保持此页面打开。"}
                </p>
                <KnowledgeIndex key={libraryId} id={libraryId} mirror={mirror} disabled={!!busy || settingsBusy} />
                <button disabled={busy||settingsBusy} onClick={()=>dataAction(async()=>{
                  const count=await syncMissingReadings(libraryId,ws,change,new AbortController().signal,true);
                  setBackupInfo("已同步 "+count+" 份外部修改。仅更新本库稿件索引，请另行更新 Agent 知识索引。");
                })}>核对并同步磁盘稿件</button>
                <h3>整库备份</h3>
                <p>
                  大库请用目录备份，保留含 complete.json 的整个子目录。小库也可导出 ZIP。
                  包含 PDF、笔记、矩阵和磁盘稿件。请另存任务、调用台账及 Agent 档案。
                  恢复会新建独立库，请预留浏览器和磁盘副本的空间。完成后请在这里检查磁盘状态。
                </p>
                <div className="inline-tools">
                  <button
                    disabled={settingsBusy || busy}
                    onClick={() =>
                      dataAction(async () => {
                        await exportBackup();
                        notify("备份已生成");
                      })
                    }
                  >
                    <Download />
                    导出整库
                  </button>
                  <button
                    disabled={settingsBusy || busy}
                    onClick={() => restore.current?.click()}
                  >
                    <Upload />
                    恢复备份
                  </button>
                </div>
                <div className="inline-tools">
                  <button disabled={settingsBusy || busy} onClick={()=>dataAction(async()=>{
                    const parent=await pickBackupFolder(true);
                    setBackupInfo("核验稿件清单…");
                    try { const folder=await exportBackup(parent,setBackupInfo);setBackupInfo("已完成目录备份 "+folder); }
                    catch(e){setBackupInfo("备份未完成。"+label(e));throw e;}
                  })}>目录备份</button>
                  <button disabled={settingsBusy || busy} onClick={()=>dataAction(async()=>finishRestore(restoreDirectory(await pickBackupFolder(false))))}>从目录恢复</button>
                  <button disabled={settingsBusy || busy} onClick={()=>dataAction(async()=>verifyDisk(await currentId()))}>补齐并核验磁盘 PDF</button>
                </div>
                {backupInfo && <p role="status">{backupInfo}</p>}
                {settingsBusy && <p>正在校验并处理文件…</p>}
                {stores.length > 1 && (
                  <>
                    <h3>本机文献库</h3>
                    {stores.map((s) => (
                      <button
                        disabled={s.active || settingsBusy || busy}
                        className="file-line"
                        key={s.id}
                        onClick={() =>
                          dataAction(async () => {
                            setWs(await switchWorkspace(s.id));
                            setLibraryId(s.id);
                            setImportResult("");
                            setQuery("");
                            setProjectId(null);
                            go("home");
                            void resumeIndexing(setWs);
                          })
                        }
                      >
                        {s.active ? <Check /> : <LibraryBig />}
                        {s.name}
                      </button>
                    ))}
                  </>
                )}
                <h3>
                  <Keyboard size={17} /> 快捷操作
                </h3>
                <div className="shortcuts">
                  <span>
                    命令面板 <kbd>Ctrl K</kbd>
                  </span>
                  <span>
                    搜索论文 <kbd>Ctrl P</kbd>
                  </span>
                  <span>
                    新建笔记 <kbd>Ctrl Shift N</kbd>
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="command-input">
                  <Search />
                  <input
                    aria-label={
                      modal === "search" ? "检索工作空间" : "查找命令"
                    }
                    placeholder={
                      modal === "search" ? "搜索论文、笔记或项目…" : "查找命令…"
                    }
                    value={term}
                    onChange={(e) => setTerm(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter")
                        (
                          modalRef.current?.querySelector(
                            ".results button",
                          ) as HTMLButtonElement
                        )?.click();
                    }}
                  />
                  <button onClick={() => setModal(null)}>Esc</button>
                </div>
                <div className="results">
                  {modal === "commands" ? (
                    cmd.map((c) => (
                      <button key={c.name} onClick={c.run}>
                        <c.icon />
                        {c.name}
                      </button>
                    ))
                  ) : (
                    <>
                      {pagesFound.status && <p role="status">{pagesFound.status}</p>}
                      {searchResults.map(({ p, hits, readingHits }) => (
                        <button
                          key={p.id}
                          onClick={() =>
                            hits.length || !readingHits.length
                              ? openPaper(p.id, hits[0])
                              : openReaderTab(libraryId, p.id, undefined, readingHits[0])
                                ? setModal(null) : notify("请允许研读台打开新标签页。")
                          }
                        >
                          <BookOpen />
                          <div>
                            {p.title}
                            <small>
                              {hits[0]
                                ? "第 " +
                                  hits[0].page +
                                  " 页 · " +
                                  hits[0].snippet
                                : readingHits.length ? readingLabel(readingHits[0]) + " · " + readingHits[0].snippet : p.authors || "论文"}
                            </small>
                          </div>
                        </button>
                      ))}
                      {searchProjects.map((p) => (
                        <button
                          key={p.id}
                          onClick={() => {
                            setProjectId(p.id);
                            go("projects");
                          }}
                        >
                          <Folder />
                          {p.name}
                        </button>
                      ))}
                      {searchNotes.map((n) => (
                        <button
                          key={n.id}
                          onClick={() => {
                            if (n.source && n.paperId)
                              openPaper(n.paperId, n.source);
                            else {
                              go("notes");
                              requestAnimationFrame(() =>
                                document.dispatchEvent(
                                  new CustomEvent("open-note", {
                                    detail: n.id,
                                  }),
                                ),
                              );
                            }
                          }}
                        >
                          <NotebookPen />
                          {n.body || n.source?.quote || "笔记"}
                        </button>
                      ))}
                      {term &&
                        Object.values(ws.files).some(
                          (f) => f.indexing === "pending",
                        ) && <p>部分正文仍在建立索引。</p>}
                      {!pagesFound.status && !(
                        searchResults.length +
                        searchProjects.length +
                        searchNotes.length
                      ) && (
                        <p>
                          {term
                            ? "没有找到匹配内容"
                            : "文献库为空，可先导入 PDF。"}
                        </p>
                      )}
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {drag && area !== "import" && (
        <div className="drop-zone import-global-drop">
          <FolderOpen />
          <b>松开以导入 PDF</b>
        </div>
      )}
      {notice}
    </div>
  );
}
