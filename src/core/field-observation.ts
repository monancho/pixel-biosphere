import type {ContinentalAtlas} from './continental.ts'
import {fieldWorld} from './field-world.ts'
import type {FieldBiome,FieldWater} from '../ui/field-types.ts'

export type FieldStage={kind:'river'|'tide';offsetM:number}

// 외해와 연결된 표본만 관측 높이를 바꾼다. 색에 쓰는 깊이와 정착 당시의 깊이는 따로 유지한다.
export function atTidalStage(b:FieldBiome,offsetM:number):FieldBiome{
  const bed=b.tidalBedM
  if(!offsetM||bed===undefined||b.water==='shore')return b
  const referenceDepth=b.referenceDepth??b.depth
  let water:FieldWater=b.water,depth=b.depth,depthM=0
  if(b.water==='stream'||b.riverBank){
    const river=b.riverBank
    if(!river)return b
    const floorM=river.datumM+river.floorM,tidalDepth=offsetM-floorM,normalTide=Math.max(0,-floorM)
    if(tidalDepth<=Math.max(river.depthM,normalTide))return b
    const head=offsetM-river.datumM
    if(head<=river.accessM)return b
    depthM=tidalDepth
    depth=Math.min(1,depth+(1-depth)*(-Math.expm1(-(tidalDepth-Math.max(river.depthM,normalTide))/8)))
    water=b.water==='dry'?'sea':'stream'
  }else if(b.water==='sea'){
    // 혼합 표본의 물끝은 근경의 평수위에 맞추고, 썰물에도 바닥색이 연속되게 한다.
    const baseM=bed<0?-bed:-8*Math.log1p(-Math.min(.999,b.depth))
    const remaining=Math.max(0,baseM+offsetM)
    depthM=remaining
    depth=offsetM>0?depth+(1-depth)*(-Math.expm1(-offsetM/8))
      :remaining>0&&baseM>0?depth*Math.expm1(-remaining/8)/Math.expm1(-baseM/8):0
    water=depth>0?'sea':'dry'
  }else{
    depthM=offsetM-Math.max(0,bed)
    if(depthM<=0)return b
    depth=-Math.expm1(-depthM/8);water='sea'
  }
  const domain=water==='sea'?2:water==='stream'?1:0
  return {...b,site:{...b.site,domain,depthM},depth,water,referenceDepth}
}

export function observationWorld(atlas:ContinentalAtlas,stage?:FieldStage){
  const normal=fieldWorld(atlas)
  if(!stage||stage.offsetM===0)return {normal,observed:normal}
  if(stage.kind==='river')return {normal,observed:fieldWorld(atlas,{riverStageOffsetM:stage.offsetM})}
  const sample=(x:number,y:number)=>atTidalStage(normal.sample(x,y),stage.offsetM)
  const windowAt=(x:number,y:number,w:number,h:number)=>{
    const base=normal.windowAt(x,y,w,h),center=sample(base.originX+Math.floor(w/2),base.originY+Math.floor(h/2))
    return {...base,sample,site:center.site,env:center.env,water:center.water}
  }
  return {normal,observed:{...normal,sample,windowAt}}
}
