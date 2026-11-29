import assert from 'node:assert/strict'
import test from 'node:test'
import { frameBuffers } from '../src/core/abiotic.ts'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { tagErosion } from '../src/core/sediment.ts'
import { makeWindBedFeedback, advanceWindBed } from '../src/core/wind-bed-feedback.ts'

const atlas = continentalAtlas({ ...EARTH_PLANET, width: 64, height: 32 })
// 솔바람 시드에서 위도가 다른 건조 사면과 북쪽 하도. 아래에서 피복과 단면을 실제로 검사한다.
const source = 529, reach = 465
function scenario() {
  const m = new PlanetModel(atlas), s = m.state, g = s.grains!, t = m.terrain
  const w = makeWindBedFeedback(atlas, t, g), f = frameBuffers(t.area.length)
  assert.equal(t.north[source], reach)
  assert.ok(!atlas.marine[source] && !atlas.rivers.active[source] && atlas.rivers.active[reach])
  assert.ok(w.wind.sandMm[source] > 10 && g.area[reach] < .1*t.area[reach])
  f.north[source] = 18
  return { m, s, t, g, w, f }
}
function near(x: number, y: number, tolerance = 1e-9) {
  assert.ok(Math.abs(x-y) <= tolerance, `${x} ≠ ${y}`)
}

test('풍성 모래 체적과 표지 질량을 위도가 다른 하천 부분면적에 보존한다', () => {
  const { s, t, g, w, f } = scenario()
  const before = g.minerals.bed.slice(), rock = g.rock.slice(), solid = g.solid!.slice()
  tagErosion(g, source, 1)
  const trace = g.trace!.stores.bed, a = 3*source+1, b = 3*reach+1
  trace[a] = before[a]*.3
  const labelled = trace[a]
  assert.equal(advanceWindBed(w, atlas, t, s, f), false)
  const lost = before[a] - g.minerals.bed[a], gained = g.minerals.bed[b] - before[b]
  assert.ok(lost > 0 && w.movedM3 > 0 && w.wind.areaM2[source] !== w.wind.areaM2[reach])
  near(lost, gained); near(gained, w.movedM3*w.kgPerM3)
  near(w.windBedChangeM[reach]*g.area[reach]*1600, gained)
  near(w.windBedChangeM[reach], g.change[reach])
  near(-w.windBedChangeM[source]*g.area[source]*1600, lost)
  near(trace[b], .3*gained); near(trace[a]+trace[b], labelled)
  near(w.wind.deltaVolume[reach], w.movedM3, .00001)
  near(s.bed[reach], before[b-1]+g.minerals.bed[b]+before[b+1])
  assert.ok(g.minerals.bed.every((v,k) => k===a || k===b || v===before[k]))
  assert.deepEqual(g.rock, rock); assert.deepEqual(g.solid, solid)
  assert.ok(g.minerals.mobile.every(v=>v===0) && g.minerals.tidal.every(v=>v===0))
  const after = g.minerals.bed.slice()
  assert.throws(() => advanceWindBed(w, atlas, t, s, f), /날짜/)
  assert.deepEqual(g.minerals.bed, after)
})

test('물·눈·포화토양·침식되어 사라진 피복에서는 남은 모래를 중복 동원하지 않는다', () => {
  for (const cause of ['soil', 'snow', 'lake', 'sea', 'channel', 'tide', 'eroded'] as const) {
    const { s, t, g, w, f } = scenario()
    const a = { ...atlas, marine:atlas.marine.slice(), water:atlas.water.slice(),
      rivers:{ ...atlas.rivers, active:atlas.rivers.active.slice() } }
    if (cause==='soil') f.soil[source]=100
    if (cause==='snow') f.snow[source]=10
    if (cause==='lake') a.water[source]=2
    if (cause==='sea') a.marine[source]=1
    if (cause==='channel') { a.rivers.active[source]=1; f.stored[source]=5 }
    if (cause==='tide') s.tidalStore[source]=t.area[source]
    if (cause==='eroded') g.minerals.bed[3*source+1]=w.protectedSand[source]*.5
    const before = g.minerals.bed.slice()
    advanceWindBed(w, a, t, s, f)
    assert.equal(w.movedM3,0,cause); assert.deepEqual(g.minerals.bed,before)
  }
})

test('같은 행성의 다음 90 mm 강우에서 바람이 퇴적시킨 모래의 입도와 하상 높이 효과를 분리한다', () => {
  const changed = scenario(), held = scenario(), reference = scenario()
  // 동일한 행성 시점에 건조 강풍일 60회의 수송만 가한 통제 실험. 실제 60일 기상 이력과 구별한다.
  for (const { s, t, w, f } of [changed, held]) {
    for (let day=0; day<60; day++) advanceWindBed(w, atlas, t, { ...s, day }, f)
  }
  assert.deepEqual(changed.g.minerals.bed,held.g.minerals.bed)
  assert.ok(changed.w.windBedChangeM[reach]>.0005 && changed.w.windBedChangeM[source]<0)
  held.g.heldCell=reach; held.g.heldThickness=held.g.change[reach]
  const flows = [changed,held,reference].map(({m})=>{
    const samples:number[]=[]
    const day=m.step(false,{rain:{cell:reach,mm:90},precipitationScale:0,wind:{east:0,north:0}},
      {cells:new Set([reach]),sample:(i,_hour,q)=>{if(i===reach)samples.push(q)}})
    assert.equal(day.rain[reach],90); assert.equal(samples.length,8)
    assert.ok(Math.abs(day.budget.waterResidual)<1e-6 && Math.abs(day.planet!.sedimentResidual)<1e-6)
    return samples.reduce((sum,q)=>sum+q,0)
  })
  // 두 대조군의 차이가 Float32 출력 표시보다 작아도 실제 수리계가 내보낸 배정밀도 유량으로 판정한다.
  assert.ok(flows[0]-flows[1]>1e-6 && flows[1]-flows[2]>1e-5)
})
