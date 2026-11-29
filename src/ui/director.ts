import type { Signal, World } from '../core/types.ts'
import type { Atlas } from './atlas.ts'
import { SPECIES, coordinate, dateLabel } from './pixels.ts'

type Scene = { key: string, kind: string, cell: number, witnessTick?: number, caption: string, priority: number, zoom: number }
const shots: Record<string, { text: string, priority: number, zoom: number }> = {
  fire: { text:'산불이 기록된 지점입니다.',priority:6,zoom:3.2 },
  migration: { text:'순록이 계절 이동을 기록한 지점입니다.',priority:4,zoom:4 },
  hunt: { text:'이곳에서 포식 활동이 기록됐습니다.',priority:3,zoom:5.4 },
  birth: { text:'새끼가 태어난 지점입니다.',priority:2,zoom:5.3 },
}
function fromSignal(s: Signal, size: number): Scene | undefined {
  const shot=shots[s.kind]
  if(!shot || s.cell<0 || s.cell>=size || !Number.isFinite(s.amount) || s.amount<=0) return
  const caption=s.kind==='hunt' && s.cause ? s.cause+'에 대한 사냥이 기록된 지점입니다.' : shot.text
  return { key:[s.kind,s.cell,s.species,s.cause,s.tick].join('/'),kind:s.kind,cell:s.cell,witnessTick:s.tick,caption,priority:shot.priority,zoom:shot.zoom }
}

function captionFor(scene: Scene, world: World) {
  const when = scene.kind === 'climate' ? dateLabel(world.tick) + ' 관측 당시 진행 중' :
    scene.witnessTick === undefined ? '첫 목격일 미기록' : dateLabel(scene.witnessTick) + ' 첫 목격'
  return when + ' · ' + coordinate(world, scene.cell) + ' · ' + scene.caption
}
type CensusNotice = { tick: number, records: { species: string, cell: number }[] }

/** 연속한 실측 표본과 그날의 연대기가 함께 확인한 종만 묶는다. */
export function confirmedExtinctions(w: World, since: number): CensusNotice[] {
  const result: CensusNotice[] = []
  for (let i = w.history.length - 1; i >= 1; i--) {
    const sample = w.history[i]
    if (sample.tick <= since) break
    if (sample.tick > w.tick) continue
    const previous = w.history[i - 1]
    const records: CensusNotice['records'] = []
    for (const [index, species] of SPECIES.entries()) {
      if (!(previous.pop[index] > 0 && sample.pop[index] === 0)) continue
      const entry = w.chronicle.find(e => e.kind === 'population' && e.tick === sample.tick &&
        e.title === species + ' 개체 수 멸종')
      if (entry) records.push({ species, cell:entry.cell })
    }
    if (records.length) result.push({tick:sample.tick, records})
  }
  return result.reverse()
}

type Shown = Pick<Scene, 'kind' | 'cell'>

/** 아직 지도에서 관측되는 후보 중 다음 장면을 고른다. 최근 두 장면은 최신 순이다. */
export function selectScene(available: Iterable<Scene>, recent: readonly Shown[], width: number) {
  let candidates = [...available]
  // 산불과 홍수는 드물고 목격 기간이 짧다.
  const urgent = candidates.filter(s => s.priority === 6)
  if (urgent.length) candidates = urgent
  for (const last of recent) {
    const otherKinds = candidates.filter(s => s.kind !== last.kind)
    if (otherKinds.length) candidates = otherKinds
  }
  function nearPrevious(cell: number) {
    return recent.some(last => {
      const dx = Math.abs(cell % width - last.cell % width)
      const dy = Math.abs(Math.floor(cell / width) - Math.floor(last.cell / width))
      return Math.min(dx, width - dx) ** 2 + dy ** 2 <= 9
    })
  }
  let choice: Scene | undefined
  for (const s of candidates) {
    if (!choice || s.priority > choice.priority ||
        (s.priority === choice.priority && nearPrevious(choice.cell) && !nearPrevious(s.cell))) choice = s
  }
  return choice
}

export class Director {
  private readonly atlas: Atlas
  private readonly caption: (text:string, cell?:number)=>void
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  enabled = !this.reduced
  private after = 0
  private holdUntil = 0
  private lastTick = -1
  private lastTerrain: Float32Array | undefined
  private lastTime = 0
  private elapsed = 0
  private tour = false
  private seen = new Set<string>()
  private pending = new Map<string, Scene>()
  private recent: Shown[] = []
  private notices: CensusNotice[] = []
  private nextNoticeTime = 0
  private manualUntil = 0
  constructor(atlas: Atlas, caption:(text:string, cell?:number)=>void) {
    this.atlas=atlas;this.caption=caption;this.reset()
  }
  reset() {
    this.lastTerrain=undefined
    this.elapsed=0;this.lastTime=0;this.lastTick=-1;this.after=16;this.holdUntil=0;this.tour=false
    this.seen.clear();this.pending.clear();this.recent=[]
    this.notices=[];this.nextNoticeTime=0;this.manualUntil=0
    this.caption('지도를 눌러 한 지점의 생태를 살펴보세요.')
  }
  manual() {
    this.atlas.cancelFocus()
    this.suspendTour()
  }
  private suspendTour() {
    this.after=this.elapsed+25;this.tour=false;this.holdUntil=0;this.pending.clear()
    this.manualUntil=this.after;this.notices=[];this.nextNoticeTime=0
    this.caption('')
  }
  toggle() {
    this.atlas.cancelFocus()
    this.enabled=!this.enabled;this.tour=false;this.holdUntil=0;this.pending.clear()
    this.notices=[];this.nextNoticeTime=0;this.manualUntil=0
    this.recent=[];this.after=this.elapsed+1;this.caption(this.enabled?'관측할 움직임을 찾는 중입니다.':'')
  }
  observe(w:World, paused:boolean, tracking:boolean) {
    const now=performance.now()/1000
    // 재생한 관측 시간만 센다. 탭 복귀 직후 긴 공백만큼 장면을 건너뛰지 않는다.
    if(this.lastTime && !paused && !document.hidden)this.elapsed+=Math.min(.5,now-this.lastTime)
    this.lastTime=now
    const replaced=this.lastTerrain!==undefined && this.lastTerrain!==w.land.elevation
    this.lastTerrain=w.land.elevation
    const rewound=w.tick<this.lastTick
    if(replaced || rewound){
      if(this.tour)this.atlas.cancelFocus()
      if(rewound)this.suspendTour()
      else if(this.tour){
        this.tour=false;this.holdUntil=0;this.after=this.elapsed+1;this.caption('')
      }
      // 같은 시드·날짜의 파일이라도 기존 대기 장면과 그 좌표를 물려주지 않는다.
      this.pending.clear();this.seen.clear();this.recent=[];this.notices=[];this.nextNoticeTime=0
    }
    const previousTick=this.lastTick
    this.lastTick=w.tick
    if(!this.enabled || paused || tracking || document.hidden || this.elapsed<this.manualUntil)return
    if (!replaced && previousTick >= 0 && w.tick > previousTick) {
      this.notices.push(...confirmedExtinctions(w, previousTick))
    }
    if (this.notices.length && this.elapsed >= this.nextNoticeTime) {
      const notice = this.notices.shift()!
      const located = notice.records.find(record => record.cell >= 0 && record.cell < w.land.water.length)
      const names = notice.records.map(record => record.species).join('·')
      let place = '위치 미기록'
      if (located) {
        this.atlas.focus(located.cell,4,!this.reduced,850)
        const label = notice.records.length > 1 ? located.species + ' 기록 지점' : '기록 지점'
        place = label + ' ' + coordinate(w,located.cell)
      } else {
        this.atlas.cancelFocus()
      }
      this.caption(dateLabel(notice.tick) + ' 표본에서 멸종 확인 · ' + names + ' · ' + place, located?.cell)
      this.tour=true;this.holdUntil=this.elapsed+9;this.nextNoticeTime=this.holdUntil
      return
    }
    const available:Scene[]=[]
    for(const s of w.ledger.details){
      const scene=fromSignal(s,w.land.water.length)
      if(scene)available.push(scene)
    }
    const climate=w.climate
    if(climate.event && climate.eventCell>=0 && climate.eventCell<w.land.water.length){
      available.push({kind:'climate',key:'기후/'+climate.event+'/'+climate.eventUntil+'/'+climate.eventCell,cell:climate.eventCell,caption:climate.event+' 관측 지점을 비춥니다.',priority:climate.event==='홍수'?6:3,zoom:2.5})
    }
    const active=new Set(available.map(s=>s.key))
    for(const s of available)if(!this.seen.has(s.key))this.pending.set(s.key,s)
    this.seen=active
    for(const key of this.pending.keys())if(!active.has(key))this.pending.delete(key)
    if(this.elapsed<this.after || this.elapsed<this.holdUntil)return
    const next=selectScene(this.pending.values(),this.recent,w.settings.width)
    if(next){
      this.atlas.focus(next.cell,next.zoom,!this.reduced,850)
      this.caption(captionFor(next,w),next.cell);this.tour=true;this.holdUntil=this.elapsed+9
      this.recent=[{kind:next.kind,cell:next.cell},...this.recent.slice(0,1)]
      this.pending.delete(next.key)
    }else if(this.tour){
      this.atlas.home(!this.reduced,850);this.caption('행성 전체를 관측하고 있습니다.');this.tour=false;this.after=this.elapsed+7
    }else if(this.elapsed>this.after+7)this.caption('')
  }
}
