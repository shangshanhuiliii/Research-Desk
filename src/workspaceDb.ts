export const stores = ["workspaces", "settings", "pageTexts"];
let database: Promise<IDBDatabase> | undefined;

export function storageError(reason: unknown): Error {
  if (reason instanceof DOMException && reason.name === "QuotaExceededError") {
    return new Error(
      "浏览器存储空间不足。请释放设备空间后重试，已有文献仍保留。",
    );
  }
  if (reason instanceof Error) return reason;
  return new Error("本机存储操作失败，请重试。");
}

function connect() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("yandutai-workspaces", 3);
      // Fence clients which can still commit without changing the revision.
      let blocked = false;
      open.onblocked = () => {
        blocked = true;
        reject(Error("请保存并关闭旧版研读台窗口，再刷新此页。"));
      };
      open.onupgradeneeded = () => {
        if (blocked) { open.transaction?.abort(); return; }
        for (const name of stores) if (!open.result.objectStoreNames.contains(name))
          open.result.createObjectStore(name);
      };
      open.onsuccess = () => {
        open.result.onversionchange = () => {
          open.result.close();
          database = undefined;
        };
        if (blocked) open.result.close(); else resolve(open.result);
      };
      open.onerror = () => reject(storageError(open.error));
    }).catch((error) => {
      database = undefined;
      throw error;
    });
  }
  return database;
}

export function read<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(storageError(request.error));
  });
}

export async function transaction<T>(
  names: string[],
  mode: IDBTransactionMode,
  action: (tx: IDBTransaction) => Promise<T>,
) {
  const db = await connect();
  const tx = db.transaction(names, mode);
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(storageError(tx.error ?? new Error("本机保存已中止。")));
  });
  // An IDB request can fail before its transaction's abort event is delivered.
  void done.catch(() => {});
  try {
    const result = await action(tx);
    await done;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* Already finished. */
    }
    throw storageError(error);
  }
}
