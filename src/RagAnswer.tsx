import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, BookOpen, Check, Copy, MessageSquare, X } from "lucide-react";
import type { Jump, Paper } from "./model";
import { listLocalModels } from "./localAi";
import {
  askCloud, askLocal, buildCloudPayload, buildEvidencePrompt, getCloudConfig,
  RAG_INSTRUCTIONS, type CloudConfig, type RagEvidence,
} from "./ragApi";
import "./rag-answer.css";

interface Props {
  query: string;
  papers: { paper: Paper; sources: Jump[] }[];
  useAll?: boolean;
  openPaper: (id: string, source: Jump) => void;
  onClose: () => void;
}
type Mode = "local" | "cloud" | "copy";
type BoundSource = RagEvidence & { paperId: string; jump: Jump };
type Turn = {
  question: string;
  sources: BoundSource[];
  scope: string;
  method: string;
  answer?: string;
};

const choices: [Mode, string][] = [
  ["local", "本机 AI"], ["cloud", "云端 API"], ["copy", "复制给其他 AI"],
];
const prompts = [
  ["对比技术路线", "对照各篇的技术路线、研究假设和实验条件，注明证据分别来自哪篇。量纲或条件不同的结果不要直接比较。"],
  ["追问共同局限", "区分作者承认的局限、原文间的矛盾和你的推论。只指出当前材料尚未解释的现象，不能据此宣称领域空白。"],
  ["设计最小实验", "提出可证伪的研究假设和最小实验，区分给定证据与待验证的设想。列出自变量、对照或简单基线、指标的分母及何种结果构成反证。"],
] as const;
const insufficient = "现有原文证据不足，无法回答这个问题。";
const citationPattern = /(\[\d+(?:\s*[,，、]\s*\d+)*\])/g;
function numbers(token: string) {
  return (token.match(/\d+/g) || []).map(Number);
}
function checkedAnswer(answer: string, sources: BoundSource[]) {
  const ids = new Set(sources.map((s) => s.id));
  const refs = (answer.match(citationPattern) || []).flatMap(numbers);
  if (refs.some((id) => !ids.has(id)))
    throw new Error("模型引用了材料中没有的编号。请重试或查看下方原文。");
  // Some local models append a source even to an explicit abstention.
  const plain = answer.trim().replace(/(?:\s*\[\d+(?:\s*[,，、]\s*\d+)*\])+$/, "")
    .replace(/^\*\*|\*\*$/g, "").replace(/[。.!！\s]+$/u, "");
  if (/^(?:现有原文证据不足[，,、]?\s*无法回答这[个一]问题|证据不足|原文证据不足|现有原文证据不足)$/.test(plain))
    return insufficient;
  const paragraphs = answer.trim().split(/\n/).map((p) => p.trim()).filter(Boolean);
  if (!refs.length || paragraphs.some((part) =>
    part !== insufficient && !part.match(citationPattern) &&
    !/^#{1,6}\s/.test(part) && !/[:：](?:\*\*)?$/.test(part)))
    throw new Error("回答中有结论缺少可核对的出处。请重试、调整问题或查看下方原文。");
  return answer.trim();
}

function Sources({ sources, openPaper }: {
  sources: BoundSource[];
  openPaper: Props["openPaper"];
}) {
  return (
    <details className="rag-sources">
      <summary>查看 {sources.length} 条编号原文</summary>
      <ol>
        {sources.map((source) => (
          <li key={source.id}>
            <button onClick={() => openPaper(source.paperId, source.jump)}>
              <span>[{source.id}] {source.title} · 第 {source.page} 页</span><ArrowUpRight />
            </button>
            <blockquote>{source.quote}</blockquote>
          </li>
        ))}
      </ol>
    </details>
  );
}

function AnswerText({ turn, openPaper }: { turn: Turn; openPaper: Props["openPaper"] }) {
  if (!turn.answer) return <p className="rag-copy-note">已复制问题与原文，可按编号回查。</p>;
  return (
    <div className="rag-answer-text">
      {turn.answer.split(citationPattern).map((part, i) => {
        if (!part.startsWith("[") || !/^\[\d+(?:\s*[,，、]\s*\d+)*\]$/.test(part)) return part;
        return numbers(part).map((id, index) => {
          const source = turn.sources.find((s) => s.id === id);
          if (!source) return null;
          return <button key={i + "-" + index} className="rag-cite"
            title={source.title + " · 第 " + source.page + " 页"}
            aria-label={"出处 " + id + "，" + source.title + "，第 " + source.page + " 页"}
            onClick={() => openPaper(source.paperId, source.jump)}>[{id}]</button>;
        });
      })}
    </div>
  );
}

export default function RagAnswer({ query, papers, openPaper, onClose, useAll }: Props) {
  // Keep the paper pool and numbering independent of subsequent index progress.
  const [pool] = useState(() => papers.map(({ paper, sources }) => ({
    paper, sources: sources.filter((s) => s.quote?.trim()).slice(0, 2),
  })));
  const [selected, setSelected] = useState(() => {
    const eligible = pool.filter((p) => p.sources.length);
    return (useAll ? eligible : eligible.slice(0, 5)).map(({ paper }) => paper.id);
  });
  const [question, setQuestion] = useState(query);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [mode, setMode] = useState<Mode>("local");
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState("");
  const [cloud, setCloud] = useState<CloudConfig | null>(null);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [failedCopy, setFailedCopy] = useState("");
  const request = useRef<AbortController | null>(null);
  const historyEnd = useRef<HTMLDivElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (turns.length) historyEnd.current?.scrollIntoView({ block: "nearest" });
  }, [turns.length]);

  const sources = useMemo(() => {
    const bound: BoundSource[] = [];
    for (const { paper, sources: hits } of pool) {
      if (!selected.includes(paper.id)) continue;
      for (const jump of hits)
        bound.push({ id: bound.length + 1, title: paper.title, page: jump.page,
          quote: jump.quote!, paperId: paper.id, jump });
    }
    return bound;
  }, [pool, selected]);
  const scope = JSON.stringify([...selected].sort());
  const recentQuestions = turns.filter((t) => t.scope === scope).slice(-3).map((t) => t.question);
  const fullQuestion = recentQuestions.length
    ? "此前在同一组原文中询问过：\n" + recentQuestions.join("\n") + "\n\n本次追问：\n" + question.trim()
    : question.trim();
  // Strip app-local file identifiers and anchors before constructing any model input.
  const material = buildEvidencePrompt(fullQuestion, sources.map(({ id, quote, title, page }) =>
    ({ id, quote, title, page })));
  const canSubmit = !busy && !!question.trim() && sources.length > 0 &&
    material.length <= 32000 && (mode !== "local" || !!model) &&
    (mode !== "cloud" || cloud?.configured);

  async function run(label: string, action: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(label);
    setMessage("");
    try {
      await action(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted)
        setMessage(error instanceof Error ? error.message : "操作未完成，请重试。");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy("");
      }
    }
  }
  function refreshCloud() {
    setCloud(null);
    void run("正在读取云端设置…", async (signal) => {
      const config = await getCloudConfig(signal);
      if (!signal.aborted) setCloud(config);
    });
  }
  function chooseMode(value: Mode) {
    setMode(value);
    setMessage("");
    setFailedCopy("");
    if (value === "cloud") refreshCloud();
  }
  function connect() {
    void run("正在连接本机模型…", async (signal) => {
      const options = await listLocalModels(signal);
      if (signal.aborted) return;
      setModels(options);
      setModel((current) => options.includes(current) ? current : options[0] || "");
      if (!options.length) setMessage("本机没有可用于回答的文本模型。");
    });
  }
  function submit() {
    if (!canSubmit) return;
    setFailedCopy("");
    void run(mode === "copy" ? "正在复制…" : "正在生成回答…", async (signal) => {
      let answer: string | undefined;
      let method: string;
      if (mode === "copy") {
        const text = RAG_INSTRUCTIONS + "\n\n" + material;
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          setFailedCopy(text);
          throw new Error("浏览器未能写入剪贴板。可选中下面的完整材料手动复制。");
        }
        method = "复制给其他 AI";
      } else {
        answer = mode === "cloud" ? await askCloud(cloud!, material, signal) :
          await askLocal(model, material, signal);
        if (signal.aborted) return;
        answer = checkedAnswer(answer, sources);
        method = mode === "cloud" ? "云端 · " + cloud!.model : "本机 · " + model;
      }
      if (signal.aborted) return;
      setTurns((items) => [...items, { question: question.trim(), sources, scope, answer, method }]);
      setQuestion("");
      if (mode === "copy") setMessage("材料已复制。");
    });
  }

  return (
    <section className="rag-answer-panel" aria-label="根据原文综合回答">
      <div className="rag-answer-header">
        <h2><MessageSquare aria-hidden="true" />综合回答</h2>
        <button onClick={onClose} aria-label="关闭综合回答"><X /></button>
      </div>
      <details className="rag-scope">
        <summary><span>文献范围</span>已选 {selected.length} 篇 · {sources.length} 条原文</summary>
        <div className="rag-scope-list">
          {pool.map(({ paper, sources: hits }) => (
            <label key={paper.id}>
              <input type="checkbox" checked={selected.includes(paper.id)} disabled={!!busy || !hits.length}
                onChange={(e) => {
                  const checked = e.currentTarget.checked;
                  setSelected((ids) => checked ? [...ids, paper.id] : ids.filter((id) => id !== paper.id));
                  setMessage("");
                  setFailedCopy("");
                }} />
              <span>{paper.title}</span><small>{hits.length ? hits.length + " 条原文" : "无命中原文"}</small>
            </label>
          ))}
        </div>
      </details>
      {turns.map((turn, index) => (
        <article key={index} className="rag-turn">
          <small>{turn.method}</small>
          <h3>{turn.question}</h3>
          <AnswerText turn={turn} openPaper={openPaper} />
          <Sources sources={turn.sources} openPaper={openPaper} />
        </article>
      ))}
      <div ref={historyEnd} />
      <div className="rag-mode-switch" role="group" aria-label="专题分析提示">
        {prompts.map(([label, prompt]) =>
          <button key={label} disabled={!!busy || question.includes(prompt)} title={prompt}
            onClick={() => {
              setQuestion(current => [current.trim() || query, prompt].join("\n"));
              setFailedCopy("");
            }}>
            {label}
          </button>
        )}
      </div>
      <p className="rag-feedback">专题分析仅使用命中的 PDF 原文。研读稿用于寻找线索，提出的研究假设仍需实验验证。</p>
      <label className="rag-question">
        <span>{turns.length ? "继续追问" : "研究问题"}</span>
        <textarea value={question} disabled={!!busy} maxLength={2000}
          onChange={(e) => { setQuestion(e.currentTarget.value); setFailedCopy(""); }}
          placeholder={turns.length ? "继续比较这些论文的方法或证据…" : "你想从这些论文中了解什么？"} rows={2} />
      </label>
      <div className="rag-mode-switch" role="group" aria-label="回答方式">
        {choices.map(([value, label]) => (
          <button key={value} disabled={!!busy} aria-pressed={mode === value}
            onClick={() => chooseMode(value)}>{mode === value && <Check />}{label}</button>
        ))}
      </div>
      {mode === "local" && <div className="rag-provider">
        {models.length > 0 && <select aria-label="本机回答模型" disabled={!!busy}
          value={model} onChange={(e) => setModel(e.target.value)}>
          {models.map((m) => <option key={m}>{m}</option>)}
        </select>}
        <button disabled={!!busy} onClick={connect}>{models.length ? "刷新模型" : "连接本机回答模型"}</button>
      </div>}
      {mode === "cloud" && <div className="rag-cloud-preview">
        {cloud?.configured ? <>
          <strong>即将发送至 {cloud.baseUrl}</strong>
          <p>{cloud.model} · 请核对本次发送的问题与原文。</p>
          <pre aria-label="云端请求预览">{JSON.stringify(buildCloudPayload(cloud.model, material), null, 2)}</pre>
        </> : <p>请在「设置与备份」中配置云端回答服务，然后刷新设置。</p>}
        <button disabled={!!busy} onClick={refreshCloud}>刷新云端设置</button>
      </div>}
      {sources.length > 0 && <Sources sources={sources} openPaper={openPaper} />}
      {!sources.length && <p className="rag-feedback">没有选中可引用的原文。请调整文献范围或返回修改检索词。</p>}
      {material.length > 32000 && <p className="rag-feedback">材料超过本次回答的长度限制，请减少勾选的论文。</p>}
      {failedCopy && <textarea className="rag-copy-fallback" aria-label="手动复制材料" readOnly
        value={failedCopy} onFocus={(event) => event.currentTarget.select()} rows={5} />}
      <div className="rag-action-row">
        <button className="primary" disabled={!canSubmit} onClick={submit}>
          {mode === "copy" ? <Copy /> : <BookOpen />}
          {mode === "copy" ? "复制问题和编号原文" : mode === "cloud" ? "确认发送并回答" : "根据原文回答"}
        </button>
        {busy && <button onClick={() => request.current?.abort()}>取消</button>}
        <span role="status">{busy || message}</span>
      </div>
    </section>
  );
}
