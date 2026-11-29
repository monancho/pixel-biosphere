import test from 'node:test'
import assert from 'node:assert/strict'
import { makeAeolian, makeDunePatch, stepAeolian, stepDunePatch, type AeolianState } from '../src/core/aeolian.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { PlanetModel } from '../src/core/planet-model.ts'

const atlas = continentalAtlas({ ...EARTH_PLANET, width: 32, height: 16 })
const model = new PlanetModel(atlas)
const stock = makeAeolian(atlas, model.terrain, model.state.grains)
const dry = stock.sandMm.indexOf(Math.max(...stock.sandMm))
const volume = (s: AeolianState) => s.sandMm.reduce((sum, depth, i) => sum + depth * s.areaM2[i] / 1000, 0)
const center = (s: AeolianState) => (s.sandMm.reduce((sum, d, i) => sum + d / 1000 * s.areaM2[i] * (i % s.width) * s.dx[i], 0)
  + s.wrapMomentM4) / volume(s)

test('같은 2 m 모래밭에서 풍향을 반전하면 체적을 유지한 채 공급 중심과 퇴적 위치가 반대로 이동한다', () => {
  const east = makeDunePatch(atlas, dry), west = makeDunePatch(atlas, dry)
  const start = volume(east), origin = center(east)
  for (let day = 0; day < 40; day++) {
    stepDunePatch(east, 9, 0, 6); stepDunePatch(west, -9, 0, 6)
  }
  assert.ok(center(east) > origin + 1 && center(west) < origin - 1)
  for (const s of [east, west]) {
    assert.ok(Math.abs(volume(s) - start) < 1e-9)
    assert.ok(s.sandMm.every(v => Number.isFinite(v) && v >= 0))
    assert.ok(s.changeMm.some((v, i) => i % s.width > 4 && i % s.width < s.width - 5 && v > 10))
    assert.ok(s.changeMm.some(v => v < -10))
  }
})

test('같은 바람에서 침수·적설·습윤·약풍·모래 없는 바위의 날림은 억제된다', () => {
  const cases = [[2, 0, 0, 0, false], [9, 100, 0, 0, false], [9, 0, 0, 2, false], [9, 0, 18, 0, false], [9, 0, 0, 0, true]] as const
  for (const [wind, soil, rain, snow, wet] of cases) {
    const p = makeDunePatch(atlas, dry)
    stepDunePatch(p, wind, 0, soil, rain, snow, wet)
    assert.deepEqual(p.initialMm, p.sandMm)
  }
  const p = makeDunePatch(atlas, dry)
  p.sandMm.fill(0); p.initialMm.fill(0)
  stepDunePatch(p, 18, 0)
  assert.equal(volume(p), 0)
})

test('반대 경계로 넘어가는 모래가 가장자리에 벽을 쌓지 않고 질량중심의 진행 방향도 유지한다', () => {
  const p = makeDunePatch(atlas, dry)
  p.sandMm.fill(0); p.bedM.fill(0)
  const from = 10 * p.width + p.width - 1, to = p.east[from]
  p.sandMm[from] = 70; p.initialMm.set(p.sandMm)
  const before = center(p)
  stepDunePatch(p, 12, 0)
  assert.ok(p.sandMm[to] > 0 && p.sandMm[from] < 70)
  const expectedShift = p.dy * p.sandMm[to] / 70
  assert.ok(expectedShift > 0 && Math.abs(center(p) - before - expectedShift) < 1e-10)
})

test('행성의 같은 양을 다른 위도로 보내도 양 격자 사이 체적이 맞고 극 경계를 통과하지 않는다', () => {
  const t = model.terrain, p = makeAeolian(atlas, t, model.state.grains)
  const source = Array.from(t.north).findIndex((j, i) => p.sandMm[i] > 10 && !atlas.marine[j]
    && i >= atlas.width && Math.abs(p.areaM2[i] / p.areaM2[j] - 1) > .08)
  assert.ok(source >= 0)
  const frame = new PlanetModel(atlas).step(false)
  frame.east.fill(0); frame.north.fill(0); frame.soil.fill(0); frame.snow.fill(0)
  frame.stored.fill(0); frame.rain.fill(0); frame.melt.fill(0); frame.north[source] = 15
  const target = t.north[source]
  stepAeolian(p, atlas, t, frame)
  assert.ok(p.changeMm[source] < 0 && p.changeMm[target] > 0)
  const lost = -p.changeMm[source] * p.areaM2[source], gained = p.changeMm[target] * p.areaM2[target]
  assert.ok(Math.abs(gained / lost - 1) < 1e-8)
  assert.equal(p.latitudeFace[0], 0); assert.equal(p.latitudeFace[atlas.height], 0)
})

test('3시간 정밀 관측 여부로 모래 수송이 달라지지 않고 PB9 강바닥에도 되먹이지 않는다', () => {
  const ref = new PlanetModel(atlas), withSand = new PlanetModel(atlas)
  const a = makeAeolian(atlas, ref.terrain, ref.state.grains), b = makeAeolian(atlas, withSand.terrain, withSand.state.grains)
  for (let day = 1; day <= 12; day++) {
    const f = ref.step(false), g = withSand.step(day % 3 === 0)
    for (const [m, frame, s] of [[ref, f, a], [withSand, g, b]] as const) {
      frame.planet!.routing = { ...m.state.route, marine: m.state.thermal!.coast.marine }
      stepAeolian(s, atlas, m.terrain, frame, m.state)
    }
    assert.deepEqual(f.planet!.bedChange, g.planet!.bedChange)
  }
  assert.deepEqual(a.sandMm, b.sandMm)
})
