import type { TextContent } from "pdfjs-dist/types/src/display/api";

export function abstractPage(items: TextContent["items"]): string;
export function extractAbstract(pages: string[]): string;
export function abstractIssue(original: string): string;
export function inspectAbstract(markdown: string, pages: string[]): {
  issue: string;
  original: string;
  replacement: string;
  markdown: string;
};
