import { PlanetModel } from './planet-model.ts'
import { reachBed,sectionFootprint } from './bank-profile.ts'
import { channelDepth,hydraulicChange } from './sediment.ts'
import type { ContinentalAtlas } from './continental.ts'

export type ExchangeScenario='storm'|'weather'
export interface ExchangeSample{
  hour:number
  sourceM3s:number
  receiverM3s:number
  sourceStageM:number
  hydraulicBedChangeM:number
  downstreamCell:number
  enteredM3:number
  returnedM3:number
  storedM3:number
  pondM3:number
  saltKg:number
  grainsKg:[number,number,number]
}
export interface ExchangeRun{
  fixed:boolean
  coupled:boolean
  samples:ExchangeSample[]
  maxWaterRelative:number
  maxSaltRelative:number
  maxSolidRelative:number
  maxLocalWaterErrorM3:number
}
export interface ExchangeResult{
  version:1
  site:{source:number;receiver:number}|null
  reason:string
  days:number
  rainDays:number[]
  rainMm:number
  scenario:ExchangeScenario
  runs:ExchangeRun[]
}

// 선정은 첫 시점의 단면, 유역, 하상으로 끝낸다. 실험 뒤 응답이 큰 칸을 다시 고르지 않는다.
function selectValley(m:PlanetModel){
  const a=m.atlas,fp=m.floodplainFeedback!,g=m.state.grains!
  let source=-1,best=-Infinity
  for(let i=0;i<a.water.length;i++){
    const j=a.downstream[i]
    if(j<0||a.downstream[j]<0||fp.bankVolume[i]<=0||fp.bankVolume[j]<=0)continue
    if(g.parent[i]>=0||g.parent[j]>=0)continue
    const {middle}=reachBed(a,i),crest=fp.crestM[i]
    const bank=sectionFootprint(middle,crest),flood=sectionFootprint(middle,crest+.75)
    const terrace=Math.max(0,flood[1]+flood[0]-bank[1]-bank[0])
    const startMm=fp.bankVolume[i]/m.terrain.area[i]
    const fall=Math.max(0,g.curves!.datum[i]-g.curves!.datum[j])
    const slope=fall/m.state.thermal!.length[i]
    // 완만하고 연속된 두 하도 중 포화까지 필요한 강우가 작고 둑 밖 폭이 넓은 곳을 우선한다.
    const score=3*terrace-Math.log1p(startMm)/4-Math.max(0,-a.temperature[i])/16
      -Math.abs(Math.log(Math.max(.00002,slope)/.0008))*.12
    if(score>best){best=score;source=i}
  }
  return source<0?null:{source,receiver:a.downstream[source]}
}

export function* exchangeExperiment(a:ContinentalAtlas,scenario:ExchangeScenario='storm'):Generator<{step:number;total:number},ExchangeResult>{
  if((a.settings.terrainVersion??0)<9)throw Error('양방향 범람 실험에는 PB9 이상 행성이 필요합니다.')
  const days=24,rainDays=scenario==='storm'?[3,12]:[],rainMm=scenario==='storm'?120:0
  const options={soilFeedback:true,sandFeedback:true,floodplainFeedback:true}
  let first:PlanetModel|null=new PlanetModel(a,options)
  const site=selectValley(first)
  const result:ExchangeResult={version:1,site,reason:'',days,rainDays,rainMm,scenario,runs:[]}
  if(!site){
    result.reason='조석이 닿지 않고 두 하도가 이어진 내륙 지점을 찾지 못했습니다.'
    return result
  }
  const {source,receiver}=site,cells=new Set([source,receiver])
  const meanAreaM2=4*Math.PI*6371000**2/(a.width*a.height),m3PerUnit=meanAreaM2/1000
  for(const fixed of [false,true])for(const coupled of [false,true]){
    const m:PlanetModel=first??new PlanetModel(a,options)
    first=null
    const fp=m.floodplainFeedback!,g=m.state.grains!
    fp.exchangeEnabled=coupled;g.fixed=fixed
    const opening=m.inventory(),output:ExchangeRun={
      fixed,coupled,samples:[],maxWaterRelative:0,maxSaltRelative:0,maxSolidRelative:0,maxLocalWaterErrorM3:0,
    }
    for(let day=1;day<=days;day++){
      const upstream=new Float64Array(9),downstream=new Float64Array(9)
      let priorEnter=0,priorReturn=0,priorWater=fp.water[source]
      const rain=rainDays.includes(day)?{cell:source,mm:rainMm}:undefined
      const f=m.step(false,scenario==='storm'?{precipitationScale:0,rain}:undefined,{
        cells,sample(i,hour,flow){(i===source?upstream:downstream)[hour/3]+=flow},
      },hour=>{
        const entered=fp.entered[source]-priorEnter,returned=fp.returned[source]-priorReturn
        const water=fp.water[source],k=3*source
        output.maxLocalWaterErrorM3=Math.max(output.maxLocalWaterErrorM3,Math.abs(water-priorWater-entered+returned)*m3PerUnit)
        output.samples.push({hour:(day-1)*24+hour,sourceM3s:upstream[hour/3]*m3PerUnit/10800,
          receiverM3s:downstream[hour/3]*m3PerUnit/10800,
          sourceStageM:channelDepth(g,source,m.state.channel[source]+m.state.tidalStore[source]),
          hydraulicBedChangeM:hydraulicChange(g,source),downstreamCell:m.state.route.downstream[source],
          enteredM3:entered*m3PerUnit,returnedM3:returned*m3PerUnit,
          storedM3:water*m3PerUnit,pondM3:fp.isolated[source]*m3PerUnit,saltKg:fp.salt[source]*m3PerUnit,
          grainsKg:[fp.mobile[k]*meanAreaM2,fp.mobile[k+1]*meanAreaM2,fp.mobile[k+2]*meanAreaM2]})
        priorEnter=fp.entered[source];priorReturn=fp.returned[source];priorWater=water
      })
      output.maxWaterRelative=Math.max(output.maxWaterRelative,Math.abs(f.budget.waterResidual)/opening.water)
      output.maxSaltRelative=Math.max(output.maxSaltRelative,Math.abs(f.budget.saltResidual)/opening.salt)
      output.maxSolidRelative=Math.max(output.maxSolidRelative,Math.abs(f.planet!.sedimentResidual)/opening.sediment)
      yield {step:result.runs.length*days+day,total:4*days}
    }
    result.runs.push(output)
  }
  return result
}
