import type { Company, FormDef, MapDataset, SyncOp } from '../types';

const DB_NAME = 'geocorp_v1';
const DB_VERSION = 2;

export interface CachedTileRecord {
  key: string; // `${datasetId}/${z}/${x}/${y}`
  datasetId: string;
  z: number;
  x: number;
  y: number;
  mime: string;
  blob: Blob;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('companies')) db.createObjectStore('companies', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('forms')) db.createObjectStore('forms', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('sync_queue')) db.createObjectStore('sync_queue', { keyPath: 'operation_id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('map_datasets')) db.createObjectStore('map_datasets', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('map_tiles')) {
        const tileStore = db.createObjectStore('map_tiles', { keyPath: 'key' });
        tileStore.createIndex('datasetId', 'datasetId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function txPutAll<T>(storeName: string, items: T[]): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.clear();
    for (const item of items) store.put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function txGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

function base64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export const offlineStore = {
  async saveCompanies(items: Company[]) {
    await txPutAll('companies', items);
  },
  async getCompanies(): Promise<Company[]> {
    return txGetAll<Company>('companies');
  },
  async upsertCompany(company: Company) {
    const db = await openDb();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction('companies', 'readwrite');
      tx.objectStore('companies').put(company);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
  async saveForms(items: FormDef[]) {
    await txPutAll('forms', items);
  },
  async getForms(): Promise<FormDef[]> {
    return txGetAll<FormDef>('forms');
  },
  async upsertForm(form: FormDef) {
    const db = await openDb();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction('forms', 'readwrite');
      tx.objectStore('forms').put(form);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
  async saveMapDatasets(items: MapDataset[]) {
    await txPutAll('map_datasets', items);
  },
  async getMapDatasets(): Promise<MapDataset[]> {
    return txGetAll<MapDataset>('map_datasets');
  },
  async cacheDatasetTiles(
    datasetId: string,
    mime: string,
    tiles: { z: number; x: number; y: number; data_b64: string }[]
  ): Promise<number> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('map_tiles', 'readwrite');
      const store = tx.objectStore('map_tiles');
      for (const t of tiles) {
        const rec: CachedTileRecord = {
          key: `${datasetId}/${t.z}/${t.x}/${t.y}`,
          datasetId,
          z: t.z,
          x: t.x,
          y: t.y,
          mime,
          blob: base64ToBlob(t.data_b64, mime),
        };
        store.put(rec);
      }
      tx.oncomplete = () => resolve(tiles.length);
      tx.onerror = () => reject(tx.error);
    });
  },
  async getCachedTile(datasetId: string, z: number, x: number, y: number): Promise<Blob | null> {
    const db = await openDb();
    return new Promise((resolve) => {
      const tx = db.transaction('map_tiles', 'readonly');
      const req = tx.objectStore('map_tiles').get(`${datasetId}/${z}/${x}/${y}`);
      req.onsuccess = () => {
        const rec = req.result as CachedTileRecord | undefined;
        resolve(rec ? rec.blob : null);
      };
      req.onerror = () => resolve(null);
    });
  },
  async getCachedTileCounts(): Promise<Record<string, number>> {
    const all = await txGetAll<CachedTileRecord>('map_tiles');
    const counts: Record<string, number> = {};
    for (const r of all) {
      counts[r.datasetId] = (counts[r.datasetId] || 0) + 1;
    }
    return counts;
  },
  async clearDatasetTiles(datasetId: string): Promise<void> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('map_tiles', 'readwrite');
      const idx = tx.objectStore('map_tiles').index('datasetId');
      const req = idx.openCursor(IDBKeyRange.only(datasetId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
  async enqueueSyncOp(op: SyncOp) {
    const db = await openDb();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction('sync_queue', 'readwrite');
      tx.objectStore('sync_queue').put(op);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
  async getSyncQueue(): Promise<SyncOp[]> {
    return txGetAll<SyncOp>('sync_queue');
  },
  async clearSyncOps(opIds: string[]) {
    const db = await openDb();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction('sync_queue', 'readwrite');
      const store = tx.objectStore('sync_queue');
      for (const id of opIds) store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
  async clearOnSignOut() {
    const db = await openDb();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['companies', 'forms'], 'readwrite');
      tx.objectStore('companies').clear();
      tx.objectStore('forms').clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};
