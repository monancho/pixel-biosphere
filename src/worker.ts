import { DAYS_PER_SECOND, DAYS_PER_YEAR, SPEEDS } from './core/balance.ts'
import { continentalAtlas } from './core/continental.ts'
import { advance, createWorld } from './core/engine.ts'
import { ReplayArchive } from './core/replay.ts'
import { encodeSnapshot } from './core/snapshot.ts'
import type { World } from './core/types.ts'
import type { ObservationRule } from './core/observation-rule.ts'
import type { Command, Response } from './frame.ts'
import { framePublisher } from './frame.ts'

let world = createWorld()
let archive = new ReplayArchive(world)
let verifiedOrigin = true
let originMismatch = false
const earliestTick = () => originMismatch ? archive.oldestTick : 0
let paused = true, visible = true, timelapse = false, restoring = false
let speed = 1, credit = 0, latestTick = 0, revision = 0
let last = performance.now()
let generation=0
const send = (value:Response) => self.postMessage({...value,generation})
function formation(open:boolean,observationDay?:number,observationRule?:ObservationRule){
  send({type:'formation',atlas:world.settings.terrainVersion?continentalAtlas(world.settings):null,open,observationDay,observationRule})
}
const makeFrame = framePublisher()
function publish(arrived?:number) {
  const packet=makeFrame({world, paused, speed, oldestTick:earliestTick(), latestTick, timelapse, restoring})
  send(arrived===undefined?packet:{...packet,arrived})
}
function cancelReview() {
  revision++
  credit = 0
  timelapse = restoring = false
}
function replaceWorld(next:World, imported:boolean,observationDay?:number,observationRule?:ObservationRule) {
  const nextArchive = new ReplayArchive(next,{origin:imported?'import':'seed'})
  cancelReview()
  world = next
  archive = nextArchive
  verifiedOrigin = !imported
  originMismatch = false
  latestTick = next.tick
  paused = imported || !!next.settings.terrainVersion
  formation(!imported,observationDay,observationRule)
}
async function advanceUntil(state:World, target:number, ticket:number):Promise<boolean> {
  while(state.tick < target) {
    if(ticket !== revision) return false
    const began = performance.now()
    do {advance(state)} while(state.tick < target && performance.now()-began < 12)
    if(state.tick < target) await new Promise(resolve=>setTimeout(resolve,0))
  }
  return ticket===revision
}
async function seek(target:number, playReview:boolean, id?:number) {
  if(!Number.isSafeInteger(target) || target<0 || target>latestTick)return
  if(target<earliestTick()){
    if(restoring||timelapse){cancelReview();publish()}
    send({type:'error',message:'이 파일에서 확인할 수 있는 가장 이른 날은 불러온 시점입니다.'})
    return
  }
  cancelReview()
  const ticket=revision
  let arrived:number|undefined
  paused=true
  restoring=true
  publish()
  try {
    const beforeOrigin = target<archive.oldestTick
    const candidate = beforeOrigin ? archive.fromSeed() : archive.baseAt(target)
    if(!await advanceUntil(candidate,target,ticket))return
    if(beforeOrigin && !verifiedOrigin) {
      // 파일에 적힌 시드로 과거를 복원할 때는 보관 원점의 모든 상태까지 대조한다.
      const proof=structuredClone(candidate)
      if(!await advanceUntil(proof,archive.oldestTick,ticket))return
      if(encodeSnapshot(proof)!==encodeSnapshot(archive.baseAt(archive.oldestTick))){
        originMismatch=true
        throw Error('불러온 파일과 시드의 과거가 달라 이 날짜를 복원할 수 없습니다.')
      }
      verifiedOrigin=true
    }
    world=candidate
    timelapse=playReview
    arrived=id
  } catch(error) {if(ticket===revision)send({type:'error',message:String(error)})}
  finally {if(ticket===revision){restoring=false;last=performance.now();publish(arrived)}}
}
self.onmessage = ({data:command}:MessageEvent<Command>) => {
  try {
    switch(command.type) {
      case 'reset': generation=command.generation;replaceWorld(createWorld(command.settings),false); break
      case 'restore': replaceWorld(command.world,true,command.observationDay,command.observationRule??'pb9'); publish(); send({type:'restored',id:command.id}); return
      case 'speed': if(SPEEDS.some(n=>n===command.speed))speed=command.speed; break
      case 'pause':
        cancelReview()
        if(!command.paused && (world.tick<latestTick || world.singleExtinctionThrough>world.tick || world.mealsAfter>world.tick)){
          if(world.tick<archive.oldestTick)archive=new ReplayArchive(world)
          world.singleExtinctionThrough=archive.fork(world.tick)
          world.mealsAfter=archive.mealsAfter
          latestTick=world.tick
        }
        paused=command.paused
        break
      case 'visibility': visible=command.visible; break
      case 'seek': void seek(command.tick,false,command.id); return
      case 'timelapse':
        if(timelapse||restoring){cancelReview();paused=true;break}
        void seek(Math.max(earliestTick(),latestTick-4*DAYS_PER_YEAR),true)
        return
    }
    last = performance.now()
    publish()
  } catch(error) {send({type:'error',message:String(error),id:command.type==='restore'?command.id:undefined})}
}
setInterval(()=>{
  const now=performance.now()
  if(visible && !paused)credit+=Math.min(250,now-last)*speed*DAYS_PER_SECOND/1000
  last=now
  if(!visible||restoring)return
  if(timelapse) {
    advance(world,Math.min(15,latestTick-world.tick))
    if(world.tick>=latestTick)timelapse=false
    publish()
  }else if(!paused && credit>=1){
    const days=Math.floor(credit)
    advance(world,days)
    archive.capture(world)
    latestTick=world.tick
    credit-=days
    publish()
  }
},100)
formation(true)
publish()
