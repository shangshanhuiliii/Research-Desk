import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ArrowUpRight, BookOpen, CheckCircle, ChevronDown, CircleHelp, LibraryBig, Presentation, Users, X } from "lucide-react";
import { channels, group, subset, tracks, type Criteria, type Drill, type StatRow, type Stats, type StatsOptions } from "./atlasStats";
import "./atlas-stats.css";

type Props = {
  data:Stats; options:StatsOptions; change:(patch:Partial<StatsOptions>)=>void;
  view:(drill:Drill)=>void; scroll:RefObject<number>;
};
type ChooseGroup = (name:string, criteria:Criteria)=>void;
const tones:Record<string,string>={
  会议:"var(--st-violet)", 期刊:"var(--st-teal)", 工作坊:"var(--st-gold)", 其他:"var(--st-slate)",
  已出版:"var(--st-violet)", 仅查到预印本:"var(--st-blue)", 会议已列出:"var(--st-teal)",
  工作坊已列出:"var(--st-gold)", 技术报告:"var(--st-slate)", 作者自述:"var(--st-rose)",
  未查询:"var(--st-silver)", 暂未查到:"var(--st-dust)",
};
const percent=(n:number,total:number)=>total ? +(n*100/total).toFixed(1)+"%" : "—";
const action=(name:string)=>"查看 "+name+" 的文献";
const icons=[LibraryBig,CheckCircle,Presentation,BookOpen,Users];
const metricIds=["total","published","conference","journal","workshop"];

function Metrics({data,accepted,caption,pick}:{data:Stats;accepted:StatRow[];caption:string;pick:ChooseGroup}) {
  const {rows}=data;
  const cards:[string,number,string,Criteria][]=[
    ["文献总数",rows.length,data.combined ? "已合并 "+data.combined+" 条重复记录" : group(rows,"direction").length+" 个研究方向",{}],
    [caption,accepted.length,"占当前范围 "+percent(accepted.length,rows.length),{counted:true}],
  ];
  for (const channel of channels.slice(0,3)) {
    const criteria={counted:true,channel};
    const papers=subset(accepted,criteria);
    cards.push([channel+"论文",papers.length,group(papers,"venue").length+({会议:" 个会议系列",期刊:" 种期刊",工作坊:" 个工作坊"}[channel]||""),criteria]);
  }
  return <section className="st-metrics" aria-label="统计概况">
    {cards.map(([name,n,hint,criteria],i)=>{
      const Icon=icons[i];
      return <button key={name} disabled={!n} onClick={()=>pick(name,criteria)} aria-label={action(name)}>
        <span><Icon style={{color:tones[channels[i-2]]||"var(--accent)"}}/>{name}</span>
        <strong data-testid={"stat-"+metricIds[i]}>{n}</strong>
        <small>{hint}</small><ArrowUpRight/>
      </button>;
    })}
  </section>;
}

function Years({accepted,pick,caption}:{accepted:StatRow[];pick:ChooseGroup;caption:string}) {
  const years=group(accepted,"year").sort(([a],[b])=>(+a||Infinity)-(+b||Infinity));
  const max=Math.max(1,...years.map(([,list])=>list.length));
  const step=10**Math.floor(Math.log10(max));
  const ceiling=Math.ceil(max/step)*step;
  const types=channels.filter(name=>accepted.some(r=>r.channel===name));
  return <section className="st-chart st-years">
    <header><h3>发表年份</h3><div className="st-key">
      {types.map(channel=><button key={channel} aria-label={"按年份图例查看"+channel+"论文"} onClick={()=>pick(channel,{counted:true,channel})}>
        <i style={{background:tones[channel]}}/>{channel}</button>)}
    </div></header>
    {years.length ? <div className="st-plot">
      <div className="st-axis" aria-hidden>{[1,.75,.5,.25,0].map(n=>
        <span key={n}>{Number.isInteger(n*ceiling)?n*ceiling:""}</span>)}</div>
      <div className="st-bars">
        {years.map(([year,list])=>{
          const name=year ? year+" 年":"年份待核";
          const counts=types.map(type=>list.filter(r=>r.channel===type).length);
          const tip=types.map((type,i)=>type+" "+counts[i]).join(" · ");
          return <button key={year} aria-label={action(name)} title={name+" · "+tip}
            onClick={()=>pick(name,{counted:true,year})}>
            <span className="st-stack" style={{height:(list.length*100/ceiling)+"%"}}>
              <b>{list.length}</b>
              {types.map((type,i)=>counts[i]>0 && <i key={type}
                style={{height:percent(counts[i],list.length),background:tones[type]}}/>)}
            </span>
            <span>{year||"待核"}</span>
          </button>;
        })}
      </div>
    </div> : <p className="st-empty">当前范围暂无{caption}的论文</p>}
  </section>;
}

function StatusChart({rows,pick}:{rows:StatRow[];pick:ChooseGroup}) {
  const [hover,setHover]=useState("");
  const statuses=group(rows,"status");
  const current=statuses.find(([name])=>name===hover);
  let start=0;
  return <section className="st-chart st-status">
    <header><h3>发表状态</h3><small>共 {rows.length} 篇</small></header>
    <div className="st-status-body" onMouseLeave={()=>setHover("")}>
      <div className="st-ring">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          {statuses.map(([name,list])=>{
            const length=list.length*100/rows.length;
            const offset=start;
            start+=length;
            return <circle key={name} cx="50" cy="50" r="41" fill="none" pathLength="100" stroke={tones[name]}
              transform="rotate(-90 50 50)" strokeDasharray={Math.max(.25,length-(statuses.length>1 ? .45 : 0))+" 100"}
              strokeDashoffset={-offset} strokeWidth={hover===name?14:11}
              onMouseEnter={()=>setHover(name)} onMouseLeave={()=>setHover("")}
              onClick={()=>pick(name,{status:name})}/>;
          })}
        </svg>
        <div><strong>{current?.[1].length??rows.length}</strong><small>{current?.[0]||"文献总数"}</small></div>
      </div>
      <div className="st-status-list">
        {statuses.map(([status,list])=><button key={status} aria-label={action(status)+"（状态）"}
          data-highlight={hover===status} onMouseEnter={()=>setHover(status)}
          onFocus={()=>setHover(status)} onBlur={()=>setHover("")} onClick={()=>pick(status,{status})}>
          <i style={{background:tones[status]}}/><span>{status}</span>
          <b>{list.length}</b><small>{percent(list.length,rows.length)}</small>
        </button>)}
      </div>
    </div>
  </section>;
}
function Ranking({groups,expand,expanded,pick,empty,acceptedOnly}:{
  groups:[string,StatRow[]][]; expand:()=>void;expanded:boolean;
  pick:(name:string)=>void;empty:string;acceptedOnly?:{caption:string;select:(name:string)=>void};
}) {
  const max=groups[0]?.[1].length||1;
  const limit=8;
  if(!groups.length)return <p className="st-empty">{empty}</p>;
  return <div className="st-ranking" data-directions={!!acceptedOnly}>
    {(expanded?groups:groups.slice(0,limit)).map(([name,list])=>{
      const n=list.length;
      const counted=acceptedOnly ? list.filter(r=>r.counted).length : n;
      const label=name+" · 共 "+n+" 篇";
      return <div key={name} className="st-row">
        <button className="st-name" onClick={()=>pick(name)} title={label} aria-label={action(name)}>
          <span>{name}</span>
          <span className="st-line"><span style={{width:percent(n,max)}}>
            <i style={{width:percent(counted,n)}}/></span></span>
        </button>
        {acceptedOnly && <button className="st-n" disabled={!counted} onClick={()=>acceptedOnly.select(name)}
          title={name+" · "+acceptedOnly.caption+" "+counted+" 篇"}
          aria-label={action(name+" · "+acceptedOnly.caption)}>{counted}</button>}
        <button className="st-n" title={label} aria-label={action(name+" · 全部")} onClick={()=>pick(name)}><b>{n}</b></button>
      </div>;
    })}
    {groups.length>limit && <button className="st-more" aria-expanded={expanded} onClick={expand}>
      {expanded?"收起":"查看全部 "+groups.length+" 项"}<ChevronDown/></button>}
  </div>;
}

function Channels({options,accepted,pick,change}:PickProps & {accepted:StatRow[]}) {
  const {channel,track}=options;
  const criteria:Criteria={counted:true,channel,...(track?{track}:{})};
  const groups=group(subset(accepted,criteria),"venue");
  return <section className="st-chart st-venues">
    <header><h3>发表渠道</h3>
      <div className="st-options" role="group" aria-label="渠道类型">
        {channels.map(c=>(c!=="其他"||c===channel||accepted.some(r=>r.channel===c)) &&
          <button key={c} aria-label={c} aria-pressed={channel===c}
            onClick={()=>change({channel:c,track:"",expanded:false})}>{c}</button>)}
      </div>
    </header>
    <div className="st-sub">
      {channel==="会议" ? <select aria-label="会议赛道" value={track} onChange={e=>change({track:e.target.value,expanded:false})}>
        <option value="">全部赛道</option>
        {tracks.map(t=><option key={t} value={t}>{t}</option>)}
      </select> : <span>{channel==="期刊"?"期刊名称":channel==="工作坊"?"工作坊名称":"其他渠道"}</span>}
      <span>{groups.length} {channel==="期刊"?"种":"个"}{channel==="会议"?"会议系列":channel} · {groups.reduce((n,[,list])=>n+list.length,0)} 篇</span>
    </div>
    <Ranking groups={groups} expanded={options.expanded} expand={()=>change({expanded:!options.expanded})}
      empty="当前范围暂无对应渠道的论文" pick={venue=>pick(venue,{...criteria,venue})}/>
  </section>;
}
type PickProps=Pick<Props,"options"|"change"> & {pick:ChooseGroup};

export default function AtlasStats({data,options,change,view,scroll}:Props) {
  const el=useRef<HTMLDivElement>(null);
  const [help,toggle]=useState(false);
  const {rows,year,direction,years,directions}=data;
  const accepted=subset(rows,{counted:true});
  const caption=options.listed?"出版或列出":"已出版";
  const groups=group(rows,"direction");
  const pending=rows.filter(r=>r.preview).length;
  useLayoutEffect(()=>{if(el.current)el.current.scrollTop=scroll.current},[scroll]);
  const pick:ChooseGroup=(name,criteria)=>{
    scroll.current=el.current?.scrollTop||0;
    const context=[direction,year,criteria.counted&&caption,criteria.track,name];
    view({criteria,name:[...new Set(context.filter(Boolean))].join(" · ")});
  };
  return <div className="ga-stats" ref={el} tabIndex={0} aria-label="Atlas 发表统计"
    onScroll={e=>{scroll.current=e.currentTarget.scrollTop}}>
    <div className="st-inner">
      <div className="st-tools">
        <div><h2>发表统计</h2>
          <button className="st-help" aria-expanded={help} onClick={()=>toggle(!help)}>
            <CircleHelp/>统计口径</button></div>
        <div className="st-filters">
          <select aria-label="统计研究方向" value={direction} onChange={e=>change({direction:e.target.value})}>
            <option value="">全部研究方向</option>{directions.map(d=><option key={d}>{d}</option>)}
          </select>
          <select aria-label="统计年份" value={year} onChange={e=>change({year:e.target.value})}>
            <option value="">全部年份</option>{years.map(y=><option key={y} value={y}>{y} 年</option>)}
          </select>
          <label title="将会议和工作坊官方列出的论文一并计入年份和渠道">
            <input type="checkbox" checked={options.listed} onChange={e=>change({listed:e.target.checked})}/>
            含官方列出</label>
          {(direction || year) && <button onClick={()=>change({year:"",direction:""})}><X/>清除筛选</button>}
        </div>
      </div>
      {help && <section className="st-explain">
        <p>按当前文献库或专题统计，每条文献使用 Atlas 选中的 PDF 版本。按论文去重时优先匹配正式 DOI，再按 arXiv 编号归并无冲突的版本。以证据更强、版本更新的记录为代表，原文献不变。</p>
        <p>年份和渠道默认统计已出版论文。勾选「含官方列出」可加入会议及工作坊列出的论文。年份采用出版或官方列出年份，不用稿件日期补缺。会议系列包括主会、Findings、专项赛道和 Demo，工作坊单列。</p>
        <p>发表状态和研究方向涵盖当前筛选范围内的所有文献。每篇只计入一个 Atlas 主方向，优先采用专题分类。点击图表或数字即可查看文献。</p>
      </section>}
      {!rows.length ? <div className="st-empty">{data.size?"没有同时符合这些条件的文献，请调整筛选。":"当前范围还没有文献。请先添加论文或切换专题。"}</div> : <>
        <Metrics {...{data,accepted,caption,pick}}/>
        <div className="st-grid">
          <Years {...{accepted,pick,caption}}/>
          <StatusChart {...{rows,pick}}/>
          <Channels {...{options,accepted,pick,change}}/>
          <section className="st-chart st-directions">
            <header><h3>研究方向</h3><small>共 {groups.length} 个方向</small></header>
            <div className="st-sub">
              <span>{pending ? "含 "+pending+" 篇待审分类":"按主方向统计"}</span>
              <div className="st-key"><span><i/>{caption}</span><span><i/>总计</span></div>
            </div>
            <Ranking acceptedOnly={{caption,select:direction=>pick(direction,{direction,counted:true})}}
              groups={groups} expanded={options.directionsExpanded}
              expand={()=>change({directionsExpanded:!options.directionsExpanded})}
              pick={direction=>pick(direction,{direction})} empty="暂无研究方向"/>
          </section>
        </div>
      </>}
    </div>
  </div>;
}
