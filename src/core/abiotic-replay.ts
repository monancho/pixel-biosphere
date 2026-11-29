import type { ContinentalAtlas } from './continental.ts'
import { AbioticModel,abioticState,type AbioticState,type EnvironmentFrame } from './abiotic.ts'

export class EnvironmentArchive {
  readonly model:AbioticModel
  private checkpoints=new Map<number,AbioticState>()
  private last:EnvironmentFrame|undefined
  private limit:number
  constructor(a:ContinentalAtlas){
    this.model=new AbioticModel(a)
    this.limit=Math.max(2,Math.min(9,Math.floor(1800000/a.water.length)))
  }
  // 날짜 프레임에는 그날의 이동량도 있으므로 체크포인트의 바로 다음 날부터 재계산한다.
  start(day:number){
    if(!Number.isSafeInteger(day)||day<1)throw RangeError('관측일은 1 이상의 정수여야 합니다.')
    if(this.last?.day===day)return this.last
    const s=this.model.state
    let best=s.day<day?s.day:-1
    for(const d of this.checkpoints.keys())if(d<day&&d>best)best=d
    if(best!==s.day){
      this.model.state=best<0?abioticState(this.model.atlas,this.model.terrain):structuredClone(this.checkpoints.get(best)!)
    }
    return undefined
  }
  advance(){
    this.last=this.model.step(this.last)
    const d=this.last.day
    if(d%45===0&&!this.checkpoints.has(d)){
      if(this.checkpoints.size>=this.limit)this.checkpoints.delete(this.checkpoints.keys().next().value!)
      this.checkpoints.set(d,structuredClone(this.model.state))
    }
    return this.last
  }
}

