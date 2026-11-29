import type { Land, Settings, World } from './core/types.ts'
import type { ObservationRule } from './core/observation-rule.ts'
import type { ContinentalAtlas } from './core/continental.ts'
export interface Frame {
  world: World
  paused: boolean
  speed: number
  oldestTick: number
  latestTick: number
  timelapse: boolean
  restoring: boolean
}
export type Command =
  | {type:'reset'; settings:Settings; generation:number} | {type:'speed'; speed:number} | {type:'pause'; paused:boolean}
  | {type:'seek'; tick:number; id?:number} | {type:'restore'; world:World; id:number;observationDay?:number;observationRule?:ObservationRule}
  | {type:'visibility'; visible:boolean} | {type:'timelapse'}
type Status = Omit<Frame, 'world'>
type StaticLand = 'elevation' | 'temperature' | 'rain' | 'water' | 'downstream'
type StepWorld = Omit<World, 'land' | 'settings' | 'history' | 'chronicle'> & {
  land: Omit<Land, StaticLand>
} & Partial<Pick<World, 'history' | 'chronicle'>>
export type FrameMessage =
  | {type:'frame'; mode:'full'; frame:Frame}
  | {type:'frame'; mode:'step'; frame:Status & {world:StepWorld}}
  | {type:'frame'; mode:'status'; frame:Status}
export type Response = (FrameMessage & {arrived?:number}) | {type:'formation'; atlas:ContinentalAtlas|null; open:boolean;observationDay?:number;observationRule?:ObservationRule} | {type:'restored'; id:number} | {type:'error'; message:string; id?:number}

/** 생성·파일 불러오기·되감기는 새 지도 객체를 갖는다. 같은 시드여도 반드시 전체 상태를 보낸다. */
export function framePublisher() {
  let land: Land | undefined, lastTick = -1, lastSingleThrough = -1, lastMealsAfter = -1
  let sample: World['history'][number] | undefined, entry: World['chronicle'][number] | undefined
  return (frame: Frame): FrameMessage => {
    const { world, ...status } = frame
    const newLand = world.land !== land
    if (!newLand && world.tick === lastTick && world.singleExtinctionThrough === lastSingleThrough && world.mealsAfter === lastMealsAfter)
      return {type:'frame',mode:'status',frame:status}
    const nextSample = world.history.at(-1), nextEntry = world.chronicle.at(-1)
    const newHistory = nextSample !== sample, newChronicle = nextEntry !== entry
    land = world.land
    lastTick = world.tick
    lastSingleThrough = world.singleExtinctionThrough
    lastMealsAfter = world.mealsAfter
    sample = nextSample
    entry = nextEntry
    if (newLand) return {type:'frame',mode:'full',frame}
    const { soil, grass, shrub, forest, loss, fire, biome } = land
    const { tick, rngState, nextId, animals, climate, ledger, era, carcasses, routes, singleExtinctionThrough, mealsAfter, meals } = world
    const step: StepWorld = {tick,rngState,nextId,animals,climate,ledger,era,carcasses,routes,singleExtinctionThrough,mealsAfter,meals,
      land:{soil,grass,shrub,forest,loss,fire,biome}}
    if (newHistory) step.history = world.history
    if (newChronicle) step.chronicle = world.chronicle
    return {type:'frame',mode:'step',frame:{...status,world:step}}
  }
}

/** Worker의 수신 순서를 따라 전체 화면 상태를 만든다. 앞서 발행한 프레임의 배열에는 쓰지 않는다. */
export function restoreFrame(previous: Frame | null, message: FrameMessage): Frame {
  if (message.mode === 'full') return message.frame
  if (!previous) throw Error('첫 행성 프레임이 도착하지 않았습니다.')
  if (message.mode === 'status') return {...message.frame, world:previous.world}
  const next = message.frame.world
  return {...message.frame, world:{...previous.world,...next,land:{...previous.world.land,...next.land}}}
}
