import { continentalAtlas } from './core/continental.ts'
import { EnvironmentRegimes,type RegimeSnapshot } from './core/environment-regimes.ts'
import type { Settings } from './core/types.ts'
export type RegimeReply={progress:number}|{checkpoint:RegimeSnapshot}|{result:RegimeSnapshot}|{error:string}
self.onmessage=(event:MessageEvent<{settings:Settings;target:number}>)=>{
  try{
    const {settings,target}=event.data
    if(![30,360,720].includes(target))throw Error('관측 기간을 확인해 주세요.')
    const study=new EnvironmentRegimes(continentalAtlas(settings))
    for(let day=1;day<=target;day++){
      study.step()
      if(day===360&&target===720){
        const checkpoint=study.snapshot()
        self.postMessage({checkpoint},{transfer:Object.values(checkpoint.fields).map(a=>a.buffer)})
      }
      if(day===1||day%10===0)self.postMessage({progress:day})
    }
    const result=study.snapshot()
    self.postMessage({result},{transfer:Object.values(result.fields).map(a=>a.buffer)})
  }catch(e){self.postMessage({error:e instanceof Error?e.message:String(e)})}
}
