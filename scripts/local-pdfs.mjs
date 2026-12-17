import { moveReading } from "./readings.mjs";
import { createHash, randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { link, lstat, mkdir, readdir, rmdir, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { ApiError, isWorkspaceRequest, readJson, send } from "./local-ai.mjs";

const base = "/api/local-pdfs";
const defaultRoot = fileURLToPath(new URL("../文献库", import.meta.url));
const libraryId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const hashId = /^[0-9a-f]{64}$/;
const managedPdf = / -- ([a-f0-9]{64})\.pdf$/;
const marker = "local-pdfs";
const runFile = promisify(execFile);

function validPaper(value) {
  return typeof value === "string" && (libraryId.test(value) || hashId.test(value));
}

function managedName(name, hash) {
  let stem = name.normalize("NFC").replace(/\.pdf$/i, "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/^[ .]+|[ .]+$/g, "");
  if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem)) {
    stem = "_" + stem;
  }
  stem = Array.from(stem).slice(0, 75).join("");
  while (Buffer.byteLength(stem) > 150) stem = Array.from(stem).slice(0, -1).join("");
  return (stem || "论文") + " -- " + hash + ".pdf";
}

async function info(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

async function directory(path, create) {
  if (create) {
    try {
      await mkdir(path);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  const stat = await info(path);
  if (stat && !stat.isDirectory()) {
    throw new ApiError(409, "文献库路径不是普通文件夹，请检查磁盘目录。");
  }
  return stat ? path : null;
}

async function libraryFolder(root, id, create) {
  if (!(await directory(root, create))) return null;
  return directory(join(root, id), create);
}

async function paperFolder(folder, paper, create) {
  return folder && await directory(join(folder, paper), create);
}

async function showFolder(folder) {
  if (process.platform === "win32") {
    const host = join(process.env.SystemRoot, "System32", "wscript.exe");
    const script = fileURLToPath(new URL("./show-paper-folder.vbs", import.meta.url));
    await runFile(host, ["//B", "//Nologo", script, folder], { windowsHide: true, timeout: 12000 });
    return;
  }
  const command = process.platform === "darwin" ? "open" : "xdg-open";
  const child = spawn(command, [folder], { stdio: "ignore" });
  await new Promise((resolve, reject) => {
    child.once("error", () => reject(new ApiError(503, "无法启动系统文件管理器。")));
    child.once("spawn", resolve);
  });
  child.unref();
}

async function listFiles(folder) {
  if (!folder) return [];
  const entries = await readdir(folder, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !validPaper(entry.name)) continue;
    for (const file of await readdir(join(folder, entry.name), { withFileTypes: true })) {
      const match = managedPdf.exec(file.name);
      if (file.isFile() && match) {
        files.push({ paperId: entry.name, hash: match[1], name: file.name });
      }
    }
  }
  return files;
}

async function findPdf(folder, name, hash) {
  if (!folder) return null;
  const expected = join(folder, managedName(name, hash));
  const stat = await info(expected);
  if (stat) {
    if (!stat.isFile()) throw new ApiError(409, "PDF 保存路径已被其他文件占用。");
    return expected;
  }
  const match = (await readdir(folder, { withFileTypes: true })).find(
    (entry) => entry.isFile() && managedPdf.exec(entry.name)?.[1] === hash,
  );
  return match ? join(folder, match.name) : null;
}

async function checkHash(path, hash) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  if (digest.digest("hex") !== hash) {
    throw new ApiError(409, "本地 PDF 与原附件的内容不一致。请保留该文件并重新关联原件。");
  }
}

async function attach(source, target, hash) {
  try {
    await link(source, target);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    if (!(await info(target))?.isFile()) throw new ApiError(409, "PDF 保存路径已被其他文件占用。");
    await checkHash(target, hash);
  }
}

async function savePdf(req, folder, name, hash) {
  const known = await findPdf(folder, name, hash);
  if (known) {
    req.resume();
    return checkHash(known, hash);
  }
  const temp = join(folder, "." + randomUUID() + ".tmp");
  const digest = createHash("sha256");
  const record = new Transform({
    transform(chunk, _, done) {
      digest.update(chunk);
      done(null, chunk);
    },
  });
  try {
    await pipeline(req, record, createWriteStream(temp, { flags: "wx" }));
    if (digest.digest("hex") !== hash) throw new ApiError(422, "PDF 内容与附件指纹不一致。");
    await attach(temp, join(folder, managedName(name, hash)), hash);
  } finally {
    await unlink(temp).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

async function movePdf(folder, payload) {
  const { from, to, hash, name } = payload ?? {};
  if (!validPaper(from) || !validPaper(to) || typeof hash !== "string" ||
      !hashId.test(hash) || typeof name !== "string") {
    throw new ApiError(400, "附件迁移地址无效。");
  }
  const sourceFolder = await paperFolder(folder, from, false);
  const source = await findPdf(sourceFolder, name, hash);
  const target = await findPdf(await paperFolder(folder, to, false), name, hash);
  if (target) await checkHash(target, hash);
  if (!source) return Boolean(target);
  if (from === to) return true;
  await checkHash(source, hash);
  if (!target) {
    const destination = await paperFolder(folder, to, true);
    await attach(source, join(destination, managedName(name, hash)), hash);
  }
  await moveReading(sourceFolder, await paperFolder(folder, to, true), hash);
  await unlink(source).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  await rmdir(sourceFolder).catch((error) => {
    if (!["ENOENT", "ENOTEMPTY"].includes(error.code)) throw error;
  });
  return true;
}

export async function handleLocalPdfs(req, res, next) {
  if (!req.url?.startsWith(base + "/")) return next();
  if (!isWorkspaceRequest(req, marker)) {
    return send(res, 403, { error: "请在本机研读台内使用文献库文件夹。" });
  }
  try {
    const root = process.env.YDT_PDF_ROOT ? resolve(process.env.YDT_PDF_ROOT) : defaultRoot;
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === base + "/status" && req.method === "GET") {
      return send(res, 200, { root });
    }
    const [id, action, hash, extra] = url.pathname.slice(base.length + 1).split("/");
    if (!libraryId.test(id) || extra !== undefined) {
      throw new ApiError(404, "文献库文件地址无效。");
    }
    if (req.method === "GET" && action === "folder" && hash === undefined) {
      return send(res, 200, { path: await libraryFolder(root, id, true) });
    }
    if (req.method === "GET" && action === "files" && hash === undefined) {
      return send(res, 200, { files: await listFiles(await libraryFolder(root, id, false)) });
    }
    if (req.method === "POST" && action === "move" && hash === undefined) {
      const payload = await readJson(req, 8192, "附件迁移地址过长。");
      return send(res, 200, { moved: await movePdf(await libraryFolder(root, id, false), payload) });
    }
    if (req.method === "POST" && validPaper(action) && hash === "open-folder") {
      const folder = await paperFolder(await libraryFolder(root, id, false), action, false);
      if (!folder) return send(res, 404, { code: "folder-missing", error: "尚未找到这篇论文的本机文件夹。" });
      try {
        await showFolder(folder);
      } catch {
        return send(res, 503, { error: "未能显示论文文件夹。可以复制路径，在文件管理器的地址栏打开。", path: folder });
      }
      return send(res, 200, { opened: true });
    }
    const name = url.searchParams.get("name") ?? "";
    if (!validPaper(action) || !hashId.test(hash) || !["GET", "PUT"].includes(req.method)) {
      throw new ApiError(404, "文献库文件地址无效。");
    }
    const create = req.method === "PUT";
    const folder = await paperFolder(await libraryFolder(root, id, create), action, create);
    if (create) {
      await savePdf(req, folder, name, hash);
      return send(res, 200, { saved: true });
    }
    const file = await findPdf(folder, name, hash);
    if (!file) return send(res, 404, { error: "找不到本地 PDF。" });
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Length": (await lstat(file)).size,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    await pipeline(createReadStream(file), res);
  } catch (error) {
    if (res.headersSent) return res.destroy();
    if (error instanceof ApiError) return send(res, error.status, { error: error.message });
    const message = error.code === "ENOSPC" || error.code === "EDQUOT"
      ? "本机磁盘空间不足，释放空间后可重试。"
      : "无法访问文献库文件夹，请检查文件夹权限后重试。";
    send(res, 500, { error: message });
  }
}
