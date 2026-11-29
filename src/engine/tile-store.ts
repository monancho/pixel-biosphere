import {TILE} from './grid.ts'
import type {StoredPixels} from './bake.worker.ts'
import {validField,validFieldMips} from './field-material.ts'
import type {RegionRecord} from './bake-region.ts'

const DB='pixel-biosphere-explore'
const TABLE='tiles'

function openStore():Promise<IDBDatabase|undefined>{
  return new Promise<IDBDatabase|undefined>(resolve=>{
    if(!globalThis.indexedDB){resolve(undefined);return}
    const request=indexedDB.open(DB,1)
    request.onupgradeneeded=()=>request.result.createObjectStore(TABLE)
    request.onerror=request.onblocked=()=>resolve(undefined)
    request.onsuccess=()=>{
      const db=request.result
      db.onversionchange=()=>db.close()
      resolve(db)
    }
  }).catch(()=>undefined)
}

export function tileStore(){
  const connection=openStore()
  let unavailable=false
  async function transact<T>(mode:IDBTransactionMode,run:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T|undefined>{
    if(unavailable)return
    try{
      const db=await connection
      if(!db)return
      return await new Promise<T>((resolve,reject)=>{
        const tx=db.transaction(TABLE,mode)
        const request=run(tx.objectStore(TABLE))
        tx.onabort=tx.onerror=()=>reject(tx.error)
        tx.oncomplete=()=>resolve(request.result)
      })
    }catch{
      unavailable=true
    }
  }
  return {
    async read(id:string){
      const p=await transact<StoredPixels>('readonly',store=>store.get(id))
      if(p?.width===TILE&&p.height===TILE&&('field' in p?validField(p.field):
        p.rgba instanceof ArrayBuffer&&p.rgba.byteLength===TILE*TILE*4))return p
    },
    async readFieldMips(id:string){
      const p=await transact<StoredPixels>('readonly',store=>store.get(id))
      if(p?.width===TILE&&p.height===TILE&&'field' in p&&validFieldMips(p.field?.mips))return p.field.mips
    },
    async write(id:string,pixels:StoredPixels){
      return await transact<IDBValidKey>('readwrite',store=>store.put(pixels,id))!==undefined
    },
    async readRegion(id:string){
      const record=await transact<RegionRecord>('readonly',store=>store.get(id))
      if(record?.base instanceof Blob&&record.detail instanceof Blob&&record.coarse instanceof Blob)return record
    },
    async writeRegion(id:string,record:RegionRecord){
      return await transact<IDBValidKey>('readwrite',store=>store.put(record,id))!==undefined
    },
    readAtlas:(id:string)=>transact<ArrayBuffer[]>('readonly',store=>store.get(id)),
    writeAtlas:(id:string,levels:ArrayBuffer[])=>transact<IDBValidKey>('readwrite',store=>store.put(levels,id)),
  }
}
