// Keep the author's text distinct from the gateway translation. Accept plain
// abstract.md files and retain custom content when standard labels are absent.
export function abstractParts(markdown = "", fallback = "") {
  const source = markdown.trim();
  const marker = /^##[ \t]+(?:摘要中译|中文摘要)(?:[ \t]*·[ \t]*AI[ \t]*翻译)?[ \t]*\r?$/m.exec(source);
  const original = source.slice(0, marker?.index).replace(/^##[ \t]+作者摘要[ \t]*\r?\n/, "").trim();
  return {
    original: original || fallback,
    translated: marker ? source.slice(marker.index + marker[0].length).trim() : "",
    byAI: marker?.[0].includes("AI") ?? false,
  };
}

export type ReadingQuestion = { context: string; question?: string };

export function readingQuestion(hash: string, where: string, quote = ""): ReadingQuestion {
  const text = quote.trim();
  return {
    question: text ? "请结合这篇论文解释选中内容，说明它的依据和适用条件。" : undefined,
    context: [
      hash && "PDF 版本 · " + hash, where,
      text && "选中内容\n" + text.slice(0, 2000) + (text.length > 2000 ? "…（节选）" : ""),
    ].filter(Boolean).join("\n"),
  };
}

// Read only the active pane. A selection in the AI conversation, a second
// document, or an unrelated note must never become an implicit quote.
export function askFromPane(host: HTMLElement | null, hash: string, view: string, inset = 0) {
  if (!host) return readingQuestion(hash, view);
  const input = document.activeElement;
  if (input instanceof HTMLTextAreaElement && host.contains(input)) {
    const quote = input.value.slice(input.selectionStart, input.selectionEnd);
    return readingQuestion(hash, view + " · 编辑中", quote);
  }
  const selection = window.getSelection();
  const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null;
  const selected = range && host.contains(range.startContainer) && host.contains(range.endContainer);
  const node = selected ? range.startContainer : null;
  const probe = host.getBoundingClientRect().top + inset + 65;
  let heading = "";
  for (const el of host.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")) {
    if (!el.getClientRects().length) continue;
    if (node ? !el.contains(node) && !(el.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)
      : el.getBoundingClientRect().top > probe) break;
    heading = el.innerText.trim().slice(0, 150);
  }
  return readingQuestion(hash, [view, heading].filter(Boolean).join(" · "), selected ? range.toString() : "");
}
