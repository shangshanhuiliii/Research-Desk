export const stages = ["灵感", "调研中", "验证中", "已搁置", "已归档"] as const;
export type Idea = {
  id: string; revision: string; created: number; updated: number;
  stage: typeof stages[number]; tags: string[]; starred: boolean; paperIds: string[];
  title: string; original: string; question: string; review: string; experiment: string; notes: string;
};
export const fields = {
  original: "最初的想法", question: "研究问题", review: "查新记录",
  experiment: "最小实验", notes: "我的笔记",
} as const;
const sections = Object.keys(fields) as (keyof typeof fields)[];
type Entry = { id: string; revision: string; markdown: string };

export function newIdea(): Idea {
  return {id: crypto.randomUUID(), revision: "", created: Date.now(), updated: Date.now(),
    stage: "灵感", tags: [], starred: false, paperIds: [],
    title: "", original: "", question: "", review: "", experiment: "", notes: ""};
}

function heading(key: keyof typeof fields) {
  return "## " + fields[key] + " <!-- idea:" + key + " -->";
}

export function ideaMarkdown(idea: Idea) {
  const {created, updated, stage, tags, starred, paperIds} = idea;
  const meta = JSON.stringify({created, updated, stage, tags, starred, paperIds}).replace(/>/g, "\\u003e");
  return ["<!-- research-desk " + meta + " -->", "# " + idea.title,
    ...sections.flatMap(k => [heading(k), idea[k]])].join("\n\n") + "\n";
}

// Only the marked headings are structural. Ordinary Markdown headings belong to the author's text.
function parse({id, revision, markdown}: Entry): Idea {
  const text = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const head = /^<!-- research-desk (.+) -->\n+# ([^\n]+)\n+/.exec(text);
  if (!head) throw Error("缺少想法标题或元数据");
  const {created, updated, stage, tags, starred, paperIds} = JSON.parse(head[1]);
  const strings = (x: unknown) => Array.isArray(x) && x.every(v => typeof v === "string");
  if (!stages.includes(stage) || !Number.isFinite(created) || !Number.isFinite(updated) ||
      !strings(tags) || !strings(paperIds) || typeof starred !== "boolean") throw Error("想法元数据有误");
  const item: Idea = {id, revision, created, updated, stage, tags, starred, paperIds, title: head[2].trim(),
    original: "", question: "", review: "", experiment: "", notes: ""};
  const content = text.slice(head[0].length);
  let offset = 0;
  for (const [i,k] of sections.entries()) {
    const marker = heading(k);
    if (!content.startsWith(marker, offset)) throw Error("未找到" + fields[k]);
    const start = offset + marker.length;
    const end = i === sections.length-1 ? content.length : content.indexOf("\n"+heading(sections[i+1]), start);
    if (end < 0) throw Error("章节不完整");
    item[k] = content.slice(start, end).replace(/^\n{1,2}|\n{1,2}$/g, "");
    offset = end + 1;
  }
  if (!item.title || !item.original.trim()) throw Error("想法内容为空");
  return item;
}

const api = (id: string) => "/api/readings/" + id + "/ideas";
const headers = {"X-Research-Workspace": "readings"};
const service = "请启动新版研读台本机服务，再重新加载想法库。";
async function json(response: Response) {
  if (!response.headers.get("content-type")?.startsWith("application/json")) throw Error(service);
  const result = await response.json();
  if (!response.ok) throw Error(result.error || service);
  return result;
}
export async function loadIdeas(libraryId: string) {
  const url = api(libraryId);
  const cache = await caches.open("yandutai-readings").catch(() => null);
  const live = await fetch(url,{headers,cache:"no-store"}).catch(() => null);
  const response = live || await cache?.match(url);
  if (!response) throw Error(service);
  const {items}: {items: Entry[]} = await json(response);
  if (live && cache) {
    if (items.length) await cache.put(url, Response.json({items})).catch(() => {});
    else await cache.delete(url).catch(() => {});
  }
  const errors: string[] = [], ideas: Idea[] = [];
  for (const entry of items) {
    try { ideas.push(parse(entry)); }
    catch (e) { errors.push(entry.id + ".md · " + (e as Error).message); }
  }
  return {ideas: ideas.sort((a,b) => b.created-a.created), errors, offline: !live};
}

export async function writeIdea(libraryId: string, item: Idea) {
  const body = ideaMarkdown(item);
  const copy = parse({...item,markdown:body});
  if (sections.some(k => copy[k] !== item[k])) throw Error("请保留想法库专用的章节标记。");
  const response = await fetch(api(libraryId)+"/"+item.id+".md", {
    method:"PUT", headers:{...headers,"Content-Type":"text/markdown; charset=utf-8",
      ...(item.revision ? {"If-Match":item.revision} : {})}, body,
  }).catch(() => { throw Error(service); });
  const {sha256} = await json(response);
  return {...item, revision:sha256};
}
