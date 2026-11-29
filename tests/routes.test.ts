import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULTS, STORY } from '../src/core/balance.ts'
import { advance, createWorld } from '../src/core/engine.ts'
import { recordHistory } from '../src/core/chronicle.ts'
import { finishRouteSeason, recordPassage, routeGates, routeLines } from '../src/core/routes.ts'
import { decodeSnapshot, encodeSnapshot } from '../src/core/snapshot.ts'
import type { World } from '../src/core/types.ts'

const world = () => createWorld({...DEFAULTS, width: 65, height: 33})
function passages(w: World, start: number, x: number, n = 8, animals = 3, dates = 3) {
  // 33행에서 20→21행의 셀 중심이 남위 22.5°를 넘는다.
  const {width} = w.settings
  for (let i=0; i<n; i++) {
    w.tick = start + Math.floor(i * dates / n)
    recordPassage(w, 1 + i % animals, 20 * width + x, 21 * width + x)
  }
}
function close(w: World, day: number) {
  w.tick = day
  return finishRouteSeason(w)
}

test('경도 구간이 바뀐 같은 계절·위도·방향에서 실제 첫 날짜와 셀을 보존한다', () => {
  const w=world()
  passages(w,90,38)
  assert.deepEqual(close(w,178),[])
  assert.deepEqual(close(w,179),[])
  passages(w,450,34,12)
  const [story]=close(w,539)
  assert.equal(story.tick,539)
  assert.equal(story.witnessTick,450)
  assert.equal(story.cell,21*65+34)
  assert.match(story.text,/남위 22.5°.*동경 22.5~45°에서 8회 중 8회.*동경 0~22.5°에서 12회 중 12회/)
  assert.deepEqual(w.routes.current,[])
})

test('같은 통로, 다른 계절·방향, 동률, 부족한 횟수·개체·날짜에서는 변화를 보고하지 않는다', () => {
  for(const variant of ['유지','다른 계절','반대 방향','동률','적은 횟수','한 개체','하루','비율 미달','미관측 계절']){
    const w=world()
    passages(w,90,38);close(w,179)
    if(variant==='미관측 계절')close(w,539)
    const start=variant==='다른 계절'?540:variant==='미관측 계절'?810:450
    if(variant==='반대 방향'){
      for(let i=0;i<8;i++){w.tick=start+i;recordPassage(w,1+i%3,21*65+34,20*65+34)}
    } else {
      passages(w,start,variant==='유지'?38:34,variant==='적은 횟수'?7:8,variant==='한 개체'?1:3,variant==='하루'?1:3)
      if(variant==='동률')passages(w,start+4,38,8)
      if(variant==='비율 미달'){passages(w,start+4,38,7);passages(w,start+8,45,3)}
    }
    assert.deepEqual(close(w,start+89),[],variant)
  }
})

test('기존 솔바람 899일의 실제 통로는 저장·복원과 묶음 재생에서도 일치한다', () => {
  const w=createWorld({...DEFAULTS,neighborRule:1})
  let resumed=structuredClone(w)
  for(const day of [809,810,898,899,900]){
    advance(w,day-w.tick); advance(resumed,day-resumed.tick)
    const encoded=encodeSnapshot(w)
    assert.equal(encodeSnapshot(resumed),encoded)
    resumed=decodeSnapshot(encoded)
    const entry=w.chronicle.find(e=>e.kind==='migration-route')
    if(day<899)assert.equal(entry,undefined)
    else{
      assert.equal(entry?.tick,899)
      assert.equal(entry?.witnessTick,810)
      assert.equal(entry?.cell,20617)
      assert.match(entry!.text,/8회 중 8회.*37회 중 37회/)
    }
    assert.ok(w.chronicle.every((e,i,all)=>!i||e.tick>=all[i-1].tick))
  }
})

test('통로 저장에는 계절과 문턱에 따른 상한이 있고 잘못된 위치와 날짜를 거부한다', () => {
  const w=world()
  const max=Number.MAX_SAFE_INTEGER
  const passage={count:90*8192,dates:[87,88,89],cell:131071,ids:[max-3,max-2,max-1]}
  const summary={leader:15,counts:Array(STORY.routeColumns).fill(90*8192)}
  const maximal={start:max,current:Array(routeGates).fill(passage),previous:Array.from({length:4},()=>Array(routeLines).fill(summary)),closedAt:max}
  assert.ok(Buffer.byteLength(JSON.stringify(maximal))+10 < 32*1024)
  passages(w,90,38)
  const data=JSON.parse(encodeSnapshot(w))
  const slot=data.state.routes.current.find((p: unknown)=>p)
  slot.cell=0
  assert.throws(()=>decodeSnapshot(JSON.stringify(data)),/통과 구간/)
  slot.cell=21*65+38; slot.dates=[1,1]
  assert.throws(()=>decodeSnapshot(JSON.stringify(data)),/통과 날짜/)
})

test('0일과 관측을 뒤늦게 시작한 저장본에 완료할 수 없던 지난 계절을 넣으면 거부한다', () => {
  const w=world(), counts=Array(16).fill(0)
  counts[0]=8
  const imported=(day:number, start:number, season:number)=>{
    const file=JSON.parse(encodeSnapshot(w))
    file.state.tick=day; file.state.routes.start=start
    file.state.routes.previous[season]=[{leader:0,counts}]
    return ()=>decodeSnapshot(JSON.stringify(file))
  }
  for(const [day,start,season] of [[0,0,0],[88,0,0],[89,0,1],[179,90,0],[268,180,2],[269,180,0]])
    assert.throws(imported(day,start,season),/완료되지 않은 지난 계절/)
  for(const [day,start,season] of [[89,0,0],[179,90,1],[269,180,2],[449,180,0]])
    assert.doesNotThrow(imported(day,start,season))
  w.routes.previous[0]=Array(10).fill(null)
  w.routes.previous[0][9]={leader:0,counts}
  passages(w,1,38)
  assert.deepEqual(close(w,89),[])
})

test('계절 마감일의 진행 중 장부와 실제 이동 한 칸으로 닿을 수 없는 도착 셀을 거부한다', () => {
  const w=createWorld(), raw=JSON.parse(encodeSnapshot(w)), routes=raw.state.routes
  const southSlot=16
  routes.current=Array(southSlot+1).fill(null)
  const sample={count:8,dates:[87,88],cell:16*256,ids:[1,2,3]}
  routes.current[southSlot]=sample
  raw.state.tick=88
  const load=()=>decodeSnapshot(JSON.stringify(raw))
  assert.doesNotThrow(load)
  sample.cell=31*256;assert.throws(load,/통과 구간/)
  sample.cell=16*256;raw.state.tick=89;sample.dates.push(89)
  assert.throws(load,/이번 계절 통로 관측 기간/)
  raw.state.tick=2;sample.dates=[0,1,2];assert.throws(load,/통과 날짜/)
  raw.state.tick=90;sample.dates=[0];assert.doesNotThrow(load)
  routes.current[0]={...sample,cell:15*256};assert.doesNotThrow(load)
  routes.current[0].cell=0;assert.throws(load,/통과 구간/)
})

test('같은 마감일을 다시 처리하거나 마감일이 없던 저장본을 재개해도 계절 장부와 사건을 보존한다', () => {
  const w=world()
  passages(w,1,38)
  w.tick=89
  recordHistory(w)
  const first=encodeSnapshot(w)
  assert.ok(w.routes.previous[0].some(g=>g?.counts.includes(8)))
  recordHistory(w);assert.equal(encodeSnapshot(w),first)
  const old=JSON.parse(first)
  delete old.state.routes.closedAt
  const restored=decodeSnapshot(JSON.stringify(old))
  recordHistory(restored);assert.equal(encodeSnapshot(restored),first)

  const modern=createWorld({...DEFAULTS,neighborRule:1})
  advance(modern,899)
  const source=encodeSnapshot(modern)
  recordHistory(modern);assert.equal(encodeSnapshot(modern),source)
  const file=JSON.parse(source), entry=file.state.chronicle.find((e:{kind:string})=>e.kind==='migration-route')
  const load=()=>decodeSnapshot(JSON.stringify(file))
  entry.witnessTick=809;assert.throws(load,/첫 통과일/)
  entry.witnessTick=900;assert.throws(load,/첫 통과일/)
  entry.witnessTick=810;entry.cell=83*256+137;assert.throws(load,/첫 통과 경계/)
  entry.cell=20617;entry.tick=179;entry.witnessTick=90;assert.throws(load,/전년도 관측 기간/)
})
