import {jobId,regionKeys,type BakeJob,type Camera} from './grid.ts'
import type {BakeReply,BakeRequest,BakeResult} from './bake.worker.ts'

export type Demand={job:BakeJob;priority:number}
export type Arrival={id:string;job:BakeJob;result:BakeResult;source:'worker'|'disk'|'demo'}
type Slot={worker?:Worker;busy:boolean}

export function bakePool(
  onArrival:(value:Arrival)=>void,
  onStored:(id:string)=>void,
  onError:(message:string)=>void,
){
  // 한 코어를 메인에 남기고, 코어가 많은 장치에서도 중복된 지형·작업 버퍼를 제한한다.
  const count=Math.min(6,Math.max(1,(navigator.hardwareConcurrency||2)-1))
  const slots:Slot[]=Array.from({length:count},()=>({busy:false}))
  const running=new Set<string>(),retryAfter=new Map<string,number>(),cacheMisses=new Set<string>()
  let desired=new Map<string,Demand>()
  let survey:{seed:string;pending:Map<string,BakeJob>;paused:boolean}|undefined
  let stopped=false

  function readWorker(slot:Slot,job:BakeJob):Promise<BakeResult|undefined>{
    return new Promise((resolve,reject)=>{
      const worker=slot.worker??=new Worker(new URL('./bake.worker.ts',import.meta.url),{type:'module'})
      worker.onmessage=({data}:MessageEvent<BakeReply>)=>{
        if('error' in data)reject(Error(data.error))
        else resolve('result' in data?data.result:undefined)
      }
      worker.onerror=event=>{
        event.preventDefault()
        worker.terminate();slot.worker=undefined
        reject(Error(event.message||'조각 워커를 시작하지 못했습니다.'))
      }
      worker.onmessageerror=()=>reject(Error('조각 워커 응답을 읽지 못했습니다.'))
      worker.postMessage({job} satisfies BakeRequest)
    })
  }

  async function run(slot:Slot,id:string,job:BakeJob){
    slot.busy=true;running.add(id)
    try{
      const result=await readWorker(slot,job)
      if(stopped)return
      if(!result){
        cacheMisses.add(id)
        if(cacheMisses.size>2048)cacheMisses.delete(cacheMisses.keys().next().value!)
        const current=desired.get(id)?.job
        if(current?.cachedOnly)desired.delete(id)
        return
      }
      cacheMisses.delete(id)
      desired.delete(id)
      if(result.region&&survey?.seed===job.key.seed)survey.pending.delete(id)
      if(result.stored)onStored(id)
      onArrival({id,job,result,source:result.source??'worker'})
      retryAfter.delete(id)
    }catch(error){
      retryAfter.set(id,performance.now()+3000)
      if(!stopped)onError(error instanceof Error?error.message:String(error))
    }finally{
      slot.busy=false;running.delete(id)
      pump()
    }
  }

  function pump(){
    if(stopped)return
    const now=performance.now()
    for(const [id,time] of retryAfter)if(time<=now)retryAfter.delete(id)
    const ranked=[...desired].filter(([id,{job}])=>!job.cachedOnly||!cacheMisses.has(id))
      .sort((a,b)=>a[1].priority-b[1].priority)
    for(const [index,slot] of slots.entries()){
      if(slot.busy)continue
      const available=(id:string)=>!running.has(id)&&!retryAfter.has(id)
      // 전체 굽기 중에도 화면 요청에 한 자리를 남긴다.
      const next=ranked.find(([id,{job}])=>available(id)&&(index!==0||count===1||job.region!=='coarse'))
      if(next){void run(slot,next[0],next[1].job);continue}
      if(survey&&!survey.paused&&(index!==0||count===1)){
        for(const [id,job] of survey.pending){
          if(!available(id))continue
          void run(slot,id,job)
          break
        }
      }
    }
  }

  return {
    count,
    survey(seed:string,camera:Camera,paused=false){
      desired.clear()
      const pending=new Map<string,BakeJob>()
      for(const key of regionKeys(seed,camera)){
        const job={kind:'tile',key,region:'coarse'} as const
        pending.set(jobId(job),job)
      }
      survey={seed,pending,paused}
    },
    resumeSurvey(){if(survey){survey.paused=false;pump()}},
    update(demands:Demand[]){
      desired=new Map()
      for(const demand of demands){
        const id=jobId(demand.job),previous=desired.get(id)
        if(previous===undefined||demand.priority<previous.priority)desired.set(id,demand)
      }
      pump()
    },
    dispose(){
      stopped=true
      for(const slot of slots)slot.worker?.terminate()
    },
  }
}
