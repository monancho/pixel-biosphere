import type {TileKey} from './grid.ts'
import {atlasByteLength,atlasLevels,compatibleDemo,demoCodeVersion,demoSeed,demoTilePath,
  uncompress,unpack,unpackRegion,unpackTile} from './demo-format.ts'

const base=demoCodeVersion&&import.meta.env.MODE==='pages'?
  new URL(import.meta.env.BASE_URL+'demo-data/',location.origin):undefined
let manifest:Promise<unknown>|undefined

async function read(seed:string,path:string,gzip:boolean){
  if(!base||seed!==demoSeed)return
  try{
    // 여러 워커가 동시에 열어도 같은 버전의 매니페스트를 HTTP 캐시에서 공유한다.
    manifest??=fetch(new URL('manifest.json?v='+demoCodeVersion,base),{signal:AbortSignal.timeout(5000)})
      .then(response=>response.ok?response.json():undefined).catch(()=>undefined)
    const m=await manifest
    if(!compatibleDemo(m)||!Object.hasOwn(m.files,path))return
    const response=await fetch(new URL(path+'?v='+demoCodeVersion,base),{signal:AbortSignal.timeout(8000)})
    if(!response.ok)return
    if(!gzip){
      const bytes=await response.arrayBuffer()
      if(bytes.byteLength===m.files[path])return bytes
      return
    }
    if(response.body)return await uncompress(response.body)
  }catch{
    // 누락, 네트워크 오류, 압축 손상은 기존 굽기 경로에서 복구한다.
  }
}

async function decode<T>(bytes:Promise<ArrayBuffer|undefined>,parse:(data:ArrayBuffer)=>T){
  try{
    const data=await bytes
    if(data)return parse(data)
  }catch{
    // 저장 형식의 검증을 통과하지 않은 데이터는 사용하지 않는다.
  }
}

export const demoRegion=(key:TileKey)=>decode(read(key.seed,demoTilePath(key),false),unpackRegion)
export const demoTile=(key:TileKey)=>decode(read(key.seed,demoTilePath(key),true),bytes=>unpackTile(bytes,key.level))
export const validDemoAtlas=(parts:ArrayBuffer[]|undefined):parts is ArrayBuffer[]=>parts?.length===atlasLevels.length&&
  atlasLevels.every((level,i)=>parts[i] instanceof ArrayBuffer&&parts[i].byteLength===atlasByteLength(level))

export const demoAtlas=(seed:string)=>decode(read(seed,'atlas.bin',true),bytes=>{
  const parts=unpack(bytes,atlasLevels.length)
  if(validDemoAtlas(parts))return parts
})
