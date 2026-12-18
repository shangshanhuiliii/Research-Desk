const root = "/api/local-pdfs";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export class FolderOpenError extends Error {
  constructor(message: string, readonly path: string) { super(message); }
}

// Browser data can contain older arbitrary IDs. Convert at the boundary; the
// file APIs below use the resulting disk IDs, including those from a listing.
export async function diskPaperId(id: string) {
  if (uuid.test(id)) return id;
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id));
  return Array.from(new Uint8Array(bytes), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
}

async function request(path: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  headers.set("X-Research-Workspace", "local-pdfs");
  try {
    return await fetch(root + "/" + path, { ...options, headers, cache: "no-store" });
  } catch {
    return null;
  }
}

async function requireJSON<T>(response: Response | null): Promise<T> {
  if (!response?.headers.get("content-type")?.startsWith("application/json")) {
    throw new Error("请启动新版研读台服务以访问本机文献库文件夹。");
  }
  const data = await response.json();
  if (!response.ok) {
    if (typeof data.path === "string") throw new FolderOpenError(data.error, data.path);
    throw new Error(data.error);
  }
  return data;
}

export async function localLibraryPath(libraryId: string) {
  return (await requireJSON<{ path: string }>(await request(libraryId + "/folder"))).path;
}

export async function openLocalPaperFolder(libraryId: string, paperId: string) {
  const response = await request([libraryId, await diskPaperId(paperId), "open-folder"].join("/"), { method: "POST" });
  if (response?.status === 404 && response.headers.get("content-type")?.startsWith("application/json") &&
      (await response.clone().json()).code === "folder-missing") return false;
  return (await requireJSON<{ opened: boolean }>(response)).opened;
}

export async function listLocalPdfs(libraryId: string) {
  const response = await request(libraryId + "/files");
  if (!response || response.status === 404 ||
      !response.headers.get("content-type")?.startsWith("application/json")) return null;
  return (await requireJSON<{ files: { paperId: string; hash: string; name: string }[] }>(response)).files;
}

function pdfPath(libraryId: string, paperId: string, hash: string, name: string) {
  return [libraryId, paperId, hash].join("/") +
    "?" + new URLSearchParams({ name });
}

export async function writeLocalPdf(libraryId: string, paperId: string, hash: string, name: string, blob: Blob) {
  const response = await request(pdfPath(libraryId, paperId, hash, name), {
    method: "PUT",
    headers: { "Content-Type": "application/pdf" },
    body: blob,
  });
  await requireJSON(response);
}

// Bulk verification passes one buffer straight to the PDF worker, avoiding
// a retained network Blob plus multiple ArrayBuffer copies of every file.
export async function localPdfBytes(libraryId:string,paperId:string,hash:string,name:string) {
  const response=await request(pdfPath(libraryId,paperId,hash,name));
  if(!response || response.status===404) return null;
  if(response.ok && response.headers.get("content-type")==="application/pdf")return response.arrayBuffer();
  if(response.ok)return null;
  return requireJSON<never>(response);
}

export async function readLocalPdf(libraryId: string, paperId: string, hash: string, name: string) {
  const response = await request(pdfPath(libraryId, paperId, hash, name));
  if (!response || response.status === 404) return null;
  if (response.ok && response.headers.get("content-type") === "application/pdf") {
    return response.blob();
  }
  if (response.ok) return null;
  return requireJSON<never>(response);
}

export async function moveLocalPdf(libraryId: string, fromPaperId: string, toPaperId: string, hash: string, name: string) {
  const response = await request(libraryId + "/move", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ from: fromPaperId, to: toPaperId, hash, name }),
  });
  return (await requireJSON<{ moved: boolean }>(response)).moved;
}
