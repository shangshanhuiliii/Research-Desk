import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  Highlighter,
  List,
  Maximize2,
  Minus,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Search,
  Sparkles,
  Sun,
  Underline,
  X,
} from "lucide-react";
import { normalizeUnicode, type PDFDocumentProxy } from "pdfjs-dist";
import { repairFile } from "./storage";
import { useReaderViewer, type FindHit } from "./readerViewer";
import { normalizedRects, PageEvidence, quoteTarget, type Box, type Mark, type TextTarget } from "./ReaderEvidence";
import "pdfjs-dist/web/pdf_viewer.css";
import type { Change, Jump, Workspace } from "./model";
import "./reader.css";
import AssistantDrawer from "./AssistantDrawer";
import { readingQuestion, type ReadingQuestion } from "./readingContext";
import {isGuide} from "./noteSources";
import StudyPane, { StudyNav, type StudyMode } from "./StudyPane";

type OutlineItem = { title: string; page: number; depth: number };

const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n));

function Tool({
  label,
  children,
  action,
  active = false,
  disabled = false,
}: {
  label: string;
  children: ReactNode;
  action: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={"rd-icon" + (active ? " active" : "")}
      aria-label={label}
      title={label}
      onClick={action}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

async function readOutline(doc: PDFDocumentProxy): Promise<OutlineItem[]> {
  const tree = await doc.getOutline();
  const entries: OutlineItem[] = [];
  async function walk(items: NonNullable<typeof tree>, depth: number) {
    for (const item of items) {
      try {
        const dest =
          typeof item.dest === "string"
            ? await doc.getDestination(item.dest)
            : item.dest;
        if (dest?.[0] !== undefined) {
          const idx =
            typeof dest[0] === "number"
              ? dest[0]
              : await doc.getPageIndex(dest[0]);
          entries.push({ title: item.title, page: idx + 1, depth });
        }
      } catch {
        /* Some PDFs contain broken named destinations. */
      }
      await walk(item.items, depth + 1);
    }
  }
  await walk(tree ?? [], 0);
  return entries;
}

type ReaderProps = {
  libraryId: string;
  ws: Workspace;
  paperId: string;
  target?: Jump;
  study?: boolean;
  fromSearch?: URLSearchParams;
  change: Change;
  onBack: () => void;
  notify: (msg: string) => void;
};
type TextSelection = { source: Jump; left: number; top: number };
type Tab = "outline" | "search" | "bookmarks";

function NoteInput({
  id,
  initial,
  change,
}: {
  id: string;
  initial: string;
  change: Change;
}) {
  const [body, setBody] = useState(initial);
  const [feedback, setFeedback] = useState("");
  const serial = useRef(0);
  const pending = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (pending.current === initial) pending.current = undefined;
    if (pending.current === undefined) setBody(initial);
  }, [initial]);
  const persist = (value: string) => {
    const token = ++serial.current;
    pending.current = value;
    setBody(value);
    setFeedback("保存中…");
    void change((d) => {
      const note = d.notes.find((n) => n.id === id);
      if (!note) throw new Error("笔记不存在");
      note.body = value;
      note.updated = Date.now();
    })
      .then(() => {
        if (token === serial.current) setFeedback("已保存到本机");
      })
      .catch(() => {
        if (token === serial.current) setFeedback("保存失败");
      });
  };
  return (
    <div className="rd-editor">
      <textarea
        aria-label="笔记正文"
        placeholder="写下你的想法…"
        value={body}
        onChange={(e) => persist(e.target.value)}
      />
      <small role="status">{feedback}</small>
      {feedback === "保存失败" && (
        <button onClick={() => persist(body)}>重试保存</button>
      )}
    </div>
  );
}

function ResizeBar({
  side,
  resize,
}: {
  side: "left" | "right";
  resize: (w: number) => void;
}) {
  const label = side === "left" ? "目录栏宽度" : "笔记栏宽度";
  return (
    <div
      className="rd-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const panel =
          side === "left"
            ? e.currentTarget.previousElementSibling
            : e.currentTarget.nextElementSibling;
        if (panel)
          resize(
            clamp(
              panel.clientWidth +
                ((e.key === "ArrowLeft") === (side === "left") ? -12 : 12),
              170,
              420,
            ),
          );
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const el = e.currentTarget;
        const panel =
          side === "left" ? el.previousElementSibling : el.nextElementSibling;
        if (!panel) return;
        const start = e.clientX,
          width = panel.clientWidth;
        el.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) =>
          resize(
            clamp(
              width + (ev.clientX - start) * (side === "left" ? 1 : -1),
              170,
              420,
            ),
          );
        const end = () => {
          el.removeEventListener("pointermove", move);
          el.removeEventListener("lostpointercapture", end);
        };
        el.addEventListener("pointermove", move);
        el.addEventListener("lostpointercapture", end);
      }}
    />
  );
}

export default function Reader(props: ReaderProps) {
  return <ReadingSession key={props.libraryId + "/" + props.paperId} {...props} />;
}

function ReadingSession({
  libraryId,
  ws,
  paperId,
  target,
  study = false,
  fromSearch,
  change,
  onBack,
  notify,
}: ReaderProps) {
  const paper = ws.papers.find((p) => p.id === paperId);
  const saved = ws.reading[paperId];
  const [hash, setHash] = useState(
    target?.hash ?? fromSearch?.get("edition") ?? saved?.hash ?? paper?.files[0] ?? "",
  );
  const file = ws.files[hash];
  const scroll = useRef<HTMLDivElement>(null), pages = useRef<HTMLDivElement>(null);
  const [reload, retry] = useState(0);
  const { book, sized, error } = useReaderViewer(libraryId, hash, reload, scroll, pages);
  const doc = book?.doc;
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [loadedOutline, setLoadedOutline] = useState(false);
  const [page, setPage] = useState(1),
    [inputPage, setInputPage] = useState("1");
  const [zoom, setZoom] = useState(saved?.zoom ?? 1);
  const [laneWidth, setLaneWidth] = useState(0);
  const [workspace, setWorkspace] = useState(study);
  const [mode, setMode] = useState<StudyMode>(study && new URLSearchParams(location.hash.slice(1)).has("guide") ? "guide" : study && new URLSearchParams(location.hash.slice(1)).has("topics") ? "topics" : study && !target
    ? fromSearch?.get("section") === "analysis" ? "analysis" : "overview" : "pdf");
  const showPdf = mode === "pdf" || mode === "compare";
  const [left, setLeft] = useState(() => !study && window.innerWidth > 820);
  const [right, setRight] = useState(() => !study && window.innerWidth > 1100);
  const [dirty, setDirty] = useState(false);
  const [lw, setLw] = useState(214),
    [rw, setRw] = useState(276);
  const [tab, setTab] = useState<Tab>("outline"),
    [query, setQuery] = useState("");
  const [focus, setFocus] = useState(false);
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem("reader-paper-theme") || "white";
    } catch {
      return "white";
    }
  });
  const [selection, setSelection] = useState<TextSelection>();
  const [assistant, setAssistant] = useState<ReadingQuestion & { hash: string }>();
  const ask = (draft: ReadingQuestion) => {
    if (!paper?.files.includes(hash)) {
      notify("附件已变更，请重新打开论文。");
      return;
    }
    setAssistant({ ...draft, hash });
    setSelection(undefined);
  };
  const askPdf = (source?: Jump) => {
    const position = source?.hash === hash ? source.page : page;
    const chapter = outline.filter(h => h.page <= position).at(-1)?.title;
    const where = ["PDF 原文", "第 " + position + " 页", chapter].filter(Boolean).join(" · ");
    ask(readingQuestion(hash, where, source?.hash === hash ? source.quote : undefined));
  };
  const [selectedId, setSelectedId] = useState("");
  const [activeHit, setActiveHit] = useState<TextTarget>();
  const [hits, setHits] = useState<FindHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [externalSource, setExternalSource] = useState<Jump>();
  const [activeNotesTab, setActiveNotesTab] = useState<"notes" | "marks">(
    "notes",
  );
  const selectMode = (next: StudyMode) => {
    if (!workspace) setWorkspace(true);
    setMode(next);
    setLeft(false);
    setRight(next === "topics" && window.innerWidth > 820);
    setSelection(undefined);
  };
  const toggleNotes = () => {
    if (mode === "compare" && !right) setMode("analysis");
    setRight(!right);
  };
  const pendingJump = useRef<Jump | undefined>(target ?? (saved?.hash === hash ? saved : undefined));
  const repair = useRef<HTMLInputElement>(null),
    searchBox = useRef<HTMLInputElement>(null);
  const visiblePosition = useRef<Jump | undefined>(undefined);
  const explicitPage = useRef<
    { hash: string; page: number; scrollTop: number } | undefined
  >(undefined);
  const lastPosition = useRef<Jump | undefined>(undefined);
  const positionTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const positionWrite = useRef<Promise<void>>(Promise.resolve());
  const current = useRef({ change, notify, zoom, hash, files: ws.files, book, sized });
  current.current = { change, notify, zoom, hash, files: ws.files, book, sized };
  const width = Math.max(
    50,
    Math.min(920, laneWidth - (laneWidth < 640 ? 36 : 72)) * zoom,
  );
  const notes = useMemo(
    () => ws.notes.filter((n) => n.paperId === paperId),
    [ws.notes, paperId],
  );
  const bookmarks = notes.filter(
    (n) => n.kind === "bookmark" && n.source?.hash === hash,
  );
  const marksByPage = useMemo(() => {
    const grouped = new Map<number, Mark[]>();
    function group(n: number) {
      if (!grouped.has(n)) grouped.set(n, []);
      return grouped.get(n)!;
    }
    for (const note of notes) {
      const s = note.source;
      if (s?.hash === hash && s.rects?.length && note.kind !== "bookmark")
        group(s.page).push({ id: note.id, boxes: s.rects, active: note.id === selectedId,
          underline: note.kind === "underline" });
    }
    if (externalSource?.hash === hash && externalSource.rects?.length) {
      const marks = group(externalSource.page);
      if (!marks.some(m => m.active)) marks.push({
        id: "external", boxes: externalSource.rects, active: true, underline: false,
      });
    }
    if (activeHit) group(activeHit.page);
    return grouped;
  }, [notes, hash, selectedId, externalSource, activeHit]);
  const visibleNotes = notes.filter(
    (n) =>
      n.kind !== "bookmark" &&
      (activeNotesTab === "notes"
        ? n.kind === "note" || Boolean(n.body)
        : Boolean(n.source?.rects?.length)),
  );
  const pageCount = doc?.numPages ?? file?.pages ?? 0;
  const savePosition = useCallback(() => {
    clearTimeout(positionTimer.current);
    const p = lastPosition.current;
    if (!p) return positionWrite.current;
    lastPosition.current = undefined;
    const { change: update, notify: tell, zoom: scale } = current.current;
    positionWrite.current = update((d) => {
      const entry = d.papers.find((item) => item.id === paperId);
      if (!entry) return;
      d.reading[paperId] = { ...p, zoom: scale, updated: Date.now() };
      if (entry.status === "待读") entry.status = "在读";
    }).catch(() => tell("阅读位置保存失败，请检查本地存储。"));
    return positionWrite.current;
  }, [paperId]);
  useEffect(() => {
    document.addEventListener("visibilitychange", savePosition);
    window.addEventListener("pagehide", savePosition);
    return () => {
      document.removeEventListener("visibilitychange", savePosition);
      window.removeEventListener("pagehide", savePosition);
      savePosition();
    };
  }, [savePosition]);
  const track = useCallback(() => {
    const s = scroll.current, viewer = current.current.book?.viewer;
    if (!s || !viewer?.pagesCount || pendingJump.current || s.closest("[inert]")) return;
    const top = s.getBoundingClientRect().top;
    let low = 0,
      high = viewer.pagesCount - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (viewer.getPageView(mid).div.getBoundingClientRect().bottom < top + 28) low = mid + 1;
      else high = mid;
    }
    // Short landscape pages can share a viewport. At the end of the scroll
    // range, an explicit jump may never align its target with the top edge.
    const requested = explicitPage.current;
    if (
      requested?.hash === current.current.hash &&
      Math.abs(requested.scrollTop - s.scrollTop) <= 1
    ) {
      low = requested.page - 1;
    } else {
      explicitPage.current = undefined;
      if (
        s.scrollHeight - s.clientHeight > 1 &&
        s.scrollTop >= s.scrollHeight - s.clientHeight - 1
      )
        low = viewer.pagesCount - 1;
    }
    const r = viewer.getPageView(low).div.getBoundingClientRect();
    const pageNumber = low + 1;
    setPage(pageNumber);
    lastPosition.current = {
      hash: current.current.hash,
      page: pageNumber,
      y: clamp((top - r.top) / r.height, 0, 1),
    };
    visiblePosition.current = lastPosition.current;
    clearTimeout(positionTimer.current);
    positionTimer.current = setTimeout(savePosition, 220);
  }, [savePosition]);
  const go = useCallback(
    (n: number, y = 0, box?: Box) => {
      const s = scroll.current, viewer = current.current.book?.viewer;
      if (!s || !viewer || n < 1 || n > viewer.pagesCount) return;
      viewer.scrollPageIntoView({ pageNumber: n });
      if (y > 0 || box) {
        const r = viewer.getPageView(n - 1).div.getBoundingClientRect();
        const frame = s.getBoundingClientRect();
        if (y > 0) s.scrollTop += r.top - frame.top + r.height * y;
        if (box) {
          const x = r.left + r.width * box[0];
          if (x < frame.left || x + Math.min(24, r.width * box[2]) > frame.right)
            s.scrollLeft += x - frame.left - 24;
        }
      }
      explicitPage.current = {
        hash: current.current.hash,
        page: n,
        scrollTop: s.scrollTop,
      };
      setPage(n);
      track();
    },
    [track],
  );
  const goToSource = useCallback((source: Jump) => {
    const box = source.rects?.[0];
    const n = clamp(source.page, 1, current.current.book?.viewer.pagesCount ?? source.page);
    go(n, Math.max(0, box ? box[1] - 0.07 : source.y ?? 0), box);
  }, [go]);
  const openJump = useCallback(
    (source: Jump) => {
      setSelection(undefined);
      setExternalSource(source);
      current.current.book?.bus.dispatch("findbarclose", {});
      const raw = current.current.files[source.hash]?.texts[source.page - 1] ?? "";
      setActiveHit(quoteTarget(source, raw));
      if (current.current.hash !== source.hash) {
        savePosition();
        pendingJump.current = source;
        setAssistant(undefined);
        setHash(source.hash);
      } else if (!current.current.book || (!current.current.sized && source.page > 1)) {
        pendingJump.current = source;
      } else {
        pendingJump.current = undefined;
        goToSource(source);
      }
    },
    [goToSource, savePosition],
  );
  useEffect(() => {
    if (target) openJump(target);
  }, [target, openJump]);
  useEffect(() => {
    setInputPage(String(page));
  }, [page]);
  useLayoutEffect(() => {
    if (!scroll.current) return;
    const el = scroll.current;
    let lastWidth: number | undefined;
    const resize = () => {
      if (el.clientWidth === lastWidth) return;
      if (
        lastWidth !== undefined &&
        visiblePosition.current?.hash === current.current.hash &&
        !pendingJump.current
      )
        pendingJump.current = visiblePosition.current;
      lastWidth = el.clientWidth;
      setLaneWidth(el.clientWidth);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let cancelled = false;
    setOutline([]);
    setLoadedOutline(false);
    setSelection(undefined);
    if (doc) void readOutline(doc).then(headings => {
      if (!cancelled) setOutline(headings);
    }).catch(() => { /* Broken outlines still allow page navigation. */ }).finally(() => {
      if (!cancelled) setLoadedOutline(true);
    });
    return () => { cancelled = true; };
  }, [doc]);

  useLayoutEffect(() => {
    if (!book || !laneWidth) return;
    const first = book.viewer.getPageView(0);
    const scale = width * first.scale / first.viewport.width;
    if (Math.abs(book.viewer.currentScale - scale) > 0.0001) book.viewer.currentScale = scale;
    const jump = pendingJump.current;
    // Mixed-size documents initially use the dimensions of their first page.
    if (jump?.hash === book.hash && (sized || jump.page === 1)) {
      pendingJump.current = undefined;
      goToSource(jump);
    }
    track();
  }, [book, sized, laneWidth, width, goToSource, track]);

  useEffect(() => {
    setHits([]);
    const term = query.trim();
    setSearching(!!term && tab === "search" && !!book);
    if (!book) return;
    if (tab !== "search" || !term) {
      book.bus.dispatch("findbarclose", {});
      return;
    }
    const done = () => {
      setHits(book.find.results());
      setSearching(false);
    };
    book.bus.on("updatefindmatchescount", done);
    book.bus.dispatch("find", {
      type: "", query: term, highlightAll: true, caseSensitive: false, entireWord: false,
      findPrevious: false, matchDiacritics: false,
    });
    return () => book.bus.off("updatefindmatchescount", done);
  }, [book, query, tab]);

  const onLocated = useCallback(
    (n: number, box: Box) => go(n, Math.max(0, box[1] - 0.1), box),
    [go],
  );
  const switchTab = (next: Tab) => {
    setLeft(true);
    setTab(next);
    if (next === "search")
      requestAnimationFrame(() => searchBox.current?.focus());
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as Element)?.closest?.(".ai-drawer")) return;
      if (e.key === "Escape") {
        setSelection(undefined);
        setFocus(false);
        return;
      }
      if (!showPdf || (e.target as HTMLElement).closest(".study-pane, .study-nav, [role=separator]")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFocus(false);
        switchTab("search");
      }
      if (
        (e.target as HTMLElement).closest(
          "input,textarea,select,[contenteditable],button",
        )
      )
        return;
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        go(clamp(page + (e.key === "ArrowRight" ? 1 : -1), 1, pageCount));
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [go, page, pageCount, showPdf]);
  const capture = () => {
    const sel = window.getSelection();
    if (!sel?.rangeCount || sel.isCollapsed) {
      setSelection(undefined);
      return;
    }
    const range = sel.getRangeAt(0);
    const start =
      range.startContainer.parentElement?.closest<HTMLElement>(".pdfViewer .page");
    const end =
      range.endContainer.parentElement?.closest<HTMLElement>(".pdfViewer .page");
    if (!start || !end) return;
    if (start !== end) {
      setSelection(undefined);
      notify("请在同一页内选择原文。");
      return;
    }
    const quote = normalizeUnicode(sel.toString()).trim(),
      boxes = normalizedRects(range, start);
    if (!quote || !boxes.length) return;
    const r = range.getBoundingClientRect();
    const layer = start.querySelector(".textLayer");
    if (
      !layer?.contains(range.startContainer) ||
      !layer.contains(range.endContainer)
    )
      return;
    const before = range.cloneRange(),
      after = range.cloneRange();
    before.selectNodeContents(layer);
    before.setEnd(range.startContainer, range.startOffset);
    after.selectNodeContents(layer);
    after.setStart(range.endContainer, range.endOffset);
    setSelection({
      left: clamp(r.left, 8, window.innerWidth - 290),
      top: clamp(r.top - 52, 6, window.innerHeight - 55),
      source: {
        hash,
        page: Number(start.dataset.pageNumber),
        quote,
        y: boxes[0][1],
        rects: boxes,
        prefix: before.toString().slice(-32),
        suffix: after.toString().slice(0, 32),
      },
    });
  };
  const add = async (
    kind: "note" | "highlight" | "underline" | "bookmark",
    source: Jump,
  ) => {
    const id = crypto.randomUUID();
    try {
      await change((d) => {
        const owner = d.papers.find(p => p.id === paperId && p.files.includes(source.hash))
          ?? d.papers.find(p => p.files.includes(source.hash));
        if (!owner) throw new Error("原文附件已移出文献库。");
        if (kind === "bookmark" && d.notes.some(n => n.kind === "bookmark" &&
            n.paperId === owner.id && n.source?.hash === source.hash && n.source.page === source.page)) return;
        d.notes.push({
          id,
          paperId: owner.id,
          source,
          kind,
          body: "",
          updated: Date.now(),
        });
      });
      setSelection(undefined);
      window.getSelection()?.removeAllRanges();
      if (kind === "bookmark") {
        notify("书签已保存");
        return;
      }
      setSelectedId(id);
      setExternalSource(undefined);
      setActiveNotesTab(kind === "note" ? "notes" : "marks");
      if (mode === "compare") setMode("pdf");
      setRight(true);
      setFocus(false);
      notify(kind === "note" ? "已建立笔记" : "批注已保存");
      if (kind === "note")
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLTextAreaElement>(".rd-note.chosen textarea")
            ?.focus(),
        );
    } catch {
      notify("保存失败，请重试。");
    }
  };
  const chooseMark = (id: string) => {
    setSelectedId(id);
    setRight(true);
    setFocus(false);
    setActiveNotesTab("marks");
    if (mode === "compare") setMode("pdf");
    const mark = notes.find((n) => n.id === id);
    if (mark?.source) openJump(mark.source);
    requestAnimationFrame(() =>
      document
        .getElementById("rd-note-" + id)
        ?.scrollIntoView({ block: "nearest" }),
    );
  };
  const bookmark = bookmarks.find((n) => n.source?.page === page);
  const toggleBookmark = async () => {
    if (!bookmark) {
      await add("bookmark", visiblePosition.current ?? { hash, page, y: 0 });
      return;
    }
    try {
      await change((d) => {
        d.notes = d.notes.filter((n) => n.id !== bookmark.id);
      });
      notify("书签已移除");
    } catch {
      notify("书签修改失败");
    }
  };
  const openHit = (hit: FindHit) => {
    setActiveHit({ ...hit });
    setExternalSource(undefined);
    go(hit.page);
  };
  const changeScale = (next: number) => {
    const value = clamp(Math.round(next * 100) / 100, 0.5, 2.5);
    if (value !== zoom) {
      pendingJump.current = visiblePosition.current;
      setZoom(value);
    }
  };
  const paperTheme = (value: string) => {
    setTheme(value);
    try {
      localStorage.setItem("reader-paper-theme", value);
    } catch {
      /* Session theme still works. */
    }
  };
  const submitPage = () => {
    const n = Number(inputPage);
    if (Number.isInteger(n) && n >= 1 && n <= pageCount) go(n);
    else setInputPage(String(page));
  };
  const sendBack = async () => {
    track();
    await savePosition();
    onBack();
  };
  const leftVisible = left && !focus && showPdf,
    rightVisible = right && !focus;
  const askButton = showPdf && <button type="button" className="rd-ask"
    aria-label="PDF 问 AI" title="就当前 PDF 页或选中文字提问"
    onMouseDown={e => e.preventDefault()} onClick={() => askPdf(selection?.source)}>
    <Sparkles size={16} /><span>问 AI</span>
  </button>;
  return (<>
    <section
      className={"rd" + (focus ? " rd-focus" : "") + (workspace ? " rd-study" : "")}
      data-layout={mode}
      style={
        { "--rd-left": lw + "px", "--rd-right": rw + "px" } as CSSProperties
      }
    >
      {!focus ? (
        <header className="rd-header">
          <Tool label="返回工作台" action={sendBack}>
            <ArrowLeft />
          </Tool>
          <div className="rd-title">
            <small>{workspace ? "论文研读" : "论文阅读"}</small>
            <strong title={paper?.title}>{paper?.title ?? "文献不存在"}</strong>
          </div>
          <div className="rd-header-tools">
            {paper && paper.files.length > 1 && (
              <select
                aria-label="选择附件版本"
                value={hash}
                onChange={(e) => {
                  if (dirty && !window.confirm("研读稿有未保存的编辑。放弃修改并切换版本？")) return;
                  setActiveHit(undefined);
                  openJump({ hash: e.target.value, page: 1 });
                }}
              >
                {paper.files.map((h) => (
                  <option key={h} value={h}>
                    {ws.files[h]?.name ?? h.slice(0, 10)}
                  </option>
                ))}
              </select>
            )}
            {askButton}
            {!workspace && <Tool label="论文研读" action={() => selectMode("overview")}><BookOpen /></Tool>}
            {showPdf && <Tool
              label="显示或隐藏导航栏"
              active={left}
              action={() => setLeft(!left)}
            >
              {left ? <PanelLeftClose /> : <PanelLeftOpen />}
            </Tool>}
            <Tool
              label="显示或隐藏笔记栏"
              active={right}
              action={toggleNotes}
            >
              {right ? <PanelRightClose /> : <PanelRightOpen />}
            </Tool>
            <Tool label="沉浸阅读" action={() => setFocus(true)}>
              <Maximize2 />
            </Tool>
          </div>
        </header>
      ) : (
        <>
          {askButton}
          <button className="rd-exit" onClick={() => setFocus(false)}>
            <X size={14} /> 退出沉浸 <kbd>Esc</kbd>
          </button>
        </>
      )}
      {!focus && workspace && (
        <StudyNav mode={mode} selectMode={selectMode} hasGuide={ws.notes.some(n=>n.paperId===paper?.id && n.id.startsWith("md-"+hash+"-") && isGuide(n))} />
      )}
      <div className="rd-work">
        {workspace && paper && hash && (
          <StudyPane key={hash} {...{ mode, ws, paper, libraryId, hash, change, notify, fromSearch }}
            onAsk={ask}
            onDirty={setDirty}
            onCite={(number, quote) => {
              if (!Number.isInteger(number) || number < 1 || number > pageCount) {
                notify("当前版本没有这一页，请核对页码。");
                return;
              }
              selectMode(window.innerWidth > 740 ? "compare" : "pdf");
              openJump({ hash, page: number, quote });
            }}
            onSaveSource={source => add("note", source)}
            onRead={() => selectMode("analysis")}
          />
        )}
        {leftVisible && (
          <>
            <aside className="rd-left">
              <div className="rd-side-title">
                <span>
                  <List size={16} /> 阅读导航
                </span>
                <Tool label="收起导航" action={() => setLeft(false)}>
                  <PanelLeftClose />
                </Tool>
              </div>
              <div className="rd-tabs">
                {(
                  [
                    ["outline", "目录"],
                    ["search", "查找"],
                    ["bookmarks", "书签"],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    className={tab === v ? "on" : ""}
                    onClick={() => switchTab(v)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="rd-side-content">
                {tab === "outline" &&
                  (outline.length ? (
                    outline.map((item, i) => (
                      <button
                        className={
                          "rd-navitem" + (item.page === page ? " chosen" : "")
                        }
                        key={i}
                        style={{
                          paddingLeft: Math.min(item.depth, 3) * 12 + 9,
                        }}
                        onClick={() => go(item.page)}
                      >
                        {item.title}
                        <small>{item.page}</small>
                      </button>
                    ))
                  ) : (
                    <>
                      <p className="rd-hint">
                        {loadedOutline
                          ? "此 PDF 没有内置目录，可按页导航。"
                          : "正在读取目录…"}
                      </p>
                      {Array.from({ length: pageCount }, (_, i) => (
                        <button
                          className={
                            "rd-navitem" + (i + 1 === page ? " chosen" : "")
                          }
                          key={i}
                          onClick={() => go(i + 1)}
                        >
                          <span>第 {i + 1} 页</span>
                          <ChevronRight size={12} />
                        </button>
                      ))}
                    </>
                  ))}
                {tab === "search" && (
                  <>
                    <label className="rd-search">
                      <Search size={15} />
                      <input
                        ref={searchBox}
                        placeholder="在本文中查找"
                        aria-label="在本文中查找"
                        value={query}
                        onChange={(e) => {
                          setQuery(e.target.value);
                          setActiveHit(undefined);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && hits.length) {
                            const idx = hits.findIndex(
                              (h) =>
                                h.page === activeHit?.page &&
                                h.occurrence === ("occurrence" in activeHit ? activeHit.occurrence : -1),
                            );
                            openHit(hits[(idx + 1) % hits.length]);
                          }
                        }}
                      />
                    </label>
                    {query && (
                      <p className="rd-hint">
                        {searching ? "正在查找原文…" : hits.length ? hits.length + " 个匹配"
                          : file?.indexing === "ready" && !file.texts.some(t => t.trim())
                            ? "此文档暂无可搜索文字。" : "没有匹配结果"}
                      </p>
                    )}
                    {hits.map((h, i) => (
                      <button
                        key={i}
                        className={
                          "rd-search-hit" +
                          (activeHit?.page === h.page &&
                          ("occurrence" in activeHit ? activeHit.occurrence : -1) === h.occurrence
                            ? " chosen"
                            : "")
                        }
                        onClick={() => openHit(h)}
                      >
                        <small>第 {h.page} 页</small>
                        <span>{h.excerpt}</span>
                      </button>
                    ))}
                  </>
                )}
                {tab === "bookmarks" && (
                  <>
                    {bookmarks.length ? (
                      bookmarks.map((b) => (
                        <button
                          key={b.id}
                          className="rd-navitem"
                          onClick={() => b.source && openJump(b.source)}
                        >
                          <Bookmark size={14} /> 第 {b.source?.page} 页
                          <ChevronRight size={12} />
                        </button>
                      ))
                    ) : (
                      <p className="rd-hint">
                        尚无书签。点击页码旁的书签按钮保存当前位置。
                      </p>
                    )}
                  </>
                )}
              </div>
            </aside>
            <ResizeBar side="left" resize={setLw} />
          </>
        )}
        <main inert={!showPdf} className={"rd-stage rd-theme-" + theme + (showPdf ? "" : " rd-parked")}>
          {!focus && (
            <div className="rd-toolbar">
              <div className="rd-tool-group">
                <Tool
                  label="上一页"
                  disabled={!doc || page <= 1}
                  action={() => go(page - 1)}
                >
                  <ChevronLeft />
                </Tool>
                <input
                  className="rd-page-input"
                  aria-label="当前页码"
                  value={inputPage}
                  onChange={(e) => setInputPage(e.target.value)}
                  onBlur={submitPage}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      submitPage();
                      e.currentTarget.blur();
                    }
                  }}
                />
                <span className="rd-pagetotal">/ {pageCount || "—"}</span>
                <Tool
                  label="下一页"
                  disabled={!doc || page >= pageCount}
                  action={() => go(page + 1)}
                >
                  <ChevronRight />
                </Tool>
                <Tool
                  label={bookmark ? "移除本页书签" : "添加本页书签"}
                  active={!!bookmark}
                  disabled={!doc}
                  action={() => {
                    void toggleBookmark();
                  }}
                >
                  <Bookmark />
                </Tool>
              </div>
              <div className="rd-tool-group">
                <Tool
                  label="缩小"
                  disabled={zoom <= 0.5}
                  action={() => changeScale(zoom - 0.1)}
                >
                  <Minus />
                </Tool>
                <button
                  className="rd-zoom"
                  title="适配栏宽"
                  onClick={() => changeScale(1)}
                >
                  {Math.round(zoom * 100)}%
                </button>
                <Tool
                  label="放大"
                  disabled={zoom >= 2.5}
                  action={() => changeScale(zoom + 0.1)}
                >
                  <Plus />
                </Tool>
              </div>
              <div className="rd-tool-group">
                <Tool label="查找原文" action={() => switchTab("search")}>
                  <Search />
                </Tool>
                <label className="rd-theme-select" title="阅读主题">
                  <Sun size={16} />
                  <select
                    aria-label="阅读主题"
                    value={theme}
                    onChange={(e) => paperTheme(e.target.value)}
                  >
                    <option value="white">纸白</option>
                    <option value="warm">暖纸</option>
                    <option value="night">夜读</option>
                  </select>
                  <ChevronDown size={11} />
                </label>
              </div>
            </div>
          )}
          {!focus &&
            doc &&
            file?.indexing === "ready" &&
            !file.texts[page - 1]?.trim() && (
              <div className="rd-image-page" role="status">
                本页没有可检索文字。可添加书签或页码笔记。
              </div>
            )}
          <div className="rd-viewport">
            <div
              className="rd-scroll"
              ref={scroll}
              onScroll={() => {
                track();
                if (selection) setSelection(undefined);
              }}
              onPointerUp={() => requestAnimationFrame(capture)}
              onKeyUp={(e) => {
                if (e.shiftKey) capture();
              }}
            >
              <div className="pdfViewer" ref={pages} />
              {error ? (
                <div className="rd-empty">
                  <FileText />
                  <strong>无法打开这份 PDF</strong>
                  <p>{error}</p>
                  {hash && (
                    <small>
                      {file?.name ?? "PDF 附件"} · SHA-256 {hash.slice(0, 12)}…
                    </small>
                  )}
                  {externalSource?.hash === hash && (
                    <div className="rd-missing-source">
                      <small>原引用 · 第 {externalSource.page} 页</small>
                      {externalSource.quote && (
                        <blockquote>{externalSource.quote}</blockquote>
                      )}
                    </div>
                  )}
                  {hash && (
                    <button
                      className="rd-solid"
                      onClick={() => repair.current?.click()}
                    >
                      重新关联原文件
                    </button>
                  )}
                </div>
              ) : !doc ? (
                <div className="rd-empty">
                  <BookOpen />
                  <p>正在打开 PDF…</p>
                </div>
              ) : null}
              {book && Array.from(marksByPage, ([n, marks]) => (
                <PageEvidence key={n} book={book} page={n} marks={marks}
                  target={(sized || n === 1) && activeHit?.page === n ? activeHit : undefined}
                  onLocated={onLocated} onMark={chooseMark} />
              ))}
            </div>
          </div>
          <input
            hidden
            ref={repair}
            type="file"
            accept="application/pdf,.pdf"
            onChange={async (e) => {
              const f = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (!f) return;
              try {
                const savedToFolder = await repairFile(libraryId, hash, f);
                retry((n) => n + 1);
                notify(savedToFolder ? "原文件已重新关联" : "原文件已重新关联。可在导入页重试写入本地文件夹。");
              } catch (e) {
                notify(e instanceof Error ? e.message : "原文件校验失败");
              }
            }}
          />
        </main>
        {rightVisible && (
          <>
            <ResizeBar side="right" resize={setRw} />
            <aside className="rd-right">
              <div className="rd-side-title">
                <span>
                  <NotebookPen size={17} /> 我的笔记
                </span>
                <Tool label="收起笔记" action={() => setRight(false)}>
                  <PanelRightClose />
                </Tool>
              </div>
              <div className="rd-tabs">
                <button
                  className={activeNotesTab === "notes" ? "on" : ""}
                  onClick={() => setActiveNotesTab("notes")}
                >
                  笔记
                </button>
                <button
                  className={activeNotesTab === "marks" ? "on" : ""}
                  onClick={() => setActiveNotesTab("marks")}
                >
                  批注
                </button>
              </div>
              <div className="rd-side-content">
                <button
                  className="rd-add"
                  disabled={!doc}
                  onClick={() => {
                    void add("note", {
                      hash,
                      page,
                      y: visiblePosition.current?.y ?? 0,
                    });
                  }}
                >
                  <Plus size={15} /> 添加笔记
                </button>
                {visibleNotes.length ? (
                  visibleNotes
                    .slice()
                    .reverse()
                    .map((n) => (
                      <article
                        key={n.id}
                        id={"rd-note-" + n.id}
                        className={
                          "rd-note" + (n.id === selectedId ? " chosen" : "")
                        }
                      >
                        <button
                          className="rd-note-jump"
                          onClick={() => {
                            setSelectedId(n.id);
                            if (n.source) {
                              if (n.source.hash !== hash && dirty && !window.confirm("研读稿有未保存的编辑。放弃修改并打开引用版本？")) return;
                              if (!showPdf) setMode("pdf");
                              if (window.innerWidth < 821) setRight(false);
                              openJump(n.source);
                            }
                          }}
                        >
                          {n.kind === "highlight" ? (
                            <Highlighter size={13} />
                          ) : n.kind === "underline" ? (
                            <Underline size={13} />
                          ) : (
                            <NotebookPen size={13} />
                          )}{" "}
                          {n.source
                            ? "第 " + n.source.page + " 页"
                            : "论文笔记"}{" "}
                          <ChevronRight size={12} />
                        </button>
                        {n.source?.quote && (
                          <blockquote>{n.source.quote}</blockquote>
                        )}
                        {selectedId === n.id ? (
                          <NoteInput
                            key={n.id}
                            id={n.id}
                            initial={n.body}
                            change={change}
                          />
                        ) : (
                          <button
                            className="rd-note-body"
                            onClick={() => setSelectedId(n.id)}
                          >
                            {n.body || "添加想法…"}
                          </button>
                        )}
                      </article>
                    ))
                ) : (
                  <div className="rd-side-empty">
                    {activeNotesTab === "notes" ? (
                      <NotebookPen />
                    ) : (
                      <Highlighter />
                    )}
                    <p>
                      {activeNotesTab === "notes"
                        ? "阅读时记下想法"
                        : "在原文上留下批注"}
                    </p>
                    <small>选中原文即可高亮、划线或添加笔记。</small>
                  </div>
                )}
              </div>
            </aside>
          </>
        )}
      </div>
      {selection && (
        <div
          className="rd-selection"
          style={{ left: selection.left, top: selection.top }}
          onPointerDown={(e) => e.preventDefault()}
        >
          {(
            [
              ["highlight", "高亮", Highlighter],
              ["underline", "下划线", Underline],
              ["note", "笔记", NotebookPen],
            ] as const
          ).map(([k, name, Icon]) => (
            <button
              key={k}
              onClick={() => {
                void add(k, selection.source);
              }}
            >
              <Icon size={14} />
              {name}
            </button>
          ))}
          <button onClick={() => askPdf(selection.source)} className="rd-selection-ask">
            <Sparkles size={14} />问 AI
          </button>
        </div>
      )}
    </section>
    {assistant && assistant.hash === hash && paper?.files.includes(hash) && (
      <AssistantDrawer key={assistant.context} {...{ ws, libraryId, change, notify }}
        ids={[paperId]} question={assistant.question} context={assistant.context}
        close={() => setAssistant(undefined)} />
    )}
  </>);
}
