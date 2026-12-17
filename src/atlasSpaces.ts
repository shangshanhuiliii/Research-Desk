import type { Workspace } from "./model";
import { cleanLabel, labelKey } from "./organization";

export type AtlasSpace = NonNullable<Workspace["atlasSpaces"]>[number];

// A space stores only membership and overrides. No PDF, note, or paper is copied.
export function atlasView(ws: Workspace, space?: AtlasSpace): Workspace {
  if (!space) return ws;
  const ids = new Set(space.paperIds);
  const papers = ws.papers.filter(p => ids.has(p.id)).map(p => {
    const category = Object.hasOwn(space.categories, p.id) && space.categories[p.id];
    return category ? { ...p, category } : p;
  });
  return { ...ws, papers, atlasCompare: space.compare ?? [] };
}

export function saveSpace(draft: Workspace, edited: AtlasSpace, original?: AtlasSpace) {
  const spaces = draft.atlasSpaces ??= [];
  const i = spaces.findIndex(s => s.id === edited.id);
  if (spaces[i]?.updated !== original?.updated) throw Error("专题已在其他窗口修改，请重新打开。");
  const name = cleanLabel(edited.name);
  if (!name) throw Error("请填写专题名称。");
  if (spaces.some(s => s.id !== edited.id && labelKey(s.name) === labelKey(name))) {
    throw Error("已存在同名专题，请换一个名称。");
  }
  const known = new Set(draft.papers.map(p => p.id));
  const ids = new Set(edited.paperIds);
  if ([...ids].some(id => !known.has(id))) throw Error("部分文献已移除或合并，请重新选择。");
  if (!ids.size) throw Error("请至少选择一篇文献。");
  const next: AtlasSpace = {
    id: edited.id, name, paperIds: [...ids], updated: Date.now(),
    categories: Object.fromEntries(Object.entries(edited.categories)
      .filter(([id, value]) => ids.has(id) && cleanLabel(value)).map(([id,value]) => [id,cleanLabel(value)])),
    compare: (spaces[i]?.compare ?? []).filter(id => ids.has(id)),
  };
  if (i === -1) spaces.unshift(next);
  else spaces[i] = next;
}

export function rememberSpace(libraryId: string, id: string) {
  try { sessionStorage.setItem("atlas.scope." + libraryId, id); } catch { /* Optional UI state. */ }
}
export function previousSpace(libraryId: string) {
  try { return sessionStorage.getItem("atlas.scope." + libraryId) || ""; } catch { return ""; }
}
