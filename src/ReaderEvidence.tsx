import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MessageSquareText } from "lucide-react";
import { normalizeUnicode } from "pdfjs-dist";
import type { Jump } from "./model";
import type { FindHit, ReaderBook } from "./readerViewer";

export type Box = NonNullable<Jump["rects"]>[number];
export type Mark = { id: string; boxes: Box[]; underline: boolean; active: boolean };
type QuoteTarget = { page: number; quote: string; needle: string; at?: number; before: string; after: string };
export type TextTarget = QuoteTarget | FindHit;
const fold = (s: string) => normalizeUnicode(s).toLowerCase().replace(/\s/g, "");

// PDF.js stores line breaks in the page index, but not as characters in its
// rendered text layer. Reinsert only those hyphens proven to end an indexed
// line. Real hyphens in model names and citations stay significant.
function quoteNeedle(quote: string, raw: string) {
  const needle = fold(quote);
  if (!needle || !raw || fold(raw).includes(needle)) return needle;
  const parts = raw.split(/([-‐\u00ad])[ \t]*\n[ \t]*/u).map(fold);
  let text = "", unbroken = "";
  const map: number[] = [];
  parts.forEach((part, i) => {
    if (i % 2 === 0) {
      for (let j = 0; j < part.length; j++) map.push(text.length + j);
      unbroken += part;
    }
    text += part;
  });
  const at = unbroken.indexOf(needle);
  if (at < 0 || at !== unbroken.lastIndexOf(needle)) return needle;
  return text.slice(map[at], map[at + needle.length - 1] + 1);
}

export function quoteTarget(source: Jump, raw: string): QuoteTarget | undefined {
  const { quote, offset } = source;
  if (!quote || source.rects?.length) return;
  return {
    page: source.page, quote, needle: quoteNeedle(quote, raw),
    at: offset !== undefined && raw.startsWith(quote, offset)
      ? fold(raw.slice(0, offset)).length : undefined,
    before: fold(source.prefix ?? ""), after: fold(source.suffix ?? ""),
  };
}

export function normalizedRects(range: Range, paper: HTMLElement): Box[] {
  const frame = paper.getBoundingClientRect();
  return Array.from(range.getClientRects()).flatMap(r => {
    const left = Math.max(r.left, frame.left), top = Math.max(r.top, frame.top);
    const width = Math.min(r.right, frame.right) - left, height = Math.min(r.bottom, frame.bottom) - top;
    return width > 0.5 && height > 0.5 ? [[
      (left - frame.left) / frame.width, (top - frame.top) / frame.height,
      width / frame.width, height / frame.height,
    ] as Box] : [];
  });
}

function quotePosition(text: string, needle: string, target: QuoteTarget) {
  if (target.at !== undefined && text.startsWith(needle, target.at)) return target.at;
  let best = -1, bestScore = -1;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
    let left = 0, right = 0;
    while (left < target.before.length && text[at - left - 1] === target.before.at(-1 - left)) left++;
    while (right < target.after.length && text[at + needle.length + right] === target.after[right]) right++;
    const score = left + right;
    if (score > bestScore) { best = at; bestScore = score; }
    else if (score === bestScore) best = -1;
  }
  return best;
}

function locate(layer: HTMLElement, paper: HTMLElement, target: TextTarget) {
  // The official search highlighter can split a text span into several nodes.
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const letters: { node: Text; begin: number; end: number }[] = [];
  let text = "";
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    let begin = 0;
    for (const char of node.data) {
      const end = begin + char.length;
      const value = "quote" in target ? fold(char) : char;
      text += value;
      for (let i = 0; i < value.length; i++) letters.push({ node, begin, end });
      begin = end;
    }
  }
  const needle = "quote" in target ? target.needle : "";
  if ("quote" in target && !needle) return [];
  const start = "quote" in target ? quotePosition(text, needle, target) : target.start;
  const length = "quote" in target ? needle.length : target.length;
  if (!length || start < 0 || start + length > letters.length) return [];
  const first = letters[start], last = letters[start + length - 1];
  const range = document.createRange();
  range.setStart(first.node, first.begin);
  range.setEnd(last.node, last.end);
  return normalizedRects(range, paper);
}

export function PageEvidence({ book, page, marks, target, onLocated, onMark }: {
  book: ReaderBook; page: number; marks: Mark[]; target?: TextTarget;
  onLocated: (page: number, box: Box) => void; onMark: (id: string) => void;
}) {
  const host = useMemo(() => {
    const el = document.createElement("div");
    el.className = "rd-evidence-layer";
    return el;
  }, []);
  const [result, setResult] = useState<{ target: TextTarget; boxes: Box[] }>();
  const located = useRef<TextTarget>(undefined);
  useLayoutEffect(() => {
    const view = book.viewer.getPageView(page - 1);
    if (!view) return;
    const paper: HTMLElement = view.div;
    function attach() {
      // Page eviction and zoom can remove custom children from a PDFPageView.
      if (host.parentElement !== paper) paper.append(host);
    }
    function highlight(error?: Error) {
      attach();
      if (!target) return;
      const layer = paper.querySelector<HTMLElement>(".textLayer:not([hidden])");
      if (!error && !layer?.querySelector(".endOfContent")) return;
      const boxes = layer ? locate(layer, paper, target) : [];
      setResult({ target, boxes });
    }
    const controller = new AbortController();
    const options = { signal: controller.signal };
    book.bus.on("pagerendered", (e: {pageNumber: number; error?: Error}) => {
      if (e.pageNumber === page) { attach(); if (e.error) highlight(e.error); }
    }, options);
    book.bus.on("textlayerrendered", (e: {pageNumber: number; error?: Error}) => {
      if (e.pageNumber === page) highlight(e.error);
    }, options);
    highlight();
    return () => { controller.abort(); host.remove(); };
  }, [book, page, target, host]);

  useEffect(() => {
    // Apply the exact passage after the viewer has restored the page and scale.
    if (!target) { located.current = undefined; return; }
    if (result?.target === target && result.boxes.length && located.current !== target) {
      located.current = target;
      onLocated(page, result.boxes[0]);
    }
  }, [page, result, target, onLocated]);

  const found = target && result?.target === target ? result.boxes : [];
  const overlays = found.length ? [...marks, { id: "search-hit", boxes: found, underline: false, active: true }] : marks;
  return createPortal(<>
    {target && "quote" in target && result?.target === target && !found.length && (
      <div className="rd-evidence-fallback" role="status">
        <strong>第 {page} 页 · 未能定位这段原文</strong><blockquote>{target.quote}</blockquote>
      </div>
    )}
    <div className="rd-overlays">
      {overlays.flatMap(m => m.boxes.map(([x, y, w, h], i) => (
        <span key={m.id + i} data-mark={m.id}
          className={"rd-mark" + (m.underline ? " line" : "") + (m.active ? " selected" : "")}
          style={{ left: x * 100 + "%", top: y * 100 + "%", width: w * 100 + "%", height: h * 100 + "%" }}
        />
      )))}
    </div>
    <div className="rd-note-pins">
      {marks.filter(m => m.id !== "external" && m.boxes.length).map(m => (
        <button key={m.id} title="查看这条批注" aria-label="查看这条批注"
          style={{ top: m.boxes[0][1] * 100 + "%" }} onClick={() => onMark(m.id)}>
          <MessageSquareText size={12} />
        </button>
      ))}
    </div>
  </>, host);
}
