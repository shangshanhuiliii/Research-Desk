import { strFromU8, unzipSync, Zip, ZipPassThrough } from "fflate";
import type { Jump, Workspace } from "./model";
import {
  addRestoredLibrary,
  backupSnapshot,
  digest,
  discardStagedFiles,
  verifyAndStoreFile,
} from "./storage";

const signature = "yandutai-backup";
const hashPattern = /^[a-f0-9]{64}$/;
const attachmentName = (hash: string) => "files/" + hash + ".pdf";

function requireValue(value: unknown, message: string): asserts value {
  if (!value) throw new Error("备份校验失败：" + message);
}
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === "string");
const number = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const optionalText = (value: unknown) =>
  value === undefined || typeof value === "string";

function validateWorkspace(raw: unknown): Workspace {
  requireValue(record(raw) && raw.version === 1, "文献库格式版本不受支持。");
  requireValue(
    record(raw.files) &&
      record(raw.reading) &&
      [raw.papers, raw.notes, raw.projects, raw.cells].every(Array.isArray),
    "缺少文献库数据表。",
  );
  const ws = raw as unknown as Workspace;
  if (raw.librarySort === "手动排序") delete ws.librarySort;
  requireValue(ws.librarySort === undefined || ["自动", "最近添加", "标题顺序"].includes(ws.librarySort),
    "文献库排序设置无效。");
  for (const [key, file] of Object.entries(ws.files)) {
    requireValue(
      record(file) &&
        hashPattern.test(key) &&
        file.hash === key &&
        typeof file.name === "string" &&
        Number.isSafeInteger(file.pages) &&
        file.pages >= 1 &&
        strings(file.texts) &&
        file.texts.length <= file.pages &&
        ["pending", "ready", "error"].includes(file.indexing) &&
        optionalText(file.error),
      "附件记录损坏。",
    );
    requireValue(
      file.indexing !== "ready" || file.texts.length === file.pages,
      "已完成的索引缺少页文本。",
    );
  }
  const paperIds = new Set<string>(),
    projectIds = new Set<string>(),
    noteIds = new Set<string>();
  function addId(ids: Set<string>, id: string) {
    requireValue(
      typeof id === "string" && id.length > 0 && !ids.has(id),
      "条目标识为空或重复。",
    );
    ids.add(id);
  }
  for (const p of ws.papers) {
    requireValue(record(p), "论文记录损坏。");
    addId(paperIds, p.id);
    requireValue(
      optionalText(p.manualSummary) &&
        (p.aiSummary === undefined ||
          (record(p.aiSummary) &&
            typeof p.aiSummary.text === "string" &&
            typeof p.aiSummary.model === "string")),
      "论文总结记录损坏。",
    );
    requireValue(
      [p.title, p.authors, p.year, p.abstract].every(
        (v) => typeof v === "string",
      ) &&
        optionalText(p.category) &&
        strings(p.tags) &&
        ["待读", "在读", "已读"].includes(p.status) &&
        typeof p.favorite === "boolean" &&
        typeof p.inbox === "boolean" &&
        number(p.added) &&
        strings(p.files) &&
        p.files.every((h) => Object.hasOwn(ws.files, h)),
      "论文元数据或附件引用损坏。",
    );
  }
  for (const project of ws.projects) {
    requireValue(record(project), "项目记录损坏。");
    addId(projectIds, project.id);
    requireValue(
      typeof project.name === "string" &&
        typeof project.description === "string" &&
        number(project.updated) &&
        strings(project.paperIds) &&
        project.paperIds.every((id) => paperIds.has(id)),
      "项目引用无效。",
    );
  }
  const byPaper = new Map(ws.papers.map((p) => [p.id, p]));
  function validJump(jump: Jump, paperId?: string) {
    requireValue(
      record(jump) &&
        typeof jump.hash === "string" &&
        Object.hasOwn(ws.files, jump.hash) &&
        Number.isInteger(jump.page) &&
        jump.page >= 1 &&
        jump.page <= ws.files[jump.hash].pages &&
        (paperId === undefined ||
          byPaper.get(paperId)?.files.includes(jump.hash)),
      "原文引用的文件或页码无效。",
    );
    requireValue(
      [jump.quote, jump.prefix, jump.suffix].every(optionalText) &&
        (jump.offset === undefined || (Number.isSafeInteger(jump.offset) && jump.offset >= 0)) &&
        (jump.y === undefined || number(jump.y)) &&
        (jump.rects === undefined ||
          (Array.isArray(jump.rects) &&
            jump.rects.every(
              (r) => Array.isArray(r) && r.length === 4 && r.every(number),
            ))),
      "原文选区损坏。",
    );
  }
  for (const note of ws.notes) {
    requireValue(record(note), "笔记记录损坏。");
    addId(noteIds, note.id);
    requireValue(
      ["note", "highlight", "underline", "bookmark"].includes(note.kind) &&
        typeof note.body === "string" &&
        number(note.updated) &&
        (note.paperId === undefined || paperIds.has(note.paperId)) &&
        (note.projectId === undefined || projectIds.has(note.projectId)),
      "笔记关联无效。",
    );
    if (note.source !== undefined) {
      requireValue(
        note.paperId && paperIds.has(note.paperId),
        "带原文引用的笔记缺少所属论文。",
      );
      validJump(note.source, note.paperId);
    }
  }
  const byProject = new Map(ws.projects.map((p) => [p.id, p]));
  const byNote = new Map(ws.notes.map((n) => [n.id, n]));
  for (const cell of ws.cells) {
    requireValue(
      record(cell) &&
        byProject.get(cell.projectId)?.paperIds.includes(cell.paperId) &&
        typeof cell.column === "string" &&
        typeof cell.body === "string" &&
        typeof cell.personal === "boolean" &&
        strings(cell.sources),
      "矩阵内容损坏，或论文不属于该项目。",
    );
    requireValue(
      cell.sources.every((id) => {
        const note = byNote.get(id);
        return note?.paperId === cell.paperId && note.source !== undefined;
      }),
      "矩阵的来源引用已失效或属于其他论文。",
    );
  }
  for (const [id, state] of Object.entries(ws.reading)) {
    requireValue(
      paperIds.has(id) &&
        record(state) &&
        number(state.updated) &&
        (state.zoom === undefined || number(state.zoom)),
      "阅读进度无效。",
    );
    validJump(state, id);
  }
  return ws;
}

async function addEntry(zip: Zip, name: string, blob: Blob) {
  const entry = new ZipPassThrough(name);
  zip.add(entry);
  const reader = blob.stream().getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      entry.push(value);
    }
    entry.push(new Uint8Array(), true);
  } finally {
    reader.releaseLock();
  }
}

export async function exportBackup(): Promise<void> {
  const { workspace, readFile } = await backupSnapshot();
  validateWorkspace(workspace);
  const metadata = new Blob([JSON.stringify(workspace)], {
    type: "application/json",
  });
  const manifest = {
    format: signature,
    version: 1,
    created: new Date().toISOString(),
    workspaceSha256: await digest(metadata),
  };
  const parts: Blob[] = [];
  const zip = new Zip((error, bytes) => {
    if (error) throw error;
    parts.push(new Blob([new Uint8Array(bytes)]));
  });
  try {
    await addEntry(zip, "manifest.json", new Blob([JSON.stringify(manifest)]));
    await addEntry(zip, "workspace.json", metadata);
    for (const hash of Object.keys(workspace.files)) {
      const blob = await readFile(hash);
      requireValue(
        (await digest(blob)) === hash,
        workspace.files[hash].name + " 的指纹不一致，请重新关联原 PDF。",
      );
      await addEntry(zip, attachmentName(hash), blob);
    }
    zip.end();
  } catch (error) {
    zip.terminate();
    throw error;
  }
  const url = URL.createObjectURL(new Blob(parts, { type: "application/zip" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "研读台-" + manifest.created.slice(0, 10) + ".zip";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function restoreBackup(file: File): Promise<Workspace> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const names = new Set<string>();
  // Version 1 stores each member verbatim. PDFs are already compressed. Inspect the
  // entire directory before allocating buffers or creating any persistent files.
  try {
    unzipSync(bytes, {
      filter(member) {
        requireValue(
          !names.has(member.name) &&
            member.compression === 0 &&
            member.originalSize === member.size &&
            member.size <= file.size,
          "ZIP 条目重复或格式不符。",
        );
        requireValue(
          ["manifest.json", "workspace.json"].includes(member.name) ||
            /^files\/[a-f0-9]{64}\.pdf$/.test(member.name),
          "ZIP 含未知条目。",
        );
        names.add(member.name);
        return false;
      },
    });
  } catch (error) {
    throw new Error(
      error instanceof Error && error.message.startsWith("备份校验失败")
        ? error.message
        : "无法读取 ZIP 文件。请使用研读台导出的完整备份。",
    );
  }
  function extract(name: string) {
    requireValue(names.has(name), "缺少 " + name);
    const contents = unzipSync(bytes, {
      filter: (entry) => entry.name === name,
    })[name];
    requireValue(contents, "无法读取 " + name);
    return contents;
  }
  function json(data: Uint8Array): unknown {
    try {
      return JSON.parse(strFromU8(data));
    } catch {
      throw new Error("备份校验失败：JSON 文件内容损坏。");
    }
  }
  const manifest = json(extract("manifest.json"));
  requireValue(
    record(manifest) &&
      manifest.format === signature &&
      manifest.version === 1 &&
      typeof manifest.workspaceSha256 === "string",
    "备份格式版本不受支持。",
  );
  const metadata = extract("workspace.json");
  requireValue(
    (await digest(new Blob([new Uint8Array(metadata)]))) ===
      manifest.workspaceSha256,
    "文献库数据指纹不符。",
  );
  const workspace = validateWorkspace(json(metadata));
  const hashes = Object.keys(workspace.files);
  requireValue(
    names.size === hashes.length + 2 &&
      hashes.every((h) => names.has(attachmentName(h))),
    "附件清单与元数据不一致。",
  );
  const id = crypto.randomUUID();
  try {
    for (const hash of hashes) {
      const blob = new Blob([new Uint8Array(extract(attachmentName(hash)))], {
        type: "application/pdf",
      });
      await verifyAndStoreFile(id, hash, blob);
    }
    const name = "恢复的文献库 · " + new Date().toLocaleString("zh-CN");
    return await addRestoredLibrary(id, workspace, name);
  } catch (error) {
    await discardStagedFiles(id).catch(() => {});
    throw error;
  }
}
