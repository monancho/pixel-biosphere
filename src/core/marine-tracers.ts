import type { EnvironmentFrame } from './abiotic.ts'
import { clamp, type AbioticTerrain } from './abiotic-terrain.ts'
import type { ContinentalAtlas } from './continental.ts'
import { waterHeat } from './ocean-column.ts'
import type { PlanetModel } from './planet-model.ts'

/** 1기압 산소 평형 농도(mg O₂/kg). GSW gsw_O2sol_SP_pt, Garcia & Gordon의 수정 계수.
 * https://teos-10.org/pubs/gsw/html/gsw_O2sol_SP_pt.html
 * 입력은 실용염분과 °C. 극단 기온·농축 염수에서는 식 경계의 값을 사용한다. */
export function oxygenEquilibrium(temperature:number, practicalSalinity:number) {
  const t68=clamp(temperature,-2,40)*1.00024
  const t=Math.log((298.15-t68)/(273.15+t68)), s=clamp(practicalSalinity,0,42)
  const pure=5.80871+t*(3.20291+t*(4.17887+t*(5.10006+t*(-.0986643+t*3.80369))))
  const salt=-.00701577+t*(-.00770028+t*(-.0113864-.00951519*t))-.000000275915*s
  return Math.exp(pure+s*salt)*.0319988
}

const riverNitrogen=15 // 하천수 1 kg에 넣는 질산태 N, µmol. 관측 보정 전의 경계 조건.
const salinityScale=35/35.16504 // 모형 소금 g/kg을 표준 조성의 실용염분으로 근사한다.
const tiny=1e-9
type MarineWater=Pick<PlanetModel['state'],'sst'|'channel'|'salt'|'ocean'|'thermal'>

function ledger() {
  return {oxygenMg:0,nitrateUmol:0,airOxygenMg:0,riverOxygenMg:0,riverNitrateUmol:0,
    boundaryOxygenMg:0,boundaryNitrateUmol:0,oxygenResidualMg:0,nitrateResidualUmol:0}
}

export function makeMarineTracers(atlas:ContinentalAtlas,terrain:AbioticTerrain) {
  const n=atlas.water.length, volume=()=>new Float64Array(n), concentration=()=>volume().fill(NaN)
  const state={day:0,surfaceOxygen:concentration(),deepOxygen:concentration(),
    surfaceNitrate:concentration(),deepNitrate:concentration(),surfaceWater:volume(),deepWater:volume(),
    surfaceOxygenDelta:volume(),deepOxygenDelta:volume(),surfaceNitrateDelta:volume(),deepNitrateDelta:volume(),
    budget:ledger()}
  for(let i=0;i<n;i++){
    if(!atlas.marine[i])continue
    const depth=terrain.depth[i], total=terrain.seaVolume[i], share=.24+.46*depth/(depth+90)
    const upper=Math.max(-1.8,atlas.temperature[i])
    const lower=upper+(Math.min(4,upper)-upper)*.82*depth/(depth+180)
    state.deepWater[i]=share*total
    state.surfaceWater[i]=total-state.deepWater[i]
    state.surfaceOxygen[i]=oxygenEquilibrium(upper,35*salinityScale)
    state.deepOxygen[i]=oxygenEquilibrium(lower,35*salinityScale)
    state.surfaceNitrate[i]=state.deepNitrate[i]=0
    state.budget.oxygenMg+=state.surfaceWater[i]*state.surfaceOxygen[i]+state.deepWater[i]*state.deepOxygen[i]
  }
  return state
}

export type MarineTracers=ReturnType<typeof makeMarineTracers>

// 하루 운반량에 대한 네 물기둥 순환. 표층 i→j, 하강, 하층 j→i, 상승.
// 각 면에서 양쪽의 작은 저장량의 6%로 제한해 같은 셀의 모든 유출 합도 재고 이하다.
function circulation(i:number,j:number,speed:number,cover:number,s:MarineTracers) {
  if(i===j||speed===0)return
  const carrier=Math.min(Math.abs(speed)*.34*(1-.8*cover)*s.surfaceWater[i],
    .06*Math.min(s.surfaceWater[i],s.surfaceWater[j],s.deepWater[i],s.deepWater[j]))
  if(carrier<=0)return
  s.surfaceOxygenDelta[i]+=carrier*(s.deepOxygen[i]-s.surfaceOxygen[i])
  s.surfaceOxygenDelta[j]+=carrier*(s.surfaceOxygen[i]-s.surfaceOxygen[j])
  s.deepOxygenDelta[j]+=carrier*(s.surfaceOxygen[j]-s.deepOxygen[j])
  s.deepOxygenDelta[i]+=carrier*(s.deepOxygen[j]-s.deepOxygen[i])
  s.surfaceNitrateDelta[i]+=carrier*(s.deepNitrate[i]-s.surfaceNitrate[i])
  s.surfaceNitrateDelta[j]+=carrier*(s.surfaceNitrate[i]-s.surfaceNitrate[j])
  s.deepNitrateDelta[j]+=carrier*(s.surfaceNitrate[j]-s.deepNitrate[j])
  s.deepNitrateDelta[i]+=carrier*(s.deepNitrate[j]-s.deepNitrate[i])
}

/** PB9 일 마감 물리 필드를 읽는 단방향 연구 모형. 수량은 격자 면적 가중 kg.
 * 표층/하층 산소는 mg/kg, 질산염은 하천에서 유래한 증가분(µmol N/kg)이다.
 * 열·염분·물 저장량, 생물의 생산·소비에는 피드백을 주지 않는다. */
export function stepMarineTracers(s:MarineTracers,a:ContinentalAtlas,t:AbioticTerrain,
  f:EnvironmentFrame,water?:MarineWater) {
  const p=f.planet, sample=p?.oceanHours?.at(-1), hour=p?.hours.at(-1)
  if(!p||(!water?.ocean&&(!sample||!hour)))throw Error('해양 물기둥의 일 마감 상태가 필요합니다.')
  if(f.day!==s.day+1)throw RangeError('해양 추적자는 첫날부터 하루씩 순차 계산합니다.')
  const marine=water?.thermal?.coast.marine??p.routing?.marine??a.marine
  const previous=s.budget, book=ledger()
  s.surfaceOxygenDelta.fill(0);s.deepOxygenDelta.fill(0)
  s.surfaceNitrateDelta.fill(0);s.deepNitrateDelta.fill(0)
  for(let i=0;i<marine.length;i++){
    const oldSurface=s.surfaceWater[i],oldDeep=s.deepWater[i]
    const oldO=oldSurface>0?s.surfaceOxygen[i]*oldSurface:0,oldN=oldSurface>0?s.surfaceNitrate[i]*oldSurface:0
    const oldDeepO=oldDeep>0?s.deepOxygen[i]*oldDeep:0,oldDeepN=oldDeep>0?s.deepNitrate[i]*oldDeep:0
    if(!marine[i]){
      book.boundaryOxygenMg-=oldO+oldDeepO;book.boundaryNitrateUmol-=oldN+oldDeepN
      s.surfaceWater[i]=s.deepWater[i]=0
      s.surfaceOxygen[i]=s.deepOxygen[i]=s.surfaceNitrate[i]=s.deepNitrate[i]=NaN
      continue
    }
    const area=t.area[i], u=water?.channel[i]??sample!.surfaceDepth[i]*1000*area
    const d=water?.ocean?.deepWater[i]??sample!.deepDepth[i]*1000*area
    const upper=u>tiny?u:0, lower=d>tiny?d:0
    const temp=water?.sst[i]??hour!.seaTemp[i], sal=upper&&water?water.salt[i]/upper:f.salinity[i]
    const deepTemp=lower&&water?.ocean?water.ocean.deepHeat[i]/(lower*waterHeat):sample?.deepTemperature[i]??temp
    const deepSal=lower&&water?.ocean?water.ocean.deepSalt[i]/lower:sample?.deepSalinity[i]??sal
    const sat=oxygenEquilibrium(temp,sal*salinityScale)
    // 1일 PB9 유출 합이 이미 하구의 f.flow에 들어 있다. 유입수를 두 번 세지 않는다.
    const river=Math.max(0,f.flow[i])
    const feedO=river?river*oxygenEquilibrium(temp,0):0,feedN=river*riverNitrogen
    book.riverOxygenMg+=feedO;book.riverNitrateUmol+=feedN
    let vol=oldSurface+river, topO=oldO+feedO,topN=oldN+feedN,bottomO=oldDeepO,bottomN=oldDeepN
    // 두 층 사이에 물을 먼저 재분배한다. 부족한 물과 남는 물은 열린 경계 장부에만 적는다.
    if(lower<oldDeep){
      const share=(oldDeep-lower)/oldDeep
      topO+=oldDeepO*share;topN+=oldDeepN*share;vol+=oldDeep-lower
      bottomO-=oldDeepO*share;bottomN-=oldDeepN*share
    }else if(lower>oldDeep){
      const need=lower-oldDeep, move=Math.min(vol,need), portion=vol>0?move/vol:0
      const external=need>move?(need-move)*oxygenEquilibrium(deepTemp,deepSal*salinityScale):0
      bottomO+=topO*portion+external;bottomN+=topN*portion
      topO*=1-portion;topN*=1-portion;vol-=move;book.boundaryOxygenMg+=external
    }
    // 3시간 단위로 일어난 외해·담수·증발의 개별 교환은 재구성할 수 없어 순수량으로 닫는다.
    if(vol>upper){
      const fraction=upper/vol
      book.boundaryOxygenMg-=topO*(1-fraction);book.boundaryNitrateUmol-=topN*(1-fraction)
      topO*=fraction;topN*=fraction
    }else{
      const addition=(upper-vol)*sat
      topO+=addition;book.boundaryOxygenMg+=addition
    }
    if(upper){
      const ice=clamp(f.ice[i],0,1),windSquared=f.east[i]**2+f.north[i]**2
      const tc=clamp(temp,-2,40)
      const schmidt=1920.4+tc*(-135.6+tc*(5.2122+tc*(-.10939+tc*.00093777)))
      // Wanninkhof 2014의 k(Sc), cm/h를 m/day로 변환. 모형 일 마감 바람을 U10 대용으로 쓴다.
      const piston=.06024*windSquared*Math.sqrt(660/schmidt)*(1-ice)
      const exchanged=-Math.expm1(-piston/(upper/(1000*area)))*(sat*upper-topO)
      topO+=exchanged;book.airOxygenMg+=exchanged
      if(lower){
        const stratification=.77*(deepSal-sal)-.20*(deepTemp-temp)
        const dailyMix=1-Math.exp(-8*(.003+.0015*Math.sqrt(windSquared)+.028*Math.max(0,-stratification))/(1+.14*Math.max(0,stratification)))
        const volume=dailyMix*upper*lower/(upper+lower)
        const oxygen=volume*(bottomO/lower-topO/upper),nitrogen=volume*(bottomN/lower-topN/upper)
        topO+=oxygen;bottomO-=oxygen;topN+=nitrogen;bottomN-=nitrogen
      }
    }
    s.surfaceWater[i]=upper;s.deepWater[i]=lower
    s.surfaceOxygen[i]=upper?topO/upper:NaN;s.deepOxygen[i]=lower?bottomO/lower:NaN
    s.surfaceNitrate[i]=upper?topN/upper:NaN;s.deepNitrate[i]=lower?bottomN/lower:NaN
  }
  for(let i=0;i<marine.length;i++){
    if(!s.surfaceWater[i]||!s.deepWater[i])continue
    const e=p.currentEast[i], n=p.currentNorth[i], ice=clamp(f.ice[i],0,1)
    circulation(i,e>=0?t.east[i]:t.west[i],e,ice,s)
    circulation(i,n>=0?t.north[i]:t.south[i],n,ice,s)
  }
  for(let i=0;i<marine.length;i++){
    if(s.surfaceWater[i]){
      s.surfaceOxygen[i]+=s.surfaceOxygenDelta[i]/s.surfaceWater[i]
      s.surfaceNitrate[i]+=s.surfaceNitrateDelta[i]/s.surfaceWater[i]
      book.oxygenMg+=s.surfaceOxygen[i]*s.surfaceWater[i]
      book.nitrateUmol+=s.surfaceNitrate[i]*s.surfaceWater[i]
    }
    if(s.deepWater[i]){
      s.deepOxygen[i]+=s.deepOxygenDelta[i]/s.deepWater[i]
      s.deepNitrate[i]+=s.deepNitrateDelta[i]/s.deepWater[i]
      book.oxygenMg+=s.deepOxygen[i]*s.deepWater[i]
      book.nitrateUmol+=s.deepNitrate[i]*s.deepWater[i]
    }
  }
  book.oxygenResidualMg=book.oxygenMg-previous.oxygenMg-book.airOxygenMg-book.riverOxygenMg-book.boundaryOxygenMg
  book.nitrateResidualUmol=book.nitrateUmol-previous.nitrateUmol-book.riverNitrateUmol-book.boundaryNitrateUmol
  s.day=f.day;s.budget=book
  return s
}
