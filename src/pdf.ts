import { arxivId, filenameArxiv, frontArxiv } from "./arxiv.mjs";
import { abstractIssue, abstractPage, extractAbstract } from "./abstractQuality.mjs";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
  type PDFWorker,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

export async function loadPdf(blob: Blob | ArrayBuffer, worker?: PDFWorker): Promise<PDFDocumentProxy> {
  return getDocument({
    worker,
    data: new Uint8Array(blob instanceof ArrayBuffer ? blob : await blob.arrayBuffer()),
    cMapUrl: "/pdf-support/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdf-support/standard_fonts/",
    isEvalSupported: false,
    enableXfa: false,
  }).promise;
}

export async function paperMetadata(pdf: PDFDocumentProxy, name: string) {
  const fields = {
    doi: "",
    arxiv: "",
    hasTitle: false,
    title: name.replace(/\.pdf$/i, "") || name,
    authors: "",
    year: "",
    abstract: "",
  };
  // Missing or malformed optional metadata should not prevent reading a valid file.
  try {
    const { info, metadata } = await pdf.getMetadata();
    const documentInfo = info as Record<string, unknown>;
    function value(input: unknown) {
      const raw = Array.isArray(input)
        ? input.filter((item) => typeof item === "string").join(", ")
        : input;
      return typeof raw === "string" ? raw.replace(/\u0000/g, "").trim() : "";
    }
    const title = value(metadata?.get("dc:title")) || value(documentInfo.Title);
    fields.hasTitle = !!title;
    fields.title = title || fields.title;
    const identifier = value(metadata?.get("prism:doi")) || value(metadata?.get("dc:identifier")) || value(documentInfo.DOI);
    fields.arxiv = arxivId(value(metadata?.get("dc:identifier"))) || arxivId(identifier) || arxivId(value(documentInfo.arXiv));
    fields.doi = identifier.match(/^\s*(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/[^\s<>"]+)\s*$/i)?.[1] || "";
    fields.authors =
      value(metadata?.get("dc:creator")) || value(documentInfo.Author);
    fields.abstract = value(metadata?.get("dc:description"));
    // A PDF creation date can be years newer than the publication.
    const published =
      value(metadata?.get("prism:publicationdate")) ||
      value(metadata?.get("dc:date"));
    fields.year = published.match(/\b(?:19|20)\d{2}\b/)?.[0] ?? "";
  } catch {
    /* The filename remains a usable, editable title. */
  }
  // Build a layout-aware abstract before background indexing is ready.
  // Avoid reusing ACM subject codes or conference names as an abstract.
  if (abstractIssue(fields.abstract)) fields.abstract = "";
  if (!fields.abstract || !fields.arxiv) {
    const front: string[] = [];
    try {
      for (let n = 1; n <= Math.min(3, pdf.numPages); n++) {
        const page = await pdf.getPage(n);
        try {
          const {items} = await page.getTextContent();
          if (n===1 && !fields.arxiv) {
            // arXiv's vertical margin stamp is removed from the abstract layout.
            fields.arxiv = frontArxiv(items.flatMap(item=>"str" in item ? [item.str] : []));
          }
          if (!fields.abstract) front.push(abstractPage(items));
        } finally {
          page.cleanup();
        }
        fields.abstract ||= extractAbstract(front);
        if (fields.abstract) break;
      }
    } catch {
      /* Optional abstract extraction must not prevent importing the PDF. */
    }
  }
  fields.arxiv ||= filenameArxiv(name);
  return fields;
}

export async function pageText(
  pdf: PDFDocumentProxy,
  number: number,
): Promise<string> {
  const page = await pdf.getPage(number);
  try {
    const { items } = await page.getTextContent();
    return items
      .map((item) =>
        "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "",
      )
      .join("")
      .trim();
  } finally {
    page.cleanup();
  }
}
