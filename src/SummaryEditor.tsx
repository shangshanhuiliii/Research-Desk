import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Cpu, Pencil, X } from "lucide-react";
import type { Change, Paper, Workspace } from "./model";
import { listLocalModels, generateSummary } from "./localAi";
import { originalAbstract } from "./summaryPreview";
import "./summary-editor.css";

interface Props {
  paper: Paper;
  ws: Workspace;
  change: Change;
  onClose: () => void;
}
type Mode = "manual" | "ai";
type AiSummary = NonNullable<Paper["aiSummary"]>;
function sameSummary(a?: AiSummary, b?: AiSummary) {
  return a?.text === b?.text && a?.model === b?.model;
}
function describe(error: unknown) {
  return error instanceof Error ? error.message : "操作未完成，请重试。";
}

export default function SummaryEditor({ paper, ws, change, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<Mode>(
    !paper.manualSummary && paper.aiSummary ? "ai" : "manual",
  );
  const [baseManual, setBaseManual] = useState(paper.manualSummary ?? "");
  const [manual, setManual] = useState(baseManual);
  const [baseAi, setBaseAi] = useState(paper.aiSummary);
  const [draft, setDraft] = useState<AiSummary>();
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState("");
  const [activity, setActivity] = useState<
    "connect" | "generate" | "save" | null
  >(null);
  const controller = useRef<AbortController | null>(null);
  const [feedback, setFeedback] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [conflict, setConflict] = useState<{
    manual: string;
    ai?: AiSummary;
  } | null>(null);
  const manualDirty = manual.trim() !== baseManual.trim();
  const aiDirty = draft !== undefined && !sameSummary(draft, baseAi);
  const abstract = originalAbstract(paper, ws);

  useEffect(() => {
    const previous = document.activeElement;
    const element = dialog.current;
    element?.showModal();
    return () => {
      controller.current?.abort();
      element?.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);

  function close() {
    if (activity === "save") return;
    if (manualDirty || aiDirty) setConfirmDiscard(true);
    else onClose();
  }
  function switchMode(next: Mode) {
    setMode(next);
    setFeedback("");
    setConflict(null);
  }
  async function useLocalAI(action: "connect" | "generate") {
    const request = new AbortController();
    controller.current?.abort();
    controller.current = request;
    setFeedback("");
    setActivity(action);
    try {
      if (action === "connect") {
        const available = await listLocalModels(request.signal);
        if (request.signal.aborted) return;
        setModels(available);
        setModel(available.includes(model) ? model : (available[0] ?? ""));
        if (!available.length)
          setFeedback(
            "本机暂无可用的文本模型。可先在 Ollama 中安装模型，或直接填写手写总结。",
          );
      } else {
        const text = (
          await generateSummary(paper, ws, model, request.signal)
        ).trim();
        if (request.signal.aborted) return;
        if (!text) throw new Error("模型未返回总结，请重试。");
        setDraft({ model, text });
      }
    } catch (error) {
      if (!request.signal.aborted) setFeedback(describe(error));
    } finally {
      if (controller.current === request) {
        controller.current = null;
        setActivity(null);
      }
    }
  }
  function cancelRequest() {
    controller.current?.abort();
    controller.current = null;
    setActivity(null);
    setFeedback("已取消。");
  }
  async function save() {
    setActivity("save");
    setFeedback("");
    setConflict(null);
    let latest: { manual: string; ai?: AiSummary } | null = null;
    const nextManual = manual.trim();
    const nextAi = draft && { ...draft, text: draft.text.trim() };
    try {
      await change((workspace) => {
        const entry = workspace.papers.find((p) => p.id === paper.id);
        if (!entry) throw new Error("这篇论文已移出当前文献库。");
        if (
          (mode === "manual" && (entry.manualSummary ?? "") !== baseManual) ||
          (mode === "ai" && !sameSummary(entry.aiSummary, baseAi))
        ) {
          latest = { manual: entry.manualSummary ?? "", ai: entry.aiSummary };
          throw new Error("已有更新的总结。请核对已保存内容后再保存。");
        }
        if (mode === "manual") {
          if (nextManual) entry.manualSummary = nextManual;
          else delete entry.manualSummary;
        } else if (nextAi?.text) {
          entry.aiSummary = nextAi;
        }
      });
      if (mode === "manual") {
        setBaseManual(nextManual);
        setManual(nextManual);
        if (!aiDirty) onClose();
      } else {
        setBaseAi(nextAi);
        setDraft(undefined);
        if (!manualDirty) onClose();
      }
      setFeedback("已保存到本机。");
    } catch (error) {
      if (latest) setConflict(latest);
      setFeedback(describe(error));
    } finally {
      setActivity(null);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="summary-editor"
      aria-labelledby="summary-editor-title"
      onCancel={(e) => {
        e.preventDefault();
        if (confirmDiscard) setConfirmDiscard(false);
        else close();
      }}
    >
      <header className="summary-dialog-heading">
        <h2 id="summary-editor-title">论文总结</h2>
        <button
          aria-label="关闭总结编辑器"
          onClick={close}
          disabled={activity === "save"}
        >
          <X size={18} />
        </button>
      </header>
      <p className="summary-paper-title">{paper.title}</p>
      <div className="summary-tabs" aria-label="总结来源">
        <button
          aria-pressed={mode === "manual"}
          onClick={() => switchMode("manual")}
          disabled={!!activity}
        >
          <Pencil />
          手写总结
        </button>
        <button
          aria-pressed={mode === "ai"}
          onClick={() => switchMode("ai")}
          disabled={!!activity}
        >
          <Cpu />
          AI 总结
        </button>
      </div>
      {mode === "manual" ? (
        <label className="summary-content-label">
          <textarea
            aria-label="手写总结"
            value={manual}
            disabled={activity === "save"}
            rows={6}
            placeholder="这篇论文解决了什么问题？哪些方法或结果值得回看？"
            onChange={(e) => setManual(e.currentTarget.value)}
          />
        </label>
      ) : (
        <div className="summary-ai">
          {baseAi && (
            <div className="summary-saved">
              <strong>已保存 · {baseAi.model}</strong>
              <p>{baseAi.text}</p>
            </div>
          )}
          <div className="summary-model-controls">
            {models.length ? (
              <label>
                本机模型
                <select
                  aria-label="本机模型"
                  value={model}
                  disabled={!!activity}
                  onChange={(e) => setModel(e.currentTarget.value)}
                >
                  {models.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p>使用本机 Ollama 模型，根据这篇论文的摘要或正文生成草稿。</p>
            )}
            {models.length > 0 && (
              <button
                disabled={!!activity}
                onClick={() => void useLocalAI("generate")}
              >
                {activity === "generate" ? "正在生成…" : "生成 AI 草稿"}
              </button>
            )}
            <button
              disabled={!!activity}
              onClick={() => void useLocalAI("connect")}
            >
              {activity === "connect"
                ? "正在连接…"
                : models.length
                  ? "刷新模型"
                  : "连接本机模型"}
            </button>
            {(activity === "generate" || activity === "connect") && (
              <button onClick={cancelRequest}>取消</button>
            )}
          </div>
          {draft && (
            <label className="summary-content-label">
              AI 草稿 · {draft.model}
              <textarea
                aria-label="AI 草稿"
                rows={5}
                value={draft.text}
                disabled={!!activity}
                onChange={(e) =>
                  setDraft({ ...draft, text: e.currentTarget.value })
                }
              />
            </label>
          )}
        </div>
      )}
      {abstract && (
        <details className="summary-original">
          <summary>
            原文摘要
            <ChevronDown size={14} />
          </summary>
          <p>{abstract}</p>
        </details>
      )}
      {feedback && (
        <p className="summary-feedback" role="status">
          {feedback}
        </p>
      )}
      {conflict && (
        <div className="summary-conflict">
          <strong>当前已保存</strong>
          <p>
            {(mode === "manual" ? conflict.manual : conflict.ai?.text) ||
              "（空）"}
          </p>
          <button
            onClick={() => {
              if (mode === "manual") setBaseManual(conflict.manual);
              else setBaseAi(conflict.ai);
              setConflict(null);
              setFeedback("已核对。可继续编辑并保存草稿。");
            }}
          >
            已核对，继续编辑草稿
          </button>
        </div>
      )}
      <footer className="summary-footer">
        {confirmDiscard ? (
          <>
            <span>放弃未保存的修改？</span>
            <button onClick={() => setConfirmDiscard(false)}>继续编辑</button>
            <button onClick={onClose}>放弃修改</button>
          </>
        ) : (
          <>
            <button onClick={close} disabled={activity === "save"}>
              关闭
            </button>
            <button
              className="primary"
              onClick={() => void save()}
              disabled={
                !!activity ||
                !!conflict ||
                (mode === "manual"
                  ? !manualDirty
                  : !aiDirty || !draft?.text.trim())
              }
            >
              <Check size={15} />
              {activity === "save"
                ? "正在保存…"
                : mode === "manual"
                  ? "保存手写总结"
                  : "保存 AI 总结"}
            </button>
          </>
        )}
      </footer>
    </dialog>
  );
}
