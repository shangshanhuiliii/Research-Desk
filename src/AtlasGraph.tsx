import { useMemo, useRef, useState } from "react";
import { ArrowUpRight, ChevronRight, Network, X } from "lucide-react";
import type { Paper } from "./model";
import type { atlasLabels } from "./atlasLabels";
import { seedDirections } from "./directionRules.mjs";
import { labelKey, uniqueLabels } from "./organization";
import "./atlas-graph.css";

type Props = {
  papers: Paper[];
  labels: Map<string, ReturnType<typeof atlasLabels>>;
  order: Map<string, number>;
  links: Map<string, string[]>;
  open: (id: string) => void;
  browse: (category: string, tag?: string, topic?:boolean) => void;
};

const palette = ["#bc4973", "#4773dc", "#8c61cb", "#24858a", "#3860d9", "#118167",
  "#af641a", "#7954d6", "#207da9", "#9d559e", "#307d9a", "#c8584d"];
const captions = ["意图协作", "元素定位", "状态记忆", "规划协作", "工具选择", "验证恢复",
  "数据构造", "策略训练", "环境仿真", "持续适配", "失败诊断", "部署安全"];
const yearOf = (p: Paper) => p.year.trim() || "未知";
const topFirst = (a: [string, number], b: [string, number]) => b[1] - a[1];
function count(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

function groupPapers(papers: Paper[], labels: Props["labels"], order: Props["order"], links: Props["links"]) {
  const groups = new Map<string, Paper[]>();
  for (const p of papers) {
    const name = labels.get(p.id)!.primary;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(p);
  }
  return [...groups].sort(([a], [b]) => (order.get(a) ?? 99) - (order.get(b) ?? 99))
    .map(([name, group], i) => {
      const rows = group.map(p => {
        const { fields, pending, preview, tags: values } = labels.get(p.id)!;
        const tags = uniqueLabels(values);
        const related = (links.get(p.id)??[]).filter(t=>t !== name && t !== "未分类" && groups.has(t));
        return { p, year: yearOf(p), tags, sub: fields["细分方向"], pending, preview, related };
      });
      const code = order.get(name);
      const short = Array.from(name);
      return {
        name, rows,
        color: name === "未分类" ? "#677489" : palette[(code ?? i) % palette.length],
        label: (code !== undefined && seedDirections[code]?.name===name && captions[code]) ||
          (short.length > 5 ? short.slice(0, 4).join("") + "…" : name),
        years: count(rows.map(row => row.year)),
        links: count(rows.flatMap(row => row.related)),
      };
    });
}

type Group = ReturnType<typeof groupPapers>[number];

function Diagram({ groups, active, choose }: {
  groups: Group[]; active: Group; choose: (name: string) => void;
}) {
  // Keep the diagram legible for arbitrarily many personal categories.
  let visible = groups;
  if (groups.length > 12) {
    const ranked = groups.filter(g => g !== active)
      .sort((a,b) => (active.links.get(b.name) ?? 0) - (active.links.get(a.name) ?? 0));
    const shown = new Set([active, ...ranked.slice(0, 11)]);
    visible = groups.filter(g => shown.has(g));
  }
  const point = (i: number, r: number) => {
    const angle = i * 2 * Math.PI / visible.length;
    return { x: 300 + Math.sin(angle) * r, y: 219 - Math.cos(angle) * r };
  };
  const nodes = visible.map((g, i) => ({ ...g, ...point(i, 153), text: point(i, 194) }));
  const edges = nodes.flatMap(a => nodes.flatMap(b => {
    const n = a.links.get(b.name);
    return n ? [{ a, b, n, selected: a.name === active.name }] : [];
  })).sort((a,b) => Number(a.selected) - Number(b.selected));
  return <svg className="ga-graph-svg" viewBox="0 0 600 438" role="group" aria-label="研究方向关联图">
    <circle cx="300" cy="219" r="153" fill="var(--soft)" fillOpacity=".5" stroke="var(--line)" strokeDasharray="4 6" />
    {edges.map(({a, b, n, selected}) => (
      <path key={JSON.stringify([a.name,b.name])}
        d={`M${a.x} ${a.y} Q300 219 ${b.x} ${b.y}`}
        fill="none" stroke={selected ? a.color : "var(--muted)"}
        strokeWidth={selected ? Math.min(14, 1 + n * 1.25) : Math.min(8, n + 1)}
        opacity={selected ? .72 : .10}>
        <title>{a.name+" 关联 "+b.name+" · "+n+" 篇"}</title>
      </path>
    ))}
    {nodes.map(g => {
      const selected = active.name === g.name;
      const radius = Math.min(29, 17 + Math.sqrt(g.rows.length) * 1.4);
      return <g key={g.name} tabIndex={0} role="button" aria-pressed={selected} aria-label={g.name}
        onClick={() => choose(g.name)}
        onKeyDown={event => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            choose(g.name);
          }
        }}>
        <title>{g.name+" · "+g.rows.length+" 篇"}</title>
        <circle cx={g.x} cy={g.y} r={radius + 6} fill={g.color} opacity={selected ? .28 : .09}/>
        <circle cx={g.x} cy={g.y} r={radius} fill={g.color} stroke="var(--surface)" strokeWidth="2"/>
        <text x={g.x} y={g.y + 6} textAnchor="middle" fill="#fff" fontSize={g.rows.length > 999 ? 13 : 17}
          fontWeight="700">{g.rows.length}</text>
        <text x={g.text.x} y={g.text.y + 6} textAnchor={Math.abs(g.text.x - 300) < 10 ? "middle" : g.text.x < 300 ? "end" : "start"}
          fontWeight={selected ? 700 : 500} fill={selected ? "var(--accent)" : "var(--ink)"} fontSize="17">{g.label}</text>
      </g>;
    })}
    {!edges.length && <text x="300" y="224" textAnchor="middle" fontSize="17" fill="var(--muted)">暂无方向关联</text>}
  </svg>;
}

export default function AtlasGraph({ papers, labels, order, links, open, browse }: Props) {
  const groups = useMemo(() => groupPapers(papers, labels, order, links), [papers, labels, order, links]);
  const [selected, setSelected] = useState("");
  const [year, setYear] = useState("");
  const [cross, setCross] = useState("");
  const [tag, setTag] = useState("");
  const panel = useRef<HTMLElement>(null);
  const active = groups.find(g => g.name === selected) ?? groups[0];
  if (!active) return <div className="ga-graph ga-graph-empty"><Network />文献入库后，这里会显示研究方向和关联文献。</div>;

  const years = [...new Set(papers.map(yearOf))].sort();
  const max = Math.max(...groups.flatMap(g => [...g.years.values()]));
  const pendingCount = papers.filter(p => labels.get(p.id)!.pending).length;
  // A platform or mechanism can have the same spelling as a topic.
  // Match the paper-side topic filter when browsing a topic from the graph.
  const subtopics = new Set(active.rows.flatMap(r => r.sub.map(labelKey)));
  const names = new Map<string, string>();
  const sub = new Map<string, number>();
  const tags = new Map<string, number>();
  for (const row of active.rows) {
    for (const value of [...uniqueLabels(row.sub),...row.tags.filter(v=>!subtopics.has(labelKey(v)))]) {
      const key = labelKey(value);
      const name = names.get(key) ?? value;
      names.set(key, name);
      const counts = subtopics.has(key) ? sub : tags;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  const isTopic=subtopics.has(labelKey(tag));
  const results = active.rows.filter(r => (!year || r.year === year) &&
    (!cross || r.related.includes(cross)) && (!tag || (isTopic?r.sub:r.tags).some(t => labelKey(t) === labelKey(tag))));
  const filter = [year, cross, tag].filter(Boolean);
  const example = results.find(r => r.p.atlas?.问题)?.p;
  function choose(name: string, date = "") {
    setSelected(name);
    setYear(date);
    setCross("");
    setTag("");
    if (panel.current) {
      panel.current.scrollTop = 0;
      panel.current.scrollIntoView({block:"nearest"});
    }
  }
  const chips = (counts: Map<string, number>, links = false) => <div className="ga-graph-chips">
    {[...counts].sort(topFirst).map(([name, n]) => {
      const picked = (links ? cross : tag) === name;
      return <button key={name} aria-pressed={picked} onClick={() =>
        (links ? setCross : setTag)(picked ? "" : name)}>{name}<b>{n}</b></button>;
    })}
  </div>;

  return <div className="ga-graph">
    <div className="ga-graph-layout">
      <section className="ga-graph-map">
        <header>
          <h2>主题图谱</h2>
          <span>{groups.length} 个方向 · {papers.length} 篇文献{pendingCount > 0 && ` · ${pendingCount} 篇有待审 AI 建议`}</span>
        </header>
        <div className="ga-graph-overflow"><Diagram groups={groups} active={active} choose={choose}/></div>
        <p>圆内数字是各方向的论文数。连线依据关联方向和同名标签，越粗表示关联论文越多。连线不代表引用关系。</p>
        {groups.length > 12 && <p>图中显示 12 个方向，可通过下拉框或下方年份表切换全部方向。</p>}
      </section>
      <section ref={panel} className="ga-graph-focus">
        <header>
          <select aria-label="研究方向" value={active.name} onChange={e => choose(e.target.value)}>
            {groups.map(g => <option value={g.name} key={g.name}>{g.name} · {g.rows.length}</option>)}
          </select>
          <button className="ga-graph-browse" onClick={() => browse(active.name)}>浏览 {active.rows.length} 篇<ArrowUpRight/></button>
        </header>
        {example && <button className="ga-graph-question" onClick={() => open(example.id)}>
          <span><small>{example.atlas?.简称 || example.title} · 研究问题</small>{example.atlas?.问题}</span><ChevronRight/>
        </button>}
        {sub.size > 0 && <><h3>研究主题标签</h3>{chips(sub)}</>}
        {tags.size > 0 && <details key={active.name} open={!sub.size}>
          <summary>其他标签 · {tags.size}</summary>{chips(tags)}
        </details>}
        <h3>交叉阅读</h3>
        {active.links.size ? chips(active.links, true) : <p>为论文添加与其他方向同名的标签，即可建立方向关联。</p>}
        <header className="ga-graph-results">
          <h3>{filter.length ? "匹配文献" : "从这里读起"} · {results.length} 篇</h3>
          {filter.length > 0 && <button onClick={() => choose(active.name)}>清除筛选<X/></button>}
        </header>
        {filter.length > 0 && <p>{filter.join(" · ")}</p>}
        {tag && !year && !cross && <button className="ga-graph-category" onClick={() => browse(active.name,tag,isTopic)}>
          浏览「{tag}」<ArrowUpRight/>
        </button>}
        {!results.length && <p>当前组合没有匹配的论文，可取消部分筛选条件。</p>}
        <div className="ga-graph-papers" key={JSON.stringify([active.name, ...filter])}>
          {results.map(({p,year:date,pending,preview}) => <button key={p.id} onClick={() => open(p.id)} title={p.title}>
            <span>{p.atlas?.简称 || p.title}</span>
            {pending && <small className="ga-graph-review">{preview ? "AI 方向待审" : "AI 待审"}</small>}
            <small>{date}</small><ChevronRight/>
          </button>)}
        </div>
      </section>
    </div>
    <section className="ga-graph-matrix">
      <header><h2>研究方向与归档年份</h2><span>选择数字查看对应文献</span></header>
      <div className="ga-graph-overflow">
        <table>
          <thead><tr><th scope="col">研究方向</th>{years.map(y => <th scope="col" key={y}>{y}</th>)}</tr></thead>
          <tbody>{groups.map(g => <tr key={g.name}>
            <th scope="row"><button onClick={() => choose(g.name)}><i style={{background:g.color}}/>{g.name}</button></th>
            {years.map(y => {
              const n = g.years.get(y);
              return <td key={y}>{n ? <button aria-label={g.name + " · " + y + " · " + n + " 篇"}
                aria-pressed={active.name === g.name && year === y} onClick={() => choose(g.name, y)}
                style={{background:`color-mix(in srgb,var(--accent) ${8 + 32*n/max}%, var(--surface))`}}>{n}</button> : "–"}</td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>
    </section>
  </div>;
}
