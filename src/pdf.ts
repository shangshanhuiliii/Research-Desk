import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

export async function loadPdf(blob: Blob): Promise<PDFDocumentProxy> {
  return getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    cMapUrl: "/pdf-support/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdf-support/standard_fonts/",
    isEvalSupported: false,
    enableXfa: false,
  }).promise;
}

export async function paperMetadata(pdf: PDFDocumentProxy, name: string) {
  const fields = {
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
    fields.title =
      value(metadata?.get("dc:title")) ||
      value(documentInfo.Title) ||
      fields.title;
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
