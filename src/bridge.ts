import SimulationWorker from './worker.ts?worker&inline'
import { validateSettings } from './core/balance.ts'
import { loadLocalSnapshot, saveLocalSnapshot } from './storage.ts'
import { readSnapshotFile, encodeSnapshot } from './core/snapshot.ts'
import type { World, Settings } from './core/types.ts'
import type { Frame, Command, Response } from './frame.ts'
import { restoreFrame } from './frame.ts'
import type { ContinentalAtlas } from './core/continental.ts'
import { atlasKey } from './core/continental.ts'
import { lastEnvironmentDay,lastEnvironmentRule } from './environment-date.ts'
import type { ObservationRule } from './core/observation-rule.ts'
export type { Frame } from './frame.ts'

export interface ObservatoryAPI {
  readonly frame: Frame | null
  readonly formation:{atlas:ContinentalAtlas|null; open:boolean;observationDay?:number;observationRule?:ObservationRule}
  subscribe(fn:(frame:Frame, arrived?:number)=>void):()=>void
  setSpeed(speed:number):void
  setPaused(paused:boolean):void
  reset(settings:Settings):void
  seek(tick:number):number
  toggleTimelapse():void
  save():Promise<void>
  load():Promise<void>
  exportFile():Promise<void>
  importFile(file:File):Promise<void>
}
export function connect():ObservatoryAPI {
  const worker = new SimulationWorker()
  let frame: Frame | null = null, nextId=0
  let formation:ObservatoryAPI['formation']={atlas:null,open:false},generation=0
  const listeners = new Set<(value:Frame, arrived?:number)=>void>()
  const pending = new Map<number,{resolve:()=>void;reject:(error:Error)=>void}>()
  let latestSeek:number|undefined
  const send = (command:Command)=>{
    if(command.type==='restore'||command.type==='reset'||command.type==='pause'||command.type==='timelapse'||command.type==='seek')latestSeek=undefined
    const el=document.querySelector<HTMLElement>('#worker-error')
    if(el && command.type!=='visibility')el.hidden=true
    worker.postMessage(command)
  }
  const errorMessage = (message:string)=>{
    const el = document.querySelector<HTMLElement>('#worker-error')
    if(el){el.hidden=false;el.textContent=message}
  }
  worker.addEventListener('error',e=>{
    latestSeek=undefined
    errorMessage('시뮬레이션 오류 · '+e.message)
    for(const task of pending.values())task.reject(Error(e.message))
    pending.clear()
  })
  worker.onmessage = ({data}:MessageEvent<Response & {generation:number}>)=>{
    if(data.generation!==generation&&(data.type==='frame'||data.type==='formation'))return
    if(data.type==='formation'){formation={atlas:data.atlas,open:data.open,observationDay:data.observationDay,observationRule:data.observationRule};return}
    if(data.type==='frame'){
      frame=restoreFrame(frame,data)
      const arrived=data.arrived===latestSeek?latestSeek:undefined
      if(arrived!==undefined)latestSeek=undefined
      for(const fn of listeners)fn(frame,arrived)
    }else if(data.type==='restored'){
      pending.get(data.id)?.resolve()
      pending.delete(data.id)
    }else if(data.id!==undefined){
      pending.get(data.id)?.reject(Error(data.message))
      pending.delete(data.id)
    }else errorMessage(data.message)
  }
  document.addEventListener('visibilitychange',()=>send({type:'visibility',visible:!document.hidden}))
  window.addEventListener('pagehide',event=>{if(!event.persisted)worker.terminate()})
  const current=()=>{if(!frame)throw Error('행성 생성이 끝나면 저장할 수 있습니다.');return frame.world}
  function restore(world:World,observationDay?:number,observationRule:ObservationRule='pb9'):Promise<void>{
    const id=++nextId
    return new Promise((resolve,reject)=>{pending.set(id,{resolve,reject});send({type:'restore',id,world,observationDay,observationRule})})
  }
  return {
    get frame(){return frame},get formation(){return formation},subscribe(fn){listeners.add(fn);return ()=>{listeners.delete(fn)}},
    setSpeed(speed){send({type:'speed',speed})},setPaused(paused){send({type:'pause',paused})},
    reset(settings){const valid=validateSettings(settings);send({type:'reset',settings:valid,generation:++generation})},
    seek(tick){
      const id=++nextId
      send({type:'seek',tick,id})
      latestSeek=id
      return id
    },
    toggleTimelapse(){send({type:'timelapse'})},
    async save(){
      const world=current()
      const key=atlasKey(world.settings)
      try { await saveLocalSnapshot(world,lastEnvironmentDay(key),lastEnvironmentRule(key)) }
      catch (cause) { throw Error('브라우저 보관함에 저장하지 못했습니다. 파일로 내보내기를 이용하세요.', {cause}) }
    },
    async load(){
      latestSeek=undefined
      let saved:World|null,day:number|undefined,rule:ObservationRule|undefined
      try { saved=await loadLocalSnapshot((d,r)=>{day=d;rule=r}) }
      catch (cause) { throw Error('브라우저 보관함의 기록을 읽지 못했습니다. 내보낸 파일은 파일 불러오기로 열 수 있습니다.', {cause}) }
      if(!saved)throw Error('이 브라우저에 저장한 관측이 없습니다.')
      await restore(saved,day,rule)
    },
    async importFile(file){
      latestSeek=undefined;let day:number|undefined,rule:ObservationRule|undefined
      const world=await readSnapshotFile(file,(d,r)=>{day=d;rule=r});await restore(world,day,rule)
    },
    async exportFile(){
      const w=current(),key=atlasKey(w.settings)
      const blob=new Blob([encodeSnapshot(w,lastEnvironmentDay(key),lastEnvironmentRule(key))],{type:'application/json'})
      const url=URL.createObjectURL(blob),link=document.createElement('a')
      link.href=url;link.download='행성-관측-'+w.tick+'일.biosphere.json';link.click()
      setTimeout(()=>URL.revokeObjectURL(url),2000)
    },
  }
}
