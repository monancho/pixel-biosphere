import { DAYS_PER_YEAR } from './balance.ts'
import type { ContinentalAtlas } from './continental.ts'
import { PlanetModel } from './planet-model.ts'
import { AnnualRegimes } from './annual-regimes.ts'
import { makeSoilProfile,stepSoilProfile } from './soil-profile.ts'
import { makeAeolian,stepAeolian } from './aeolian.ts'
import { makeMarineTracers,stepMarineTracers } from './marine-tracers.ts'
import { transect } from './abiotic-terrain.ts'

export const metrics={
  wetHours:['물이 덮인 시간','시간','바다·호수·하도의 대표 수심 또는 조석에 의해 잠긴 땅의 수심이 1 cm 이상인 구간. 사면을 통과하는 유출은 제외.'],
  bankHours:['둑을 넘은 시간','시간','활성 하천의 대표 수위가 초기 유출량과 경사에서 구한 대표 둑 높이를 1 cm 이상 넘은 시간. 주변 범람 면적은 별도.'],
  exposed:['최장 연속 노출','시간','대표 수심 1 cm 미만의 최장 연속 구간. 각 연도 안에서 집계.'],
  dryDays:['최장 건조 기간','일','비와 눈을 합한 하루 수량이 1 mm 미만인 최장 연속 기간.'],
  snowDays:['적설일','일','육지와 내륙 호수에서 눈의 물 환산량이 1 mm 이상인 날.'],
  freezeDay:['첫 영하 전환','일차','일 마감 기온이 영상 또는 0°C에서 영하로 처음 바뀐 날.'],
  thawDay:['첫 영상권 전환','일차','일 마감 기온이 영하에서 0°C 이상으로 처음 바뀐 날.'],
  upperWater:['표층 토양수','mm','표층의 액체 물과 얼음을 합한 유효일 평균 수량.'],
  lowerWater:['하층 토양수','mm','깊은 토층의 액체 물과 얼음을 합한 유효일 평균 수량.'],
  frostDepth:['최대 동결 깊이','m','토층 안에서 관측 기간 중 가장 깊이 언 위치.'],
  sandChange:['바람에 의한 모래 증감','mm','해당 기간 시작 대비 순변화. 음수는 침식, 양수는 퇴적.'],
  sandMoved:['풍성 모래 이동량','mm','바람에 빠져나간 누적 모래의 격자 면적당 등가 두께.'],
  surfaceOxygen:['표층 용존산소','mg O₂/kg','해양 유효일 평균. 공기 교환과 층 사이의 혼합을 반영.'],
  deepOxygen:['하층 용존산소','mg O₂/kg','하층이 있는 날의 평균. 생물의 생산·소비는 후속 범위.'],
  surfaceNitrate:['표층 하천 유래 질산염','µmol N/kg','지정한 하천 유입 농도로 운반된 초과 질산태 질소의 유효일 평균.'],
  deepNitrate:['하층 하천 유래 질산염','µmol N/kg','하천에서 유입되고 혼합을 통해 하층에 도달한 질산태 질소의 유효일 평균.'],
  seaIceDays:['바다 얼음 피복일','일','해양에서 일 마감 해빙 피복이 15% 이상인 날.'],
  seaIceOn:['해빙 피복 첫 진입','일차','해빙 피복이 15% 미만에서 15% 이상으로 올라간 첫날. 최초 표본은 전환으로 세지 않습니다.'],
  seaIceOff:['해빙 피복 첫 이탈','일차','해빙 피복이 15% 이상에서 15% 미만으로 떨어진 첫날.'],
} as const
export type Metric=keyof typeof metrics
export const metricKeys=Object.keys(metrics) as Metric[]
export type MonthSample={month:number;wetHours:number;upperMm:number|null;lowerMm:number|null;frostM:number|null;thawM:number|null;oxygen:number|null}
export type RegimeSnapshot={year:number;days:number;fields:Record<Metric,Float32Array>;sites:Record<string,number>;months:Record<number,MonthSample[]>;budgets:Record<string,number>}
const sumNames=['upperWater','lowerWater','surfaceOxygen','deepOxygen','surfaceNitrate','deepNitrate'] as const

export class EnvironmentRegimes {
  readonly model:PlanetModel
  readonly annual:AnnualRegimes
  readonly soil:ReturnType<typeof makeSoilProfile>
  readonly sand:ReturnType<typeof makeAeolian>
  readonly ocean:ReturnType<typeof makeMarineTracers>
  readonly sites:Record<string,number>
  private readonly sums:Record<typeof sumNames[number],Float64Array>
  private readonly valid:Record<typeof sumNames[number],Uint16Array>
  private readonly peakFrost:Float32Array
  private readonly moved:Float64Array
  private readonly sandAtStart:Float64Array
  private readonly bankDays:Uint16Array
  private readonly landDays:Uint16Array
  private months:Record<number,MonthSample[]>={}
  private monthStartWet=new Map<number,number>()
  private budgets:Record<string,number>={}

  constructor(atlas:ContinentalAtlas){
    if((atlas.settings.terrainVersion??0)<9)throw Error('연중 물리 관측은 PB9 이상 행성에서 실행할 수 있습니다.')
    const model=this.model=new PlanetModel(atlas),n=atlas.water.length
    this.annual=new AnnualRegimes(n)
    this.soil=makeSoilProfile(atlas,model.terrain)
    this.ocean=makeMarineTracers(atlas,model.terrain)
    this.sand=makeAeolian(atlas,model.terrain,model.state.grains)
    this.sites=transect(atlas,model.terrain)
    let dry=-1,score=-Infinity
    for(let i=0;i<n;i++){
      if(!atlas.marine[i]&&atlas.water[i]!==2&&!atlas.rivers.active[i]&&this.sand.sandMm[i]>0){
        const rank=(1-atlas.rain[i])*Math.max(0,atlas.temperature[i])+Math.log1p(this.sand.sandMm[i])
        if(rank>score){dry=i;score=rank}
      }
    }
    if(dry>=0)this.sites['건조 사질 지대']=dry
    this.sums=Object.fromEntries(sumNames.map(k=>[k,new Float64Array(n)])) as typeof this.sums
    this.valid=Object.fromEntries(sumNames.map(k=>[k,new Uint16Array(n)])) as typeof this.valid
    this.peakFrost=new Float32Array(n);this.moved=new Float64Array(n)
    this.sandAtStart=this.sand.sandMm.slice();this.bankDays=new Uint16Array(n);this.landDays=new Uint16Array(n)
  }

  step(){
    const {model,annual,soil,sand,ocean}=this,{atlas,terrain,state}=model
    if(state.day%DAYS_PER_YEAR===0){
      annual.startYear();this.sandAtStart.set(sand.sandMm);this.peakFrost.fill(0);this.moved.fill(0);this.bankDays.fill(0)
      for(const k of sumNames){this.sums[k].fill(0);this.valid[k].fill(0)}
      this.landDays.fill(0)
      this.months={};this.monthStartWet.clear()
      this.budgets={water:0,salt:0,sediment:0,soilMm:0,oxygenMg:0,nitrateUmol:0}
    }
    // 눈·얼음 마감 표본은 그 뒤에 일어나는 해안선 이동 전의 지표 종류에 속한다.
    const observedMarine=state.thermal!.coast.marine.slice(),observedRoute=state.route
    const frame=model.step(false,undefined,undefined,()=>annual.observeInterval(model))
    const marine=state.thermal!.coast.marine,route={...state.route,marine}
    frame.planet!.routing=route
    annual.closeDay(frame,observedMarine)
    stepSoilProfile(soil,atlas,terrain,frame,route)
    stepAeolian(sand,atlas,terrain,frame,state)
    stepMarineTracers(ocean,atlas,terrain,frame,state)
    const sources={upperWater:soil.upperMm,lowerWater:soil.lowerMm,surfaceOxygen:ocean.surfaceOxygen,
      deepOxygen:ocean.deepOxygen,surfaceNitrate:ocean.surfaceNitrate,deepNitrate:ocean.deepNitrate}
    for(const k of sumNames){
      const data=sources[k],sum=this.sums[k],valid=this.valid[k],land=k==='upperWater'||k==='lowerWater'
      for(let i=0;i<data.length;i++)if((land?!!soil.active[i]:!!marine[i])&&Number.isFinite(data[i])){sum[i]+=data[i];valid[i]++}
    }
    for(let i=0;i<marine.length;i++){
      if(!observedMarine[i])this.landDays[i]++
      if(soil.active[i])this.peakFrost[i]=Math.max(this.peakFrost[i],soil.frostDepthM[i])
      if(!observedMarine[i]&&observedRoute.water[i]!==2&&observedRoute.rivers.active[i])this.bankDays[i]++
      this.moved[i]+=sand.movedMm[i]
    }
    const b=this.budgets
    b.water=Math.max(b.water,Math.abs(frame.budget.waterResidual))
    b.salt=Math.max(b.salt,Math.abs(frame.budget.saltResidual))
    b.sediment=Math.max(b.sediment,Math.abs(frame.planet!.sedimentResidual))
    b.soilMm=Math.max(b.soilMm,soil.maxResidualMm)
    b.oxygenMg=Math.max(b.oxygenMg,Math.abs(ocean.budget.oxygenResidualMg))
    b.nitrateUmol=Math.max(b.nitrateUmol,Math.abs(ocean.budget.nitrateResidualUmol))
    if(annual.days%30===0){
      for(const i of new Set(Object.values(this.sites))){
        const wet=annual.wetHours[i],had=this.monthStartWet.get(i)??0,land=!!soil.active[i]
        this.monthStartWet.set(i,wet)
        const history=this.months[i]??=[]
        history.push({month:annual.days/30,wetHours:wet-had,upperMm:land?soil.upperMm[i]:null,lowerMm:land?soil.lowerMm[i]:null,
          frostM:land?soil.frostDepthM[i]:null,thawM:land?soil.thawedDepthM[i]:null,oxygen:Number.isFinite(ocean.surfaceOxygen[i])?ocean.surfaceOxygen[i]:null})
      }
    }
  }

  snapshot():RegimeSnapshot{
    const {annual:a,model,sand}=this,n=model.atlas.water.length
    const fields={} as Record<Metric,Float32Array>
    for(const k of sumNames)fields[k]=Float32Array.from(this.sums[k],(v,i)=>this.valid[k][i]?v/this.valid[k][i]:NaN)
    fields.wetHours=Float32Array.from(a.wetHours);fields.exposed=Float32Array.from(a.longestExposedHours)
    fields.bankHours=Float32Array.from(a.bankHours,(v,i)=>this.bankDays[i]||v?v:NaN)
    fields.snowDays=Float32Array.from(a.snowDays,(v,i)=>this.landDays[i]?v:NaN)
    fields.dryDays=Float32Array.from(a.longestDryDays)
    fields.freezeDay=Float32Array.from(a.freezeDay,v=>v||NaN);fields.thawDay=Float32Array.from(a.thawDay,v=>v||NaN)
    fields.frostDepth=Float32Array.from(this.peakFrost,(v,i)=>this.valid.upperWater[i]?v:NaN)
    fields.sandChange=Float32Array.from(sand.sandMm,(v,i)=>this.valid.upperWater[i]||v!==this.sandAtStart[i]?v-this.sandAtStart[i]:NaN)
    fields.sandMoved=Float32Array.from(this.moved,(v,i)=>this.valid.upperWater[i]||v>0?v:NaN)
    fields.seaIceDays=Float32Array.from(a.seaIceDays,(v,i)=>a.seaDays[i]?v:NaN)
    fields.seaIceOn=Float32Array.from(a.seaIceOn,v=>v||NaN)
    fields.seaIceOff=Float32Array.from(a.seaIceOff,v=>v||NaN)
    let net=0,gross=0
    for(let i=0;i<n;i++){
      net+=(sand.sandMm[i]-this.sandAtStart[i])*.001*sand.areaM2[i]
      gross+=this.moved[i]*.001*sand.areaM2[i]
    }
    return {year:Math.ceil(model.state.day/DAYS_PER_YEAR),days:a.days,fields,sites:{...this.sites},months:structuredClone(this.months),
      budgets:{...this.budgets,sandNetM3:net,sandMovedM3:gross}}
  }
}
