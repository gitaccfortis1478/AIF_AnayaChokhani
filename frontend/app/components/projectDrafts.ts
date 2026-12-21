// Compatibility only. Never create a database or write new drafts.
async function openDraftDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return null;
  const name = "yourspace-project-drafts";
  if (indexedDB.databases && !(await indexedDB.databases()).some((db) => db.name === name)) return null;
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onupgradeneeded = () => {
      request.transaction?.abort();
      resolve(null);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withDraftStore<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | undefined> {
  const database = await openDraftDatabase();
  if (!database) return undefined;
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction("drafts", mode);
      const request = operation(transaction.objectStore("drafts"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export async function readLegacyDrafts<T>(ownerId: string): Promise<T[]> {
  return (await withDraftStore<T[]>("readonly", (store) => store.index("owner").getAll(ownerId))) ?? [];
}

export function deleteLegacyDraft(ownerId: string, id: string) {
  return withDraftStore("readwrite", (store) => store.delete([ownerId, id]));
}

export async function clearLegacyAccountDrafts(ownerId: string) {
  const keys = await withDraftStore("readonly", (store) => store.index("owner").getAllKeys(ownerId));
  if (!keys?.length) return;
  await withDraftStore("readwrite", (store) => {
    for (const key of keys) store.delete(key);
    return store.index("owner").count(ownerId);
  });
}
