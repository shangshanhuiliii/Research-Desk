import type { SearchSource } from "./ragRanking";

interface StoredVector {
  vector: Float32Array;
  // PDF bytes are immutable for a given hash. Paper metadata is editable.
  metadataText?: string;
}

function committed(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("语义索引写入中止。"));
  });
}

export async function openVectorCache() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("yandutai-semantic-cache", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("vectors");
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function cachedVectors(db: IDBDatabase, scope: string,
  sources: SearchSource[], found: Map<string, Float32Array>) {
  const tx = db.transaction("vectors", "readonly");
  const done = committed(tx);
  for (const source of sources) {
    const req = tx.objectStore("vectors").get([scope, source.key]);
    req.onsuccess = () => {
      const value = req.result as StoredVector | undefined;
      if (value?.vector?.length && (source.hit || value.metadataText === source.text)) {
        found.set(source.key, value.vector);
      }
    };
  }
  await done;
}

export async function saveVectors(db: IDBDatabase, scope: string,
  sources: SearchSource[], vectors: Float32Array[]) {
  const tx = db.transaction("vectors", "readwrite");
  const done = committed(tx);
  for (const [i, source] of sources.entries()) {
    const entry: StoredVector = {vector: vectors[i]};
    if (!source.hit) entry.metadataText = source.text;
    tx.objectStore("vectors").put(entry, [scope, source.key]);
  }
  await done;
}
