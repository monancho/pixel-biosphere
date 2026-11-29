import { bankValue,reachBed,sectionFootprint } from './bank-profile.ts'
import { stageAt,storageLevels,volumeAt,type StorageCurves } from './channel-storage.ts'
import type { ContinentalAtlas } from './continental.ts'
import { hydraulicChange,type SedimentState } from './sediment.ts'
import type { FloodSamples } from './floodplain-observation.ts'

type ChannelWater={channel:Float64Array;salt:Float64Array;suspended:Float64Array}
const levels=storageLevels

export function makeRiverFloodplain(a:ContinentalAtlas,g:SedimentState){
  const n=a.water.length,field=()=>new Float64Array(n),grains=()=>new Float64Array(3*n)
  const p={exchangeEnabled:true,water:field(),isolated:field(),salt:field(),mobile:grains(),
    tagged:null as Float64Array|null,traceFor:null as SedimentState['trace'],
    entered:field(),returned:field(),saltIn:field(),saltOut:field(),grainsIn:grains(),grainsOut:grains(),
    crestM:field(),bankVolume:field(),baseCrestM:field(),retention:field(),referenceChangeM:field(),
    history:null as FloodSamples|null,
    cells:new Int32Array(0),full:g.curves!}
  configureFloodplain(p,a,g)
  return p
}
export type RiverFloodplain=ReturnType<typeof makeRiverFloodplain>

/** 전체 단면에서 제방 안 곡선을 분리한다. 같은 수위의 하도와 범람원 용적 합은 원래 곡선이다. */
export function configureFloodplain(p:RiverFloodplain,a:ContinentalAtlas,g:SedimentState){
  const full=g.curves!,inside:StorageCurves={...full,volumes:full.volumes.slice()},cells:number[]=[]
  p.full=full
  for(let i=0;i<a.water.length;i++){
    const slot=full.slots[i],active=slot>=0&&!a.marine[i]&&a.water[i]!==2&&g.parent[i]<0
    if(!active){
      p.baseCrestM[i]=p.crestM[i]=p.bankVolume[i]=p.retention[i]=0
      if(p.water[i]>0)cells.push(i)
      continue
    }
    const mid=reachBed(a,i).middle
    const shoulder=Math.min(bankValue(mid,-mid.radius,'access'),bankValue(mid,mid.radius,'access'))
    const crest=Math.max(.13,Math.min(.62,shoulder))
    let k=1
    while(levels[k]<crest)k++
    if(crest-levels[k-1]<levels[k]-crest)k--
    if(!p.baseCrestM[i])p.referenceChangeM[i]=hydraulicChange(g,i)
    p.baseCrestM[i]=levels[k]
    const unitWidth=(full.volumes[slot+k]-full.volumes[slot+k-1])/(levels[k]-levels[k-1])
    for(let l=k+1;l<levels.length;l++){
      const rise=levels[l]-levels[l-1],total=full.volumes[slot+l]-full.volumes[slot+l-1]
      inside.volumes[slot+l]=inside.volumes[slot+l-1]+Math.min(total,unitWidth*rise)
    }
    const [narrowL,narrowR]=sectionFootprint(mid,.22),[wideL,wideR]=sectionFootprint(mid,1.2)
    const shoulderGain=Math.max(wideL-narrowL,wideR-narrowR)
    // 넓은 퇴적 단구에서만 배후 저지를 둔다. 용량은 해당 단면 범람 용적의 일부다.
    const swale=Math.max(0,Math.min(1,(shoulderGain-.035)/.10))*Math.max(0,Math.min(1,(a.sediment[i]-.1)/.4))
    const depth=levels[k]+.3
    p.retention[i]=swale*.32*Math.max(0,volumeAt(full,g.area[i],i,depth)-volumeAt(inside,g.area[i],i,depth))
    p.crestM[i]=Math.max(0,levels[k]-(hydraulicChange(g,i)-p.referenceChangeM[i]))
    p.bankVolume[i]=volumeAt(inside,g.area[i],i,p.crestM[i])
    cells.push(i)
  }
  g.curves=inside;p.cells=Int32Array.from(cells)
}

export function beginFloodplainDay(p:RiverFloodplain){
  for(const field of [p.entered,p.returned,p.saltIn,p.saltOut,p.grainsIn,p.grainsOut])field.fill(0)
}

function lateralVolume(p:RiverFloodplain,g:SedimentState,i:number,height:number){
  return Math.max(0,volumeAt(p.full,g.area[i],i,height)-volumeAt(g.curves,g.area[i],i,height))
}

/** 수위가 같아질 때의 분배량. 하상이 쌓이거나 깎여도 범람원의 기준면은 그 자리에 남는다. */
function targetStorage(p:RiverFloodplain,g:SedimentState,i:number,channel:number,shift:number){
  const held=Math.min(p.water[i],p.retention[i])
  if(!p.water[i]&&channel<=p.bankVolume[i])return 0
  const total=channel+p.water[i]
  if(total-held<=p.bankVolume[i])return held
  if(Math.abs(shift)<1e-9){
    const level=stageAt(p.full,g.area[i],i,total)
    return Math.max(held,lateralVolume(p,g,i,level))
  }
  let low=0,high=stageAt(g.curves,g.area[i],i,total-held)
  // 역함수를 원래 두 절점표로 푼다. 하도가 막히면 물은 전부 제방 뒤에 있을 수도 있다.
  for(let k=0;k<25;k++){
    const mid=(low+high)/2
    if(volumeAt(g.curves,g.area[i],i,mid)+Math.max(held,lateralVolume(p,g,i,mid+shift))<total)low=mid
    else high=mid
  }
  return Math.max(held,Math.min(total,total-volumeAt(g.curves,g.area[i],i,(low+high)/2)))
}

function move(p:RiverFloodplain,s:ChannelWater,g:SedimentState,i:number,change:number){
  if(!change)return
  const outward=change>0,src=outward?s.channel:p.water,dst=outward?p.water:s.channel
  const amount=Math.min(Math.abs(change),src[i])
  if(!amount)return
  const fraction=amount/src[i],saltFrom=outward?s.salt:p.salt,saltTo=outward?p.salt:s.salt
  const salt=saltFrom[i]*fraction
  src[i]-=amount;dst[i]+=amount;saltFrom[i]-=salt;saltTo[i]+=salt
  const waterBook=outward?p.entered:p.returned,saltBook=outward?p.saltIn:p.saltOut,grainBook=outward?p.grainsIn:p.grainsOut
  waterBook[i]+=amount;saltBook[i]+=salt
  const from=outward?g.minerals.mobile:p.mobile,to=outward?p.mobile:g.minerals.mobile
  for(let k=3*i;k<3*i+3;k++){
    const mass=from[k]*fraction
    from[k]-=mass;to[k]+=mass;grainBook[k]+=mass
    if(p.tagged&&g.trace){
      const tagFrom=outward?g.trace.stores.mobile:p.tagged,tagTo=outward?p.tagged:g.trace.stores.mobile
      const traced=tagFrom[k]*fraction
      tagFrom[k]-=traced;tagTo[k]+=traced
    }
  }
  s.suspended[i]=g.minerals.mobile[3*i]+g.minerals.mobile[3*i+1]+g.minerals.mobile[3*i+2]
}

/** 3시간 하천 이송·조석을 마친 뒤 측방 교환한다. 고립된 저류수는 다시 연결될 때까지 남는다. */
export function exchangeFloodplain(p:RiverFloodplain,a:ContinentalAtlas,g:SedimentState,s:ChannelWater){
  if(!p.exchangeEnabled)return
  if(p.traceFor!==g.trace){
    p.traceFor=g.trace;p.tagged=g.trace?new Float64Array(p.mobile.length):null
  }
  for(const i of p.cells){
    if(!p.baseCrestM[i]){
      // 바다·호수가 덮은 저지는 그 수체와 합쳐진다. 하도가 떠난 육상의 물은 배후 저지에 남는다.
      if(a.marine[i]||a.water[i]===2||g.parent[i]>=0)move(p,s,g,i,-p.water[i])
      p.isolated[i]=p.water[i]
      continue
    }
    const shift=hydraulicChange(g,i)-p.referenceChangeM[i]
    p.crestM[i]=Math.max(0,p.baseCrestM[i]-shift)
    p.bankVolume[i]=volumeAt(g.curves,g.area[i],i,p.crestM[i])
    const goal=targetStorage(p,g,i,s.channel[i],shift),difference=goal-p.water[i]
    // 국지 평형에 접근하는 완화시간은 월류 4시간, 배수 12시간으로 둔 미보정 가정이다.
    const change=difference*(-Math.expm1(-3/(difference>0?4:12)))
    move(p,s,g,i,change)
    p.isolated[i]=s.channel[i]<=p.bankVolume[i]?Math.min(p.retention[i],p.water[i]):0
  }
}
