/**
 * Persists the user-granted install directory handle.
 *
 * IndexedDB is the only place a `FileSystemDirectoryHandle` can live: it is
 * structured-cloneable, but `chrome.runtime.sendMessage` serialises to JSON, so
 * the handle cannot cross the bridge. Every context reads it from here instead.
 */

const DB_NAME = 'cor3-update';
const DB_VERSION = 1;
const STORE = 'handles';
const KEY = 'installRoot';

function openDatabase(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

export class InstallHandleStore {
    async get(): Promise<FileSystemDirectoryHandle | null> {
        const db = await openDatabase();
        try {
            return await new Promise<FileSystemDirectoryHandle | null>((resolve, reject) => {
                const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
                request.onsuccess = () => {
                    const value: unknown = request.result;
                    resolve(
                        value && typeof (value as FileSystemDirectoryHandle).getFileHandle === 'function'
                            ? (value as FileSystemDirectoryHandle)
                            : null,
                    );
                };
                request.onerror = () => reject(request.error);
            });
        } finally {
            db.close();
        }
    }

    async set(handle: FileSystemDirectoryHandle): Promise<void> {
        const db = await openDatabase();
        try {
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction(STORE, 'readwrite');
                tx.objectStore(STORE).put(handle, KEY);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
        } finally {
            db.close();
        }
    }

    async clear(): Promise<void> {
        const db = await openDatabase();
        try {
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction(STORE, 'readwrite');
                tx.objectStore(STORE).delete(KEY);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
        } finally {
            db.close();
        }
    }
}
