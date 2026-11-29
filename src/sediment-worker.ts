import { floodExperiment,type FloodResult,type FloodBasin } from './core/flood-experiment.ts'
import { catchmentSites } from './core/catchment-sites.ts'
import { annualSection,type AnnualSection } from './core/annual-sections.ts'
import { PlanetModel } from './core/planet-model.ts'
import type { ContinentalAtlas } from './core/continental.ts'

export type StudyMessage={type:'flood';result:FloodResult}|{type:'annual';result:AnnualSection[]}|{type:'progress';day:number;total:number}|{type:'error';message:string}
const send=(value:StudyMessage)=>self.postMessage(value)
self.onmessage=({data}:{data:{mode:'flood'|'annual';atlas:ContinentalAtlas;basin?:FloodBasin}})=>{
  try{
    if(data.mode==='flood'){
      const experiment=floodExperiment(data.atlas,data.basin)
      for(let step=experiment.next();;step=experiment.next()){
        if(step.done){send({type:'flood',result:step.value});return}
        if(step.value.day%3===0)send({type:'progress',...step.value})
      }
    }
    const sites=catchmentSites(data.atlas)
    if(!sites)throw Error('바다로 이어지는 관측 유역이 없습니다.')
    const model=new PlanetModel(data.atlas),marks:AnnualSection[]=[]
    for(let day=1;day<=3600;day++){
      const frame=model.step()
      if(day===360||day===3600)marks.push(annualSection(model,frame,sites))
      if(day%12===0)send({type:'progress',day,total:3600})
    }
    send({type:'annual',result:marks})
  }catch(error){send({type:'error',message:String(error)})}
}
