import {readRegion} from './bake-region.ts'
import type {BakeReply,BakeRequest} from './bake.worker.ts'
import {atlasByteLength,atlasLevels,compress,demoSites,demoSeed,demoTilePath,makeManifest,pack} from './demo-format.ts'
import {BAKED_REGION,COARSE_MIP_WIDTH,WORLD_WIDTH,jobId,regionKeys,regionSide,visibleTiles,type BakeJob,type TileKey} from './grid.ts'
import {tileStore} from './tile-store.ts'

async function bakeDemo(){
  const files:Record<string,number>={}
  const put=async(path:string,data:Blob)=>{
    const response=await fetch('/__demo_bake__/'+path,{method:'PUT',body:data})
    if(!response.ok)throw Error('데모 파일을 기록하지 못했습니다 · '+path)
    files[path]=data.size
  }
  const writeCompressed=async(path:string,data:Blob)=>put(path,await compress(data))
  const store=tileStore()
  const workers:Worker[]=[]
  function bakeWorker(){
    const worker=new Worker(new URL('./bake.worker.ts',import.meta.url),{type:'module'})
    workers.push(worker)
    return (job:BakeJob)=>new Promise<void>((resolve,reject)=>{
      worker.onerror=e=>reject(Error(e.message))
      worker.onmessageerror=()=>reject(Error('데모 조각 응답을 읽지 못했습니다.'))
      worker.onmessage=({data}:MessageEvent<BakeReply>)=>{
        if('result' in data)resolve()
        else reject(Error('error' in data?data.error:'데모 조각이 비어 있습니다.'))
      }
      worker.postMessage({job} satisfies BakeRequest)
    })
  }
  const atlas=atlasLevels.map(level=>new Uint8Array(atlasByteLength(level)))
  const region=regionKeys(demoSeed,{...demoSites[0],level:BAKED_REGION})
  const near=new Map<string,TileKey>()
  // 한 단계 위의 시야를 포함해 연속 확대 중에도 화면 가장자리를 채운다.
  for(const site of demoSites)for(let level=0;level<BAKED_REGION;level++){
    for(const {key} of visibleTiles(demoSeed,level,{...site,level:level+1}))near.set(demoTilePath(key),key)
  }
  const keys=[...near.values(),...region]
  let cursor=0,regionsDone=0
  async function bakeTiles(){
    const bake=bakeWorker()
    while(cursor<keys.length){
      const key=keys[cursor++],regional=key.level===BAKED_REGION
      const job={kind:'tile',key,region:regional?'coarse':undefined} as const
      const id=jobId(job),path=demoTilePath(key)
      await bake(job)
      if(regional){
        const record=await store.readRegion(id)
        if(!record)throw Error('구운 지역 조각을 읽을 수 없습니다 · '+id)
        const {coarse}=await readRegion(record,'coarse')
        const pixels=new Uint8Array(coarse)
        let row=0
        for(const [i,level] of atlasLevels.entries()){
          const side=regionSide(level),stride=(WORLD_WIDTH>>level)*4
          for(let y=0;y<side;y++){
            const start=(row+y)*COARSE_MIP_WIDTH*4
            atlas[i].set(pixels.subarray(start,start+side*4),(key.y*side+y)*stride+key.x*side*4)
          }
          row+=side
        }
        await put(path,pack([record.base,record.detail,record.coarse]))
        if(++regionsDone%256===0)console.info('지역 '+regionsDone+' / '+region.length)
      }else{
        const pixels=await store.read(id)
        if(!pixels)throw Error('구운 근경 조각을 읽을 수 없습니다 · '+id)
        await writeCompressed(path,'field' in pixels?pack([pixels.field.material,pixels.field.mips]):new Blob([pixels.rgba]))
      }
    }
  }

  try{
    await Promise.all(Array.from({length:Math.min(6,Math.max(1,navigator.hardwareConcurrency-1))},bakeTiles))
    await writeCompressed('atlas.bin',pack(atlas))
    const manifest=makeManifest(Object.fromEntries(Object.entries(files).sort(([a],[b])=>a<b?-1:a>b?1:0)))
    await put('manifest.json',new Blob([JSON.stringify(manifest,null,2)+'\n']))
    return {regions:region.length,near:near.size}
  }finally{
    for(const worker of workers)worker.terminate()
  }
}

Object.assign(globalThis,{bakeDemo})
