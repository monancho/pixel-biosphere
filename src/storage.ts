import { decodeSnapshot, encodeSnapshot } from './core/snapshot.ts'
import type { World } from './core/types.ts'
import type { ObservationReader,ObservationRule } from './core/observation-rule.ts'

const DATABASE = 'pixel-biosphere'
const STORE = 'observatory'
const SLOT = 'latest'

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(Error('이 브라우저에서 행성 보관함을 열 수 없습니다.')); return }
    const request = indexedDB.open(DATABASE, 1)
    let blocked = false
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE)
    }
    request.onerror = () => reject(request.error ?? Error('행성 보관함을 열 수 없습니다.'))
    request.onblocked = () => {
      blocked = true
      reject(Error('다른 탭의 행성 보관함을 닫고 다시 시도하세요.'))
    }
    request.onsuccess = () => {
      const db = request.result
      if (blocked) { db.close(); return }
      db.onversionchange = () => db.close()
      resolve(db)
    }
  })
}

async function transact(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest): Promise<unknown> {
  const db = await openDatabase()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      let result: unknown
      let request: IDBRequest
      tx.onabort = () => reject(tx.error ?? request?.error ?? Error('행성 보관 작업이 취소됐습니다.'))
      tx.oncomplete = () => resolve(result)
      request = action(tx.objectStore(STORE))
      request.onsuccess = () => { result = request.result }
    })
  } finally { db.close() }
}

async function storedText(): Promise<string | null> {
  const saved = await transact('readonly', store => store.get(SLOT))
  if (saved === undefined) return null
  if (typeof saved !== 'string') throw Error('저장된 행성 기록 형식을 확인하세요.')
  return saved
}

export async function saveLocalSnapshot(world: World,observationDay?:number,rule?:ObservationRule): Promise<void> {
  const text = encodeSnapshot(world,observationDay,rule)
  await transact('readwrite', store => store.put(text, SLOT))
}
export async function saveLocalText(text: string): Promise<void> {
  decodeSnapshot(text)
  await transact('readwrite', store => store.put(text, SLOT))
}
export async function loadLocalSnapshot(onObservation?:ObservationReader): Promise<World | null> {
  const text = await storedText()
  return text === null ? null : decodeSnapshot(text,onObservation)
}
export async function loadLocalText(): Promise<string | null> {
  const text = await storedText()
  if (text !== null) decodeSnapshot(text)
  return text
}

