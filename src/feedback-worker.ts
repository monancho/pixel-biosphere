import { continentalAtlas } from './core/continental.ts'
import { feedbackExperiment,type FeedbackResult } from './core/feedback-experiment.ts'
import type { Settings } from './core/types.ts'

export type FeedbackReply={step:number,total:number}|{result:FeedbackResult}|{error:string}
self.onmessage=(event:MessageEvent<Settings>)=>{
  try {
    const work=feedbackExperiment(continentalAtlas(event.data))
    let part=work.next()
    while(!part.done){
      if(part.value.step%3===0)self.postMessage(part.value)
      part=work.next()
    }
    self.postMessage({result:part.value})
  }catch(e){self.postMessage({error:e instanceof Error?e.message:String(e)})}
}
