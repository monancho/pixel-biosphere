import { PlanetModel } from './planet-model.ts'
import { makeAeolian } from './aeolian.ts'
import { floodplainSites } from './floodplain.ts'
import { channelDepth } from './sediment.ts'
import { abioticTerrain } from './abiotic-terrain.ts'
import type { ContinentalAtlas } from './continental.ts'

export const feedbackRuns = [
  {name:'기존 행성', soilFeedback:false, sandFeedback:false},
  {name:'토양 연결', soilFeedback:true, sandFeedback:false},
  {name:'모래 연결', soilFeedback:false, sandFeedback:true},
  {name:'토양·모래 연결', soilFeedback:true, sandFeedback:true},
] as const
export const rainDays=[7,14] as const
export const studyDays=18
export const rainMm=85

function studyCell(a:ContinentalAtlas){
  const t=abioticTerrain(a), sand=makeAeolian(a,t)
  let best=-Infinity,chosen=-1
  for(let i=0;i<a.water.length;i++){
    const j=a.downstream[i]
    if(a.water[i]||j<0||a.marine[j]||!Number.isFinite(a.temperature[i]))continue
    const score=Math.log1p(sand.initialMm[i])*(1-.55*a.rain[i])+
      Math.max(-3,Math.min(1,a.temperature[i]/15))-(a.rivers.active[i]?2:0)
    if(score>best){chosen=i;best=score}
  }
  if(chosen<0)throw Error('이 행성에서 내륙 하류로 이어진 실험 지점을 찾지 못했습니다.')
  return chosen
}
export function* feedbackExperiment(a:ContinentalAtlas){
  if((a.settings.terrainVersion??0)<9)throw Error('이 실험은 PB9 이후의 행성에서 열 수 있습니다.')
  const source=studyCell(a),receiver=a.downstream[source],cells=new Set([source,receiver])
  const valleys=floodplainSites(a)
  const stages:Record<number,number[]>={},throughM3:Record<number,number[]>={}
  const valleyCells=Object.values(valleys),coupledGauges=new Set([...cells,...valleyCells])
  const m3PerModelUnit=4*Math.PI*6371000**2/(a.width*a.height)*.001
  for(const cell of valleyCells){stages[cell]=[];throughM3[cell]=[]}
  const runs=[]
  for(const [index,rule] of feedbackRuns.entries()){
    const m=new PlanetModel(a,rule),rows=[]
    const coupled=rule.soilFeedback&&rule.sandFeedback
    let maxWaterRelative=0,maxSaltRelative=0,maxSolidRelative=0,maxSoilResidualMm=0
    const start=m.inventory()
    for(let day=1;day<=studyDays;day++){
      let sourceWater=0,receiverWater=0
      const passed=new Map<number,number>()
      const rain=day===rainDays[0]||day===rainDays[1]?{cell:source,mm:rainMm}:undefined
      const frame=m.step(false,{wind:{east:13,north:3},precipitationScale:0,rain},{
        cells:coupled?coupledGauges:cells,sample(i,_hour,water){
          if(i===source)sourceWater+=water
          if(i===receiver)receiverWater+=water
          if(coupled)passed.set(i,(passed.get(i)??0)+water)
        },
      })
      const p=m.soilFeedback,w=m.sandFeedback,g=m.state.grains!
      if(coupled)for(const cell of valleyCells){
        stages[cell].push(channelDepth(g,cell,m.state.channel[cell]+m.state.tidalStore[cell]))
        throughM3[cell].push((passed.get(cell)??0)*m3PerModelUnit)
      }
      rows.push({day,sourceMm:sourceWater/m.terrain.area[source],receiverMm:receiverWater/m.terrain.area[receiver],
        soilMm:m.state.soil[source]/m.terrain.area[source],upperMm:p?.upperMm[source]??null,lowerMm:p?.lowerMm[source]??null,
        runoffMm:p?.runoffMm[source]??null,depthM:channelDepth(g,source,m.state.channel[source]+m.state.tidalStore[source]),
        bedM:g.change[source],windBedMm:(w?.windBedChangeM[source]??0)*1000,windVolumeM3:w?.movedM3??0,
        outlet:m.state.route.downstream[source]})
      maxWaterRelative=Math.max(maxWaterRelative,Math.abs(frame.budget.waterResidual)/Math.max(1,start.water))
      maxSaltRelative=Math.max(maxSaltRelative,Math.abs(frame.budget.saltResidual)/Math.max(1,start.salt))
      maxSolidRelative=Math.max(maxSolidRelative,Math.abs(frame.planet!.sedimentResidual)/Math.max(1,start.sediment))
      maxSoilResidualMm=Math.max(maxSoilResidualMm,p?.maxResidualMm??0)
      yield {step:index*studyDays+day,total:feedbackRuns.length*studyDays}
    }
    runs.push({name:rule.name,rows,maxWaterRelative,maxSaltRelative,maxSolidRelative,maxSoilResidualMm})
  }
  return {version:2,source,receiver,rainMm,rainDays,studyDays,runs,stages,throughM3,
    wind:{east:13,north:3},precipitationScale:0}
}
export type FeedbackResult=ReturnType<typeof feedbackExperiment> extends Generator<unknown,infer R,unknown>?R:never
