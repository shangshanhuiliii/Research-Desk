import {
  BookOpen,
  FolderOpen,
  FolderPlus,
  Folder,
  LibraryBig,
  ChevronRight,
  FileText,
  Clock3,
  Bookmark,
} from "lucide-react";
import type { Workspace, Paper, Area } from "./model";
const date = (n: number) =>
  new Date(n).toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
function Folio() {
  return (
    <div className="folio" aria-hidden="true">
      <div className="sheet rear" />
      <div className="sheet inner" />
      <div className="sheet front">
        <div className="binding" />
        <div className="folio-stamp">
          <BookOpen size={21} strokeWidth={1.5} />
          <i />
          <i />
          <i />
        </div>
        <div className="folio-art" />
        <div className="ribbon" />
      </div>
      <div className="folio-shadow" />
    </div>
  );
}
export default function Home({
  ws,
  openPaper,
  go,
  openProject,
}: {
  ws: Workspace;
  openPaper: (id: string) => void;
  go: (a: Area) => void;
  openProject: (id: string) => void;
}) {
  const papers = ws.papers.filter((p) => !p.inbox),
    recent = [...papers].sort((a, b) => b.added - a.added).slice(0, 4);
  const resume = Object.entries(ws.reading)
    .sort((a, b) => b[1].updated - a[1].updated)
    .map(([id]) => papers.find((p) => p.id === id))
    .filter((p): p is Paper => !!p);
  const lead = resume[0] || recent[0],
    position = lead ? ws.reading[lead.id] : undefined;
  const projects = [...ws.projects]
    .sort((a, b) => b.updated - a.updated)
    .slice(0, 3);
  return (
    <main className="page home">
      <header className="page-title">
        <div>
          <h1>工作概览</h1>
          <p>
            {new Intl.DateTimeFormat("zh-CN", {
              year: "numeric",
              month: "long",
              day: "numeric",
              weekday: "long",
            }).format(new Date())}
          </p>
        </div>
      </header>
      <section className="continue-card">
        <div className="continue-copy">
          <div className="eyeline">
            <span className="dash" />
            继续阅读
          </div>
          <h2>{lead ? lead.title : "从第一篇论文开始"}</h2>
          {lead?.titleZh && <div className="title-zh">{lead.titleZh}</div>}
          <p>
            {lead
              ? [
                  lead.authors || "作者待补充",
                  position
                    ? "上次读到第 " + position.page + " 页"
                    : "已加入文献库",
                ].join(" · ")
              : "将本地 PDF 收进文献库，从阅读中留下你的第一条笔记。"}
          </p>
          <button
            className="hero-action"
            onClick={() => (lead ? openPaper(lead.id) : go("import"))}
          >
            {lead ? <BookOpen /> : <FolderOpen />}
            {lead ? (position ? "继续阅读" : "打开论文") : "导入 PDF"}
          </button>
        </div>
        <Folio />
      </section>
      <div className="home-columns">
        <section>
          <div className="section-heading">
            <h2>
              <Folder />
              研究项目
            </h2>
            <button onClick={() => go("projects")}>
              查看全部
              <ChevronRight />
            </button>
          </div>
          {projects.length ? (
            <div className="project-mini">
              {projects.map((j) => (
                <button key={j.id} onClick={() => openProject(j.id)}>
                  <span className="square-icon">
                    <Folder />
                  </span>
                  <div>
                    <strong>{j.name}</strong>
                    <small>{j.paperIds.length} 篇文献</small>
                  </div>
                  <ChevronRight />
                </button>
              ))}
            </div>
          ) : (
            <button className="home-empty" onClick={() => go("projects")}>
              <span className="square-icon">
                <FolderPlus />
              </span>
              <strong>创建研究项目</strong>
              <span>围绕一个问题整理文献与证据</span>
            </button>
          )}
        </section>
        <section>
          <div className="section-heading">
            <h2>
              <LibraryBig />
              最近添加
            </h2>
            <button onClick={() => go("library")}>
              查看全部
              <ChevronRight />
            </button>
          </div>
          {recent.length ? (
            <div className="recent-list">
              {recent.map((p) => (
                <button key={p.id} onClick={() => openPaper(p.id)}>
                  <FileText />
                  <div>
                    <strong>{p.title}</strong>
                    {p.titleZh && <span className="title-zh">{p.titleZh}</span>}
                    <small>
                      {p.authors || "作者待补充"} · {date(p.added)}
                    </small>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <button className="home-empty" onClick={() => go("inbox")}>
              <span className="square-icon sage">
                <FileText />
              </span>
              <strong>打开收集箱</strong>
              <span>
                {ws.papers.filter((p) => p.inbox).length
                  ? ws.papers.filter((p) => p.inbox).length + " 篇文献等待确认"
                  : "导入并确认后，论文将出现在这里"}
              </span>
            </button>
          )}
        </section>
      </div>
      {resume.length > 1 && (
        <section className="other-reading">
          <div className="section-heading">
            <h2>
              <Clock3 />
              最近阅读
            </h2>
          </div>
          {resume.slice(1, 4).map((p) => (
            <button
              className="file-line"
              key={p.id}
              onClick={() => openPaper(p.id)}
            >
              <Bookmark />
              <span>{p.title}{p.titleZh && <span className="title-zh">{p.titleZh}</span>}</span>
            </button>
          ))}
        </section>
      )}
    </main>
  );
}
