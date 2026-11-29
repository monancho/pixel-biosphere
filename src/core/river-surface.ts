import type { ContinentalAtlas } from './continental.ts'
import type { EnvironmentFrame } from './abiotic.ts'
import { elevationMeters } from './abiotic-terrain.ts'
import { nodeBed,reachBed } from './bank-profile.ts'
import { rescaleStage } from './channel-storage.ts'
import { hourValue } from './planet-model.ts'
import type { regionPatch } from './region.ts'
import { floodSurface } from './floodplain-surface.ts'
import { reachesShore } from './coastal-profile.ts'

type Patch={waterKind:Uint8Array;height:Float32Array;owner:Int32Array;bank:ReturnType<typeof regionPatch>['bank'];grid?:ReturnType<typeof regionPatch>['grid']}
export function riverWater(a:ContinentalAtlas,f:EnvironmentFrame,hour:number,factor=1,seaHour=hour){
  const planet=f.planet!,sections=planet.sections!,pos=Math.min(8,Math.max(0,hour/3))
  const k=Math.floor(pos),m=Math.min(8,k+1),mix=pos-k
  const flooded=planet.floodplainHours&&factor===1&&seaHour===hour?floodSurface(a,planet.floodplainHours,hour):undefined
  const cached=new Map<number,{depth:number;change:number;level:number}>()
  function node(i:number){
    const saved=cached.get(i);if(saved)return saved
    const depth=sections[k].depth[i]*(1-mix)+sections[m].depth[i]*mix
    const change=sections[k].deposit[i]*(1-mix)+sections[m].deposit[i]*mix
    let level:number,stage:number
    if(a.marine[i]){
      level=hourValue(planet.hours,'tide',i,seaHour);stage=0
    }else if(a.water[i]===2){
      level=elevationMeters(a.elevation[i])+change+depth
      stage=Math.max(0,level-elevationMeters(a.spill[i]))
    }else{
      stage=a.rivers.active[i]&&a.downstream[i]>=0?rescaleStage(reachBed(a,i),depth,factor):depth
      level=(a.rivers.active[i]?nodeBed(a,i).datum:elevationMeters(a.elevation[i]))+change+stage
    }
    const v={depth:stage,change,level};cached.set(i,v);return v
  }
  function cross(i:number,along:number,datum:number){
    const j=a.downstream[i],u=node(i),v=node(j)
    const from=a.water[i]===2?0:u.change,to=a.water[j]===2?0:v.change
    const shift=from+(to-from)*along
    let stage=u.depth+((a.marine[j]?u.depth:v.depth)-u.depth)*along
    if(a.marine[j])stage=Math.max(stage,v.level-datum-shift)
    return {stage,shift}
  }
  function sameWaterbody(i:number,neighbor:number){
    return i>=0&&(i===neighbor||(a.water[i]===2&&a.water[neighbor]===2&&a.outlet[i]===a.outlet[neighbor]&&Math.abs(a.spill[i]-a.spill[neighbor])<1e-6))
  }
  function pixel(p:Patch,j:number,cell:number){
    const b=p.bank!,owner=p.owner[j],neighbor=b.neighbor[j],base=p.waterKind[j]
    let kind=0,bed=elevationMeters(p.height[j]),level=bed,depth=0,marineShare=0,clearanceM=-Infinity
    const near=owner>=0&&Number.isFinite(b.access[j])
    if(near){
      const {stage,shift}=cross(owner,b.along[j],b.datum[j])
      bed=b.datum[j]+shift+b.floor[j];level=b.datum[j]+shift+stage
      const crest=flooded?.crest(owner)??0
      clearanceM=Math.min(stage-Math.max(b.access[j],b.floor[j]),crest?crest-b.access[j]:Infinity)
      if(stage>b.access[j]&&(!crest||b.access[j]<=crest)){depth=Math.max(0,level-bed);kind=3}
    }
    const joins=(a.settings.terrainVersion??0)>=9&&kind===3&&neighbor>=0&&(
      sameWaterbody(owner,neighbor)||sameWaterbody(a.downstream[owner],neighbor)||sameWaterbody(a.rivers.primary[owner],neighbor))
    if(joins){
      // 실제로 이어지는 두 물길이 만날 때 하상과 수면을 함께 잇는다. 닫힌 둑 너머로는 전파하지 않는다.
      const n=node(neighbor),receiverDepth=n.level-(b.waterbed[j]+n.change)
      const t=Math.max(0,Math.min(1,(receiverDepth+.5*depth)/Math.max(.05,2*depth)))
      const share=t*t*(3-2*t)
      level+=(n.level-level)*share
      depth=Math.max(depth,receiverDepth)
      bed=level-depth
      if(a.marine[neighbor])marineShare=share
      if(share>=.5)kind=a.marine[neighbor]?1:2
    }else if(neighbor>=0&&(base===1||base===2||!near||b.access[j]<.03)){
      const n=node(neighbor),floor=b.waterbed[j]+n.change
      const permanent=base===1||base===2
      if(permanent||(reachesShore(a,planet.grains!.tidalConnected,cell,neighbor,b.waterbed[j])&&(!near||floor<bed))){
        const adopt=permanent||!kind||n.level>=level
        // 강물의 수위를 남기면서 인접 호저만 바꾸면 두 기준면의 높이 차이가 가짜 수심이 된다.
        if(adopt||(a.settings.terrainVersion??0)<9){
          bed=floor
          if(adopt){level=n.level;kind=a.marine[neighbor]?1:2}
          if(adopt)clearanceM=level-floor
          depth=Math.max(0,level-bed)
          if(!depth)kind=0
        }
      }
    }
    let flood=0,floodDepth=0,floodStore=0,recentlyWet=0,reservoir=owner
    if(flooded&&p.grid){
      let storage=owner>=0?flooded.at(owner,p.grid,j):undefined
      if(!storage&&owner!==cell&&!flooded.crest(cell)){
        storage=flooded.at(cell,p.grid,j)
        if(storage)reservoir=cell
      }
      if(storage){
        if(!kind)recentlyWet=storage.mark
        if(storage.depth>0){
          floodDepth=storage.depth;floodStore=storage.kind
          if(depth>0){
            // 호수·해수 등의 원래 수주에 실제 범람 재고의 두께만 얹는다. 이미 잠긴 단구 위에 별도 웅덩이를 그리지 않는다.
            depth+=floodDepth;level=bed+depth
          }else{
            if(base!==1&&base!==2)bed=storage.active?b.datum[j]+storage.floor:storage.floor
            depth=floodDepth;level=bed+depth
            if(base===1||base===2)kind=base
            else{kind=3;flood=floodStore}
          }
        }
      }
    }
    return {kind,depth,bed,level,clearanceM,owner:reservoir,flood,floodDepth,floodStore,recentlyWet,marineShare:joins?marineShare:Number(kind===1)}
  }
  function section(i:number,along:number){
    const datum=nodeBed(a,i).datum*(1-along)+nodeBed(a,a.downstream[i]).datum*along
    return {...cross(i,along,datum),datum}
  }
  return {node,pixel,section,cross}
}
