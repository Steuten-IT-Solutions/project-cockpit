// The receipts captured without a network on public/offline.html, read back by the app.
// They live in the browser's IndexedDB of this device only. The offline page writes them with
// its own small copy of this code (public/offline.js, plain JavaScript, because it must work
// without the app); the database and store names and the record shape must stay the same in
// both files.

export const OFFLINE_DB = 'cockpit-offline'
export const OFFLINE_STORE = 'receipts'

export interface OfflineReceipt {
  id: number
  name: string
  type: string
  /** The file itself. An ArrayBuffer, not a Blob: older iPhones could not keep Blobs in IndexedDB. */
  data: ArrayBuffer
  note: string
  /** ISO time on the phone when it was captured. */
  capturedAt: string
  /** Why the server did not take it, if it refused; then it is not sent again on its own. */
  problem: string | null
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(OFFLINE_DB, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(OFFLINE_STORE, { keyPath: 'id', autoIncrement: true })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function withStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(OFFLINE_STORE, mode)
      const request = work(tx.objectStore(OFFLINE_STORE))
      tx.oncomplete = () => resolve(request.result)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  }
  finally {
    db.close()
  }
}

/** All stored receipts, oldest first. An empty list where IndexedDB is not available. */
export async function offlineReceipts(): Promise<OfflineReceipt[]> {
  if (typeof indexedDB === 'undefined') return []
  return withStore('readonly', s => s.getAll() as IDBRequest<OfflineReceipt[]>)
}

export async function removeOfflineReceipt(id: number): Promise<void> {
  await withStore('readwrite', s => s.delete(id))
}

export async function markOfflineReceipt(receipt: OfflineReceipt, problem: string): Promise<void> {
  await withStore('readwrite', s => s.put({ ...receipt, problem }))
}
