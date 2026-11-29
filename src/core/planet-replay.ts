import { PlanetModel } from './planet-model.ts'
import type { ObservationRule } from './observation-rule.ts'
import type { ContinentalAtlas } from './continental.ts'
import type { EnvironmentFrame } from './abiotic.ts'

export class PlanetArchive {
  readonly model:PlanetModel
  private checkpoints=new Map<number,Pick<PlanetModel,'state'|'soilFeedback'|'sandFeedback'>>()
  private last?:EnvironmentFrame
  private limit:number
  constructor(atlas:ContinentalAtlas,rule:ObservationRule='pb9'){
    this.model=new PlanetModel(atlas,rule==='floodplain-v1'?{soilFeedback:true,sandFeedback:true,floodplainFeedback:true}:{})
    this.limit=Math.max(2,Math.min(6,Math.floor(350000/atlas.water.length)))
  }
  start(day:number){
    if(!Number.isSafeInteger(day)||day<1)throw RangeError('관측일은 1 이상의 정수여야 합니다.')
    if(this.last?.day===day&&this.last.planet?.hours.length)return this.last
    let best=this.model.state.day<day?this.model.state.day:-1
    for(const d of this.checkpoints.keys())if(d<day&&d>best)best=d
    if(best<0)this.model.reset()
    else if(best!==this.model.state.day)Object.assign(this.model,structuredClone(this.checkpoints.get(best)!))
    return undefined
  }
  advance(record=false){
    this.last=this.model.step(record)
    const d=this.last.day
    if(d%45===0&&!this.checkpoints.has(d)){
      if(this.checkpoints.size>=this.limit)this.checkpoints.delete(this.checkpoints.keys().next().value!)
      const {state,soilFeedback,sandFeedback}=this.model
      this.checkpoints.set(d,structuredClone({state,soilFeedback,sandFeedback}))
    }
    return this.last
  }
}

