import type {RegionRecord} from './bake-region.ts'
import {FIELD_BAKE_VERSION,BAKE_VERSION,BAKED_REGION,WORLD_LAYOUT,REGION_BAKE_VERSION,GLOBAL_REGION,LAST_REGION,TILE,WORLD_WIDTH,WORLD_HEIGHT,sites,
  type TileKey} from './grid.ts'
import {validField} from './field-material.ts'
import type {StoredPixels} from './bake.worker.ts'

declare const __DEMO_CODE_VERSION__:string
export const demoCodeVersion=typeof __DEMO_CODE_VERSION__==='string'?__DEMO_CODE_VERSION__:''
export const demoFormat=1
export const demoSeed=sites[0].seed
export const demoSites=[
  {...sites[0],name:'Forest ford'},
  {seed:demoSeed,name:'Arctic highlands',x:96256,y:14336},
  {seed:demoSeed,name:'Lowland bog',x:96256,y:55296},
  {seed:demoSeed,name:'Drylands',x:14336,y:51200},
  {seed:demoSeed,name:'Ford downstream',x:86900,y:27200},
  {seed:demoSeed,name:'Estuary',x:65048,y:28840},
  {seed:demoSeed,name:'Wetland',x:47104,y:67584},
  {seed:demoSeed,name:'Gravel bar',x:9589,y:64571},
  {seed:demoSeed,name:'Peat lowland',x:97147,y:107755},
  {seed:demoSeed,name:'Highlands',x:88576,y:44544},
]
export const atlasLevels=Array.from({length:LAST_REGION-GLOBAL_REGION+1},(_,i)=>GLOBAL_REGION+i)
export const atlasByteLength=(level:number)=>(WORLD_WIDTH>>level)*(WORLD_HEIGHT>>level)*4
export type DemoManifest={
  format:number;code:string;seed:string;layout:string;region:string;near:string;tiles:string;
  sites:typeof demoSites;files:Record<string,number>;
}

export function makeManifest(files:DemoManifest['files']):DemoManifest{
  return {format:demoFormat,code:demoCodeVersion,seed:demoSeed,layout:WORLD_LAYOUT,region:REGION_BAKE_VERSION,
    near:FIELD_BAKE_VERSION,tiles:BAKE_VERSION,sites:demoSites,files}
}

export function compatibleDemo(value:unknown,code=demoCodeVersion):value is DemoManifest{
  if(!value||typeof value!=='object'||!code)return false
  const m=value as Partial<DemoManifest>
  return m.format===demoFormat&&m.code===code&&m.seed===demoSeed&&m.layout===WORLD_LAYOUT&&m.region===REGION_BAKE_VERSION&&
    m.near===FIELD_BAKE_VERSION&&m.tiles===BAKE_VERSION&&!!m.files&&typeof m.files==='object'
}

export const demoTilePath=({level,x,y,seasonDay}:TileKey)=>level===BAKED_REGION?`region/${y}/${x}.bin`:
  `near/${level}/${y}/${x}${level===0?'-'+seasonDay:''}.bin`

// PNG의 바이트와 부호화된 재질·기후 버퍼를 그대로 보존한다.
export function pack(parts:BlobPart[]){
  const payload=parts.map(part=>new Blob([part]))
  const header=new DataView(new ArrayBuffer(4*parts.length))
  payload.forEach((part,i)=>header.setUint32(i*4,part.size,true))
  return new Blob([header.buffer,...payload])
}

export function unpack(bytes:ArrayBuffer,count:number){
  if(bytes.byteLength<4*count)throw Error('데모 데이터 머리글이 잘렸습니다.')
  const view=new DataView(bytes)
  let offset=4*count
  const parts=Array.from({length:count},(_,i)=>{
    const end=offset+view.getUint32(i*4,true)
    if(end>bytes.byteLength)throw Error('데모 데이터가 잘렸습니다.')
    const part=bytes.slice(offset,end)
    offset=end
    return part
  })
  if(offset!==bytes.byteLength)throw Error('데모 데이터 끝 위치가 다릅니다.')
  return parts
}

export async function compress(data:Blob){
  return new Response(data.stream().pipeThrough(new CompressionStream('gzip'))).blob()
}

export function uncompress(body:ReadableStream<Uint8Array<ArrayBuffer>>){
  return new Response(body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}

export function unpackRegion(bytes:ArrayBuffer):RegionRecord{
  const [base,detail,coarse]=unpack(bytes,3).map(part=>new Blob([part],{type:'image/png'}))
  return {base,detail,coarse}
}

export function unpackTile(bytes:ArrayBuffer,level:number):StoredPixels|undefined{
  if(level===0){
    const [material,mips]=unpack(bytes,2),field={material,mips}
    if(validField(field))return {width:TILE,height:TILE,field}
  }else if(bytes.byteLength===TILE*TILE*4)return {width:TILE,height:TILE,rgba:bytes}
}
