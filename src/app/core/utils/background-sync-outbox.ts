export const ONE_OFF_OUTBOX_SYNC_TAG = 'lh-sync-outbox';

const OUTBOX_DB_NAME = 'lh_sync_outbox_db';
const OUTBOX_STORE_NAME = 'outbox';
const OUTBOX_FALLBACK_STORAGE_KEY = 'lh_sync_outbox_fallback_v1';
const MAX_OUTBOX_ITEMS = 100;

export interface BackgroundSyncOutboxItem {
  id: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  tag?: string;
  createdAt: number;
}

function openOutboxIndexedDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined' || !indexedDB || typeof indexedDB.open !== 'function') {
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    try {
      const request = indexedDB.open(OUTBOX_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(OUTBOX_STORE_NAME)) {
          db.createObjectStore(OUTBOX_STORE_NAME, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readFallbackOutbox(): BackgroundSyncOutboxItem[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(OUTBOX_FALLBACK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is BackgroundSyncOutboxItem => Boolean(x && typeof x.id === 'string' && typeof x.url === 'string'))
      : [];
  } catch {
    return [];
  }
}

export function writeFallbackOutbox(items: BackgroundSyncOutboxItem[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const trimmed = items.slice(-MAX_OUTBOX_ITEMS);
    if (trimmed.length === 0) {
      localStorage.removeItem(OUTBOX_FALLBACK_STORAGE_KEY);
    } else {
      localStorage.setItem(OUTBOX_FALLBACK_STORAGE_KEY, JSON.stringify(trimmed));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function closeOutboxIndexedDb(db: IDBDatabase | null | undefined): void {
  try {
    db?.close();
  } catch {
    // ignore
  }
}

async function saveItemToOutboxStorage(item: BackgroundSyncOutboxItem): Promise<void> {
  const existing = readFallbackOutbox().filter(x => x.id !== item.id);
  existing.push(item);
  writeFallbackOutbox(existing);

  const db = await openOutboxIndexedDb();
  if (!db) return;
  await new Promise<void>(resolve => {
    const finish = () => {
      closeOutboxIndexedDb(db);
      resolve();
    };
    try {
      const tx = db.transaction(OUTBOX_STORE_NAME, 'readwrite');
      tx.objectStore(OUTBOX_STORE_NAME).put(item);
      tx.oncomplete = finish;
      tx.onerror = finish;
    } catch {
      finish();
    }
  });
}

export async function readAllItemsFromOutboxStorage(): Promise<BackgroundSyncOutboxItem[]> {
  const byId = new Map<string, BackgroundSyncOutboxItem>();
  for (const item of readFallbackOutbox()) {
    byId.set(item.id, item);
  }

  const db = await openOutboxIndexedDb();
  if (db) {
    const idbItems = await new Promise<BackgroundSyncOutboxItem[]>(resolve => {
      try {
        const tx = db.transaction(OUTBOX_STORE_NAME, 'readonly');
        const req = tx.objectStore(OUTBOX_STORE_NAME).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
        tx.oncomplete = () => closeOutboxIndexedDb(db);
        tx.onerror = () => closeOutboxIndexedDb(db);
      } catch {
        closeOutboxIndexedDb(db);
        resolve([]);
      }
    });
    for (const item of idbItems) {
      if (item && typeof item.id === 'string' && typeof item.url === 'string') {
        byId.set(item.id, item);
      }
    }
  }

  return Array.from(byId.values()).toSorted((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

async function removeItemFromOutboxStorage(id: string): Promise<void> {
  const remaining = readFallbackOutbox().filter(x => x.id !== id);
  writeFallbackOutbox(remaining);

  const db = await openOutboxIndexedDb();
  if (!db) return;
  await new Promise<void>(resolve => {
    const finish = () => {
      closeOutboxIndexedDb(db);
      resolve();
    };
    try {
      const tx = db.transaction(OUTBOX_STORE_NAME, 'readwrite');
      tx.objectStore(OUTBOX_STORE_NAME).delete(id);
      tx.oncomplete = finish;
      tx.onerror = finish;
    } catch {
      finish();
    }
  });
}

/**
 * Queues a failed or offline mutation (e.g. `POST /api/auth/favorites` or `POST /api/packages/hydrate`)
 * into IndexedDB (`lh_sync_outbox_db`) + localStorage fallback and registers a W3C Background Sync
 * (`registration.sync.register('lh-sync-outbox')`) so the Service Worker replays it when online.
 */
export async function enqueueBackgroundSyncMutation(
  spec: Omit<BackgroundSyncOutboxItem, 'id' | 'createdAt'> & { id?: string; createdAt?: number }
): Promise<boolean> {
  if (!spec?.url) return false;
  const item: BackgroundSyncOutboxItem = {
    id: spec.id || `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
    url: spec.url,
    method: spec.method || 'POST',
    headers: spec.headers || { 'Content-Type': 'application/json' },
    body: typeof spec.body === 'string' ? spec.body : JSON.stringify(spec.body ?? {}),
    tag: spec.tag || ONE_OFF_OUTBOX_SYNC_TAG,
    createdAt: spec.createdAt ?? Date.now()
  };

  await saveItemToOutboxStorage(item);

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && 'sync' in reg && typeof (reg as unknown as { sync?: { register?: (t: string) => Promise<void> } }).sync?.register === 'function') {
        await (reg as unknown as { sync: { register: (t: string) => Promise<void> } }).sync.register(item.tag || ONE_OFF_OUTBOX_SYNC_TAG);
        return true;
      }
    } catch {
      // Fallback to online event listener when SyncManager registration is unavailable
    }
  }
  return false;
}

/**
 * Flushes all queued mutations in the Background Sync outbox.
 * Used both as a foreground online fallback (for Safari/Firefox) and in unit tests.
 */
export async function flushBackgroundSyncOutbox(): Promise<number> {
  if (typeof fetch !== 'function') return 0;
  const items = await readAllItemsFromOutboxStorage();
  if (items.length === 0) return 0;

  let flushed = 0;
  for (const item of items) {
    try {
      const res = await fetch(item.url, {
        method: item.method || 'POST',
        headers: item.headers || { 'Content-Type': 'application/json' },
        body: typeof item.body === 'string' ? item.body : JSON.stringify(item.body ?? {}),
        credentials: 'same-origin'
      });
      if (res && (res.ok || (res.status >= 400 && res.status < 500))) {
        await removeItemFromOutboxStorage(item.id);
        if (res.ok) {
          flushed++;
        }
      }
    } catch {
      // Stop on network failure and keep remaining items queued for next sync
      break;
    }
  }
  return flushed;
}
