import { nodeBed,reachBed,sectionArea,type ReachBed } from './bank-profile.ts'
import type { ContinentalAtlas } from './continental.ts'

export const storageLevels=[0,.003,.008,.015,.025,.04,.06,.09,.13,.18,.25,.34,.46,.62,.84,1.15,1.6,2.25,3.2,4.6,6.6,10,16,32,64,128,512] as const
const levels=storageLevels
const unitCurves=new WeakMap<ReachBed,Float64Array>()
function capacity(b:ReachBed){
  const old=unitCurves.get(b);if(old)return old
  const {start,middle,end}=b,refWidth=(start.radius+4*middle.radius+end.radius)/3
  const result=Float64Array.from(levels,z=>(sectionArea(start,z)+4*sectionArea(middle,z)+sectionArea(end,z))*1000/(6*refWidth))
  unitCurves.set(b,result);return result
}
export function rescaleStage(b:ReachBed,stage:number,factor:number){
  if(factor===1||stage<=0)return Math.max(0,stage)
  const curve=capacity(b)
  return interpolate(curve,0,levels,0,factor*interpolate(levels,0,curve,0,stage))
}
/** 각 구간의 시작·중간·끝 단면적을 적분한 수위–저류량 곡선. PB6의 면적 가중 mm 단위를 쓴다. */
export function channelStorage(a:ContinentalAtlas,area:Float64Array){
  const slots=new Int32Array(area.length).fill(-1),volumes:number[]=[],datum=Float64Array.from(a.elevation,z=>z*(z<0?5500:4800))
  for(let i=0;i<area.length;i++){
    if(!a.rivers.active[i]||a.water[i]===1||a.water[i]===2||a.downstream[i]<0)continue
    datum[i]=nodeBed(a,i).datum;slots[i]=volumes.length
    for(const unit of capacity(reachBed(a,i)))volumes.push(unit*area[i])
  }
  return {slots,datum,volumes:Float64Array.from(volumes)}
}
export type StorageCurves=ReturnType<typeof channelStorage>
function interpolate(values:ArrayLike<number>,base:number,answers:ArrayLike<number>,offset:number,input:number){
  if(input<=0)return 0
  let lo=0,hi=levels.length-1
  while(hi-lo>1){const mid=(lo+hi)>>1;if(values[base+mid]<=input)lo=mid;else hi=mid}
  const frac=(input-values[base+lo])/(values[base+hi]-values[base+lo])
  return answers[offset+lo]+frac*(answers[offset+hi]-answers[offset+lo])
}
export function volumeAt(curves:StorageCurves|undefined,area:number,i:number,stage:number){
  const slot=curves?.slots[i]??-1
  return slot<0?Math.max(0,stage)*area*1000:interpolate(levels,0,curves!.volumes,slot,stage)
}
export function stageAt(curves:StorageCurves|undefined,area:number,i:number,volume:number){
  const slot=curves?.slots[i]??-1
  return slot<0?volume/(area*1000):interpolate(curves!.volumes,slot,levels,0,volume)
}
export function lakeSillVolume(area:number,floor:number,sill:number){
  return Math.max(0,sill-floor)*area*1000
}
