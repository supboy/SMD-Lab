const IDB_NAME = 'smd_lab_ibom_cache';
const IDB_STORE = 'ibom_files';
const IDB_KEY = 'latest_ibom_v1';

export interface CachedIbomSession {
  fileName: string;
  htmlContent: string;
  uploadedAt: number;
  /** Manual user bindings: bomRowKey -> inventory componentId */
  overrides: Record<string, string>;
}

function openIbomIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB 打开失败'));
  });
}

export async function loadCachedIbomSession(): Promise<CachedIbomSession | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const idb = await openIbomIdb();
    try {
      return await new Promise<CachedIbomSession | null>((resolve, reject) => {
        const tx = idb.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
        req.onsuccess = () => {
          const val = req.result;
          if (val && typeof val.htmlContent === 'string' && typeof val.fileName === 'string') {
            resolve({
              fileName: val.fileName,
              htmlContent: val.htmlContent,
              uploadedAt: Number(val.uploadedAt || Date.now()),
              overrides:
                val.overrides && typeof val.overrides === 'object'
                  ? (val.overrides as Record<string, string>)
                  : {},
            });
          } else {
            resolve(null);
          }
        };
        req.onerror = () => reject(req.error);
      });
    } finally {
      idb.close();
    }
  } catch {
    return null;
  }
}

export async function saveCachedIbomSession(session: CachedIbomSession): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const idb = await openIbomIdb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = idb.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(session, IDB_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      idb.close();
    }
  } catch {
    // Ignore storage quota issues gracefully
  }
}

export async function clearCachedIbomSession(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const idb = await openIbomIdb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = idb.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(IDB_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      idb.close();
    }
  } catch {
    // Ignore
  }
}
