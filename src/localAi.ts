import { withPaperText } from "./pageText";
import type { Paper, Workspace } from "./model";

async function callLocalAi(path: string, signal?: AbortSignal, body?: unknown) {
  let response: Response;
  try {
    response = await fetch("/api/local-ai/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "X-Research-Workspace": "local-ai",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      signal,
      cache: "no-store",
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error("无法连接研读台本机服务。请启动工作台后再生成总结。");
  }
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("请重新启动研读台本机服务后使用 AI 总结。");
  }
  const result = await response.json();
  if (!response.ok) {
    throw new Error(
      typeof result?.error === "string" ? result.error : "本机 AI 请求失败。",
    );
  }
  return result;
}

export async function listLocalModels(signal?: AbortSignal): Promise<string[]> {
  const result = await callLocalAi("models", signal);
  if (
    !Array.isArray(result?.models) ||
    !result.models.every((name: unknown) => typeof name === "string")
  )
    throw new Error("无法识别本机模型列表。");
  return result.models;
}

function paperMaterial(paper: Paper, ws: Workspace) {
  const readingHash = ws.reading[paper.id]?.hash;
  const hashes =
    readingHash && paper.files.includes(readingHash)
      ? [readingHash, ...paper.files.filter((hash) => hash !== readingHash)]
      : paper.files;
  const file = hashes
    .map((hash) => ws.files[hash])
    .find((file) => file?.texts.some((text) => text.trim()));
  const pages = (file?.texts || [])
    .map((text, i) => ({ page: i + 1, text: text.trim() }))
    .filter((page) => page.text);
  const references = pages.findIndex(
    (page, i) =>
      i > 0 && /^(?:references|bibliography|参考文献)\b/i.test(page.text),
  );
  const body = references > 0 ? pages.slice(0, references) : pages;
  const excerpts: string[] = [];
  // Sample across one attachment version. Abstract, approach and findings can
  // be many pages apart; a prefix alone frequently contains only affiliations.
  const count = Math.min(5, body.length);
  for (let i = 0; i < count; i++) {
    const index = Math.round((i * (body.length - 1)) / Math.max(count - 1, 1));
    const { page, text } = body[index];
    excerpts.push(
      "第 " + page + " 页：" + text.replace(/\s+/g, " ").slice(0, 950),
    );
  }
  const abstract = paper.abstract.trim().slice(0, 2300);
  if (!abstract && !excerpts.length) {
    throw new Error(
      "此论文尚无可用摘要或正文。可以先填写原文摘要、等待索引完成，或手写总结。",
    );
  }
  return JSON.stringify({
    标题: paper.title.slice(0, 400),
    作者: paper.authors.slice(0, 350),
    年份: paper.year.slice(0, 12),
    摘要: abstract,
    正文节选: excerpts,
  });
}

export async function generateSummary(
  paper: Paper,
  ws: Workspace,
  model: string,
  signal?: AbortSignal,
): Promise<string> {
  const result = await callLocalAi("summary", signal, {
    model,
    material: paperMaterial(paper, await withPaperText(ws, paper.files)),
  });
  if (typeof result?.summary !== "string" || !result.summary.trim()) {
    throw new Error("本机模型没有返回可用的总结。");
  }
  return result.summary.trim();
}
