import type { Workspace } from "./model";
import { directionKey, seedDirections, validDirection, type Direction } from "./directionRules.mjs";

export const directionCatalog = (ws:Workspace) => ws.directions ?? seedDirections;

function lookup(value:string, catalog:Direction[]) {
  const id=directionKey(value);
  return catalog.find(d=>directionKey(d.name)===id || d.aliases.some(a=>directionKey(a)===id));
}

export function directionName(value:string, catalog:Direction[]) {
  return lookup(value,catalog)?.name ?? value;
}

export function validCatalog(data:unknown): data is Direction[] {
  if (!Array.isArray(data) || !seedDirections.every(s=>data.some(d=>d?.id===s.id))) return false;
  const ids=new Set<string>(), seen=new Map<string,string>();
  for (const d of data) {
    if (!d || typeof d.id!=="string" || !d.id || ids.has(d.id) || !Array.isArray(d.aliases)) return false;
    ids.add(d.id);
    for (const value of [d.name,...d.aliases]) {
      if (!validDirection(value)) return false;
      const key=directionKey(value);
      if (seen.has(key) && seen.get(key)!==d.id) return false;
      seen.set(key,d.id);
    }
  }
  return true;
}

export function registerDirection(ws:Workspace, name:string) {
  if (!validDirection(name) || lookup(name,directionCatalog(ws))) return false;
  ws.directions=[...directionCatalog(ws),{id:crypto.randomUUID(),name,aliases:[]}];
  return true;
}

// Preserve all old spellings as local aliases. Paper annotations and Markdown stay intact.
export function editDirection(ws:Workspace, id:string, value:string, merge=false) {
  const catalog=directionCatalog(ws);
  const current=catalog.find(d=>d.id===id);
  const target=catalog.find(d=>d.id===value);
  if (!current || !value || (merge && (!target || id===value || seedDirections.some(d=>d.id===id))))
    throw Error("方向已变化，请重新选择。");
  const aliases=[...current.aliases,current.name];
  const next=merge
    ? catalog.filter(d=>d.id!==id).map(d=>d.id===value ? {...d,aliases:[...d.aliases,...aliases]} : d)
    : catalog.map(d=>d.id===id ? {...d,name:value,aliases:aliases.filter(a=>a!==value)} : d);
  if (!validCatalog(next)) throw Error("该名称已被其他方向使用，或名称格式无效。");
  ws.directions=next;
}
