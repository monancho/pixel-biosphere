import {ALPINE_PLANET} from '../core/balance.ts'
import {continentalAtlas,type ContinentalAtlas} from '../core/continental.ts'
import {FIELD_CELL} from '../core/field-world.ts'
import {fieldBaker} from './bake-field.ts'
import {bakeRegion,directRegion,readRegion,type RegionResult} from './bake-region.ts'
import {BAKED_REGION,BAKE_VERSION,TILE,WORLD_WIDTH,WORLD_HEIGHT,DEFAULT_SEASON_DAY,jobId,type BakeJob} from './grid.ts'
import type {FieldMaterial} from './field-material.ts'
import {tileStore} from './tile-store.ts'
import {demoRegion,demoTile} from './demo-data.ts'
import {demoCodeVersion,demoSeed} from './demo-format.ts'

export type StoredPixels={width:number;height:number}&({rgba:ArrayBuffer}|{field:FieldMaterial})
export type Pixels=StoredPixels|{mips:ArrayBuffer}
export type BakeResult={bakeMs:number;setupMs:number;source?:'worker'|'disk'|'demo';stored?:boolean}&
  ({pixels:Pixels;region?:never}|{region:RegionResult;pixels?:never})
export type BakeReply={result:BakeResult}|{missing:true}|{error:string}
export type BakeRequest={job:BakeJob}

let atlas:ContinentalAtlas|undefined
let field:ReturnType<typeof fieldBaker>|undefined
let activeSeed:string|undefined
const store=tileStore()

async function bake(job:BakeJob,id:string):Promise<BakeResult|undefined>{
  const start=performance.now(),k=job.key
  const demoId=import.meta.env.MODE==='pages'&&demoCodeVersion&&k.seed===demoSeed?
    'demo/'+demoCodeVersion+'/'+id:undefined
  if(job.kind==='tile'&&job.key.level>BAKED_REGION)throw Error('거친 지역은 L4 축소본으로 공급해야 합니다.')
  if(job.kind==='tile'&&job.key.level===BAKED_REGION){
    const record=await store.readRegion(id)??(demoId?await store.readRegion(demoId):undefined)
    if(record){
      try{
        return {region:await readRegion(record,job.region),bakeMs:0,setupMs:0,source:'disk'}
      }catch{
        // 손상된 조각은 다시 굽고 같은 키로 교체한다.
      }
    }
    const demo=demoId?await demoRegion(job.key):undefined
    if(demo){
      try{
        const region=await readRegion(demo,job.region)
        return {region,bakeMs:0,setupMs:0,source:'demo',stored:await store.writeRegion(demoId!,demo)}
      }catch{
        // 해독할 수 없는 배포 조각은 워커에서 다시 굽는다.
      }
    }
  }else{
    let pixels:Pixels|undefined
    if(job.key.level===0&&job.mipOnly){
      // 근경 재질 규격이 바뀌어도 이전에 저장한 L1·L2 축소본은 그대로 쓸 수 있다.
      const old:unknown[]=JSON.parse(id)
      old[1]=BAKE_VERSION
      const mips=await store.readFieldMips(id)??await store.readFieldMips(JSON.stringify(old))??
        (demoId?await store.readFieldMips(demoId):undefined)
      if(mips)pixels={mips}
    }else pixels=await store.read(id)??(demoId?await store.read(demoId):undefined)
    if(pixels)return {pixels,bakeMs:0,setupMs:0,source:'disk'}
    const demo=demoId?await demoTile(job.key):undefined
    if(demo)return {pixels:job.mipOnly&&'field' in demo?{mips:demo.field.mips}:demo,
      bakeMs:0,setupMs:0,source:'demo',stored:await store.write(demoId!,demo)}
  }
  if(job.cachedOnly)return
  if(!atlas){
    atlas=continentalAtlas({...ALPINE_PLANET,seed:k.seed})
    field=undefined
    if(atlas.width*FIELD_CELL!==WORLD_WIDTH||atlas.height*FIELD_CELL!==WORLD_HEIGHT)throw Error('행성과 조각 격자의 크기가 다릅니다.')
  }
  const {level,x,y}=job.key
  const ready=performance.now()
  if(level===BAKED_REGION){
    const {record,result:region}=await bakeRegion(atlas,job.key,job.region)
    const bakeMs=performance.now()-ready
    return {region,bakeMs,setupMs:ready-start,stored:await store.writeRegion(id,record)}
  }
  let pixels:StoredPixels
  if(level===0){
    field??=fieldBaker(atlas)
    const material=await field(x*TILE,y*TILE,job.key.seasonDay??DEFAULT_SEASON_DAY)
    pixels={width:TILE,height:TILE,field:material}
  }else{
    const {width,height,data}=directRegion(atlas,job.key)
    if(!(data.buffer instanceof ArrayBuffer))throw Error('조각 픽셀 크기가 잘못되었습니다.')
    pixels={width,height,rgba:data.buffer}
  }
  const bakeMs=performance.now()-ready
  const stored=await store.write(id,pixels)
  return {pixels:job.mipOnly&&'field' in pixels?{mips:pixels.field.mips}:pixels,bakeMs,setupMs:ready-start,stored}
}

self.addEventListener('message',async ({data:{job}}:MessageEvent<BakeRequest>)=>{
  try {
    if(activeSeed!==job.key.seed){
      activeSeed=job.key.seed
      atlas=field=undefined
    }
    const result=await bake(job,jobId(job))
    if(!result){
      self.postMessage({missing:true} satisfies BakeReply)
      return
    }
    const {pixels,region}=result
    const transfer=pixels?'mips' in pixels?[pixels.mips]:'field' in pixels?[pixels.field.material,pixels.field.mips]:[pixels.rgba]:
      [region.coarse,...(region.base?[region.base]:[]),...(region.detail?[region.detail]:[])]
    self.postMessage({result} satisfies BakeReply,{transfer})
  } catch(error) {
    self.postMessage({error:error instanceof Error?error.message:String(error)} satisfies BakeReply)
  }
})
