import { useLayoutEffect, useState, type RefObject } from "react";
import { AnnotationEditorType, AnnotationMode, type PDFDocumentProxy } from "pdfjs-dist";
import { EventBus, GenericL10n, LinkTarget, PDFFindController, PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { getLibraryFile } from "./storage";
import { loadPdf } from "./pdf";

export type FindHit = { page: number; occurrence: number; excerpt: string; start: number; length: number };

// PDF.js supplies the normalized text to match() and maps its results back to
// original text-layer offsets. Use the former for previews, the latter for jumps.
class ReaderFind extends PDFFindController {
  private excerpts: string[][] = [];

  override match(query: string | string[], text: string, pageIndex: number) {
    const matches = super.match(query, text, pageIndex);
    this.excerpts[pageIndex] = (matches ?? []).map(({ index, length }) =>
      text.slice(Math.max(0, index - 25), index + length + 45).replace(/\s+/g, " "),
    );
    return matches;
  }

  results(): FindHit[] {
    return (this.pageMatches ?? []).flatMap((starts: number[], pageIndex) =>
      starts.map((start, occurrence) => ({
        page: pageIndex + 1, occurrence, start,
        length: this.pageMatchesLength![pageIndex][occurrence],
        excerpt: this.excerpts[pageIndex][occurrence],
      })),
    );
  }
}

export interface ReaderBook {
  hash: string;
  doc: PDFDocumentProxy;
  viewer: PDFViewer;
  bus: EventBus;
  find: ReaderFind;
}

export function useReaderViewer(
  libraryId: string, hash: string, attempt: number,
  scroll: RefObject<HTMLDivElement | null>, pages: RefObject<HTMLDivElement | null>,
  enabled: boolean,
) {
  const [book, setBook] = useState<ReaderBook>();
  const [sizedBook, setSizedBook] = useState<ReaderBook>();
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const lifetime = new AbortController();
    const { signal } = lifetime;
    let doc: PDFDocumentProxy | undefined;
    let viewer: PDFViewer | undefined;
    setBook(undefined);
    setSizedBook(undefined);
    setError("");

    if (!enabled) return;
    async function open() {
      if (!hash) throw new Error("这篇文献还没有 PDF 附件。");
      const blob = await getLibraryFile(libraryId, hash);
      if (signal.aborted) return;
      doc = await loadPdf(blob);
      if (signal.aborted) { await doc.destroy(); return; }
      const bus = new EventBus();
      const links = new PDFLinkService({
        eventBus: bus, externalLinkTarget: LinkTarget.BLANK, ignoreDestinationZoom: true,
      });
      const find = new ReaderFind({ eventBus: bus, linkService: links, updateMatchesCountOnProgress: false });
      const pageContainer = pages.current!;
      const options = {
        container: scroll.current!, viewer: pageContainer, eventBus: bus,
        linkService: links, findController: find, abortSignal: signal,
        removePageBorders: true, annotationEditorMode: AnnotationEditorType.DISABLE,
        annotationMode: AnnotationMode.ENABLE, imageResourcesPath: "/pdf-support/images/",
      };
      viewer = new PDFViewer(options);
      const session = { hash, doc, viewer, bus, find };
      limitBitmaps(session, scroll.current!, signal);
      bus.on("pagesinit", () => {
        // A PDF without /Lang must not inherit the Chinese UI's fallback font
        // metrics. PDFViewer applies the document's declared language after this event.
        pageContainer.lang = "und";
        setBook(session);
      }, { signal });
      bus.on("pagesloaded", () => setSizedBook(session), { signal });
      bus.on("pagerendered", ({ error, source }: { error?: Error; source: { div: HTMLElement; id: number } }) => {
        if (!error) return;
        const notice = document.createElement("div");
        notice.className = "rd-page-error";
        notice.textContent = "第 " + source.id + " 页显示失败 · " + error.message;
        source.div.append(notice);
      }, { signal });
      links.setViewer(viewer);
      links.setDocument(doc);
      viewer.setDocument(doc);
      await viewer.pagesPromise;
    }
    void open().catch(reason => {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : "无法打开本地 PDF");
    });
    return () => {
      lifetime.abort();
      if (viewer) {
        // In 4.x null is the documented runtime path for detaching the document.
        viewer.setDocument(null!);
        void (viewer.l10n as GenericL10n).destroy();
      }
      if (doc) void doc.destroy();
    };
  }, [libraryId, hash, attempt, scroll, pages, enabled]);
  return { book: book?.hash === hash ? book : undefined, sized: !!book && book === sizedBook, error };
}

// Keep the original rendering scale. Release only completed off-screen bitmaps
// after scrolling settles. PDF.js redraws reset pages on demand.
function limitBitmaps({viewer,bus}: ReaderBook, container: HTMLElement, signal: AbortSignal) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const trim = () => {
    if (signal.aborted) return;
    const bounds=container.getBoundingClientRect();
    if (!bounds.height || !bounds.width) return;
    const margin = document.hidden ? 0 : bounds.height * 0.8;
    const selection=window.getSelection();
    for (const page of viewer.getCachedPageViews()) {
      if (!page.canvas || page.renderingState !== 3 || page.div.contains(document.activeElement)) continue;
      const rect=page.div.getBoundingClientRect();
      if (rect.bottom>=bounds.top-margin && rect.top<=bounds.bottom+margin) continue;
      if (selection && !selection.isCollapsed && selection.containsNode(page.div,true)) continue;
      page.reset();
      page.pdfPage?.cleanup();
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(trim, 380);
  };
  bus.on("pagerendered",schedule,{signal});
  container.addEventListener("scroll",schedule,{passive:true,signal});
  document.addEventListener("visibilitychange",schedule,{signal});
  signal.addEventListener("abort",()=>clearTimeout(timer),{once:true});
}
