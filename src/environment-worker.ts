import { alpineSites } from './core/alpine-sites.ts'
import { PlanetArchive } from './core/planet-replay.ts'
import { EnvironmentArchive } from './core/abiotic-replay.ts'
import { transect, type SurfaceFields } from './core/abiotic-terrain.ts'
import type { EnvironmentFrame } from './core/abiotic.ts'
import { continentalAtlas,type ContinentalAtlas } from './core/continental.ts'
import type { Settings } from './core/types.ts'
import type { ObservationRule } from './core/observation-rule.ts'

export type EnvCommand={type:'init';atlas:ContinentalAtlas;rule?:ObservationRule}|{type:'historical';settings:Settings;rule?:ObservationRule}|{type:'date';day:number;id:number}|{type:'cancel'}
export type EnvReply={type:'terrain';terrain:SurfaceFields;sites:Record<string,number>;atlas?:ContinentalAtlas}|
  {type:'frame';id:number;frame:EnvironmentFrame}|{type:'progress';id:number;simulated:number;target:number}|{type:'error';message:string;id?:number}
let archive:EnvironmentArchive|PlanetArchive|undefined,revision=0
const send=(value:EnvReply)=>self.postMessage(value)
self.onmessage=async({data}:MessageEvent<EnvCommand>)=>{
  const ticket=++revision
  try{
    if(data.type==='cancel')return
    if(data.type==='init'||data.type==='historical'){
      const atlas=data.type==='historical'?continentalAtlas(data.settings):data.atlas
      archive=atlas.orbital?new PlanetArchive(atlas,data.rule):new EnvironmentArchive(atlas)
      const t=archive.model.terrain
      send({type:'terrain',terrain:{elevation:t.elevation,depth:t.depth,slope:t.slope,aspect:t.aspect,regolith:t.regolith,coastKm:t.coastKm},sites:{...transect(atlas,t),...(atlas.settings.terrainVersion===10?alpineSites(atlas,t):{})},atlas:data.type==='historical'?atlas:undefined})
      return
    }
    if(!archive)throw Error('행성 생성 자료가 없습니다.')
    let frame=archive.start(data.day)
    let lastUpdate=performance.now()
    while(!frame||frame.day!==data.day){
      const began=performance.now()
      do{frame=archive.advance(archive.model.state.day+1===data.day)}while(frame.day<data.day&&performance.now()-began<28)
      if(frame.day<data.day)await new Promise(resolve=>setTimeout(resolve,0))
      if(ticket!==revision)return
      if(frame.day<data.day&&performance.now()-lastUpdate>1100){
        send({type:'progress',id:data.id,simulated:frame.day,target:data.day})
        lastUpdate=performance.now()
      }
    }
    const pool=archive instanceof PlanetArchive?archive.model.floodplainFeedback:undefined
    if(pool){
      const area=archive.model.terrain.area
      const mm=(field:Float64Array)=>Float32Array.from(field,(amount,i)=>amount/area[i])
      frame={...frame,floodplain:{storedMm:mm(pool.water),isolatedMm:mm(pool.isolated),enteredMm:mm(pool.entered),returnedMm:mm(pool.returned)}}
    }
    send({type:'frame',id:data.id,frame})
  }catch(error){send({type:'error',message:String(error),id:data.type==='date'?data.id:undefined})}
}

