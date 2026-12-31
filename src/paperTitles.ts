import type { Paper } from "./model";

type Titles = Pick<Paper, "title" | "titleZh" | "titleAliases">;

const key = (title: string) =>
  title.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();

// Keep only saved original titles and existing aliases. Translations and
// unsaved input never become searchable history.
function rememberTitles(paper: Titles, additions: string[]) {
  const seen = new Set([key(paper.title)]);
  const aliases: string[] = [];
  for (const title of [...(paper.titleAliases ?? []), ...additions]) {
    const normalized = key(title);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    aliases.push(title.trim());
  }
  if (aliases.length) paper.titleAliases = aliases;
  else delete paper.titleAliases;
}

export function updatePaperTitles(paper: Titles, edit: Partial<Pick<Titles, "title" | "titleZh">>) {
  if (edit.title !== undefined && edit.title.trim() !== paper.title) {
    const previous = paper.title;
    paper.title = edit.title.trim();
    rememberTitles(paper, [previous]);
  }
  if (edit.titleZh !== undefined) paper.titleZh = edit.titleZh.trim() || undefined;
}

export function mergePaperTitles(target: Titles, source: Titles) {
  if (!target.titleZh?.trim() && source.titleZh?.trim()) target.titleZh = source.titleZh.trim();
  rememberTitles(target, [...(source.titleAliases ?? []), source.title]);
}
