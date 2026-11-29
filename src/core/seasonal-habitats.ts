import type { EnvironmentFrame } from './abiotic.ts'
import { clamp,elevationMeters,type AbioticTerrain } from './abiotic-terrain.ts'
import type { AlpineSnow } from './alpine-snow.ts'
import { DAYS_PER_YEAR } from './balance.ts'
import type { ContinentalAtlas } from './continental.ts'
import { surfaceCover } from './habitat-surface.ts'
import { channelDepth,type SedimentState } from './sediment.ts'

const quarter=DAYS_PER_YEAR/4
const unit=(value:number)=>clamp(value,0,1)
function season(size:number,startDay:number){
  const count=()=>new Uint16Array(size)
  return {startDay,endDay:startDay,coastDays:count(),wetIntervals:count(),salinitySum:new Float64Array(size),moistureSum:new Float32Array(size),
    alpineDays:count(),equatorFree:count(),poleFree:count(),equatorGrowing:count(),poleGrowing:count()}
}
type Season=ReturnType<typeof season>
export type HabitatHistory=Season[]

/** 진행 중인 90일과 직전 세 구간. 첫해와 구간 경계에서도 실제 관측 분모를 보존한다. */
export function beginHabitatDay(history:HabitatHistory,size:number,day:number){
  if(!history.length||(day-1)%quarter===0){
    if(history.length===4)history.shift()
    history.push(season(size,day))
  }
  const current=history[history.length-1]
  current.endDay=day
  return current
}

type TidalWater={tidalStore:Float64Array;tidalSalt:Float64Array;channel:Float64Array;salt:Float64Array}
/** 3시간 마감마다 한 번. 하천에서는 둑 위 침수만 세며 비어 있는 물의 염분은 평균에서 뺀다. */
export function recordCoastalInterval(history:Season,a:ContinentalAtlas,g:SedimentState,s:TidalWater){
  for(const i of g.tidalCells){
    const tidal=s.tidalStore[i]
    if(a.marine[i]||a.water[i]===2||tidal<=1e-8)continue
    const river=!!a.rivers.active[i]
    const volume=river?tidal+s.channel[i]:tidal
    if(channelDepth(g,i,volume)<(river?g.bank[i]:0)+.01)continue
    history.wetIntervals[i]++
    history.salinitySum[i]+=(s.tidalSalt[i]+(river?s.salt[i]:0))/volume
  }
}

export function recordHabitatDay(history:Season,a:ContinentalAtlas,t:AbioticTerrain,
  g:SedimentState,alpine:AlpineSnow,i:number,soilPercent:number,skinC:number){
  if(a.marine[i]||a.water[i]===2)return
  if(g.parent[i]>=0||a.marine[t.east[i]]||a.marine[t.west[i]]||a.marine[t.north[i]]||a.marine[t.south[i]]){
    history.coastDays[i]++
    history.moistureSum[i]+=soilPercent
  }
  if(t.elevation[i]<1300||alpine.offsetM[i]<=0)return
  history.alpineDays[i]++
  const k=i*4+2
  // 고지 두 사면에서 일 마감 SWE 1mm 미만인 날과, 그중 지표가 5°C 이상인 날.
  if(alpine.mass[k]<1){
    history.equatorFree[i]++
    if(skinC+alpine.temperatureOffset[k]>=5)history.equatorGrowing[i]++
  }
  if(alpine.mass[k+1]<1){
    history.poleFree[i]++
    if(skinC+alpine.temperatureOffset[k+1]>=5)history.poleGrowing[i]++
  }
}

/** 프레임이 다음 날의 누적 배열을 가리키지 않게 복제하고 구간별 장부는 모형에만 남긴다. */
export function observeHabitatHistory(history:HabitatHistory){
  const first=history[0],result=season(first.coastDays.length,first.startDay)
  result.endDay=history[history.length-1].endDay
  for(const key of ['coastDays','wetIntervals','salinitySum','moistureSum','alpineDays','equatorFree','poleFree','equatorGrowing','poleGrowing'] as const){
    const out=result[key]
    for(const entry of history){
      const from=entry[key]
      for(let i=0;i<out.length;i++)out[i]+=from[i]
    }
  }
  return result
}

/** 모형 안에서 비교할 환경 지수. 종별 정착 확률과 구분하며 같은 단위의 관측끼리만 정규화한다. */
export function seasonalHabitatAt(a:ContinentalAtlas,frame:EnvironmentFrame,i:number){
  const p=frame.planet,h=p?.seasonalHabitats
  if(!p||!h)return null
  const days=h.endDay-h.startDay+1
  const land=surfaceCover(a).representative[i]===0&&!(p.routing?.marine??a.marine)[i]&&(p.routing?.water??a.water)[i]!==2
  const coastDays=h.coastDays[i],alpineDays=h.alpineDays[i]
  let coast=null
  if(land&&coastDays){
    const samples=coastDays*8,wet=h.wetIntervals[i],flooded=wet/samples
    const wetSalinity=wet?h.salinitySum[i]/wet:null,soilPercent=h.moistureSum[i]/coastDays
    let marsh:number|null=null,dune:number|null=null
    const bed=p.grains?.thickness,k=i*3
    if(bed){
      const total=bed[k]+bed[k+1]+bed[k+2]
      if(total>0){
        const sand=bed[k+1]/total,mud=bed[k+2]/total
        const height=elevationMeters(a.elevation[i])+p.bedChange[i]
        // 염습지는 염수 노출과 배수가 번갈아 있는 세립지를, 사구 식생은 낮은 해안의 배수되는 모래를 높게 본다.
        marsh=4*flooded*(1-flooded)*unit((wetSalinity??0)/10)*mud
        dune=(1-flooded)**4*sand*unit(1-soilPercent/100)*unit(1-Math.max(0,height-15)/30)
      }
    }
    coast={samples,wetHours:wet*3,wetSalinity,marsh,dune,soilPercent}
  }
  const alpine=land&&alpineDays?{samples:alpineDays,equatorFreeDays:h.equatorFree[i],poleFreeDays:h.poleFree[i],
    equator:h.equatorGrowing[i]/alpineDays,pole:h.poleGrowing[i]/alpineDays}:null
  return {days,startDay:h.startDay,endDay:h.endDay,coast,alpine}
}
