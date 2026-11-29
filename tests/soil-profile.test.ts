import test from 'node:test'
import assert from 'node:assert/strict'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { abioticTerrain } from '../src/core/abiotic-terrain.ts'
import { frameBuffers, type EnvironmentFrame } from '../src/core/abiotic.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { makeSoilProfile, stepSoilProfile } from '../src/core/soil-profile.ts'

function fixture(air: number, depths: number[] = [.9, .9]) {
  const original = continentalAtlas({...EARTH_PLANET, width: 64, height: 32})
  const geology = original.geology!
  const atlas = {
    ...original, geology: {...geology, coverDepthM: geology.coverDepthM.slice(), permeability: geology.permeability.slice()},
    temperature: original.temperature.slice(), rain: original.rain.slice(),
    marine: original.marine.slice(), water: original.water.slice(),
  }
  const terrain = abioticTerrain(atlas)
  const n = atlas.water.length
  const frame: EnvironmentFrame = {...frameBuffers(n), day: 0, budget: {waterIn: 0, waterOut: 0, saltIn: 0, saltOut: 0, waterResidual: 0, saltResidual: 0}}
  frame.temperature.fill(air)
  frame.humidity.fill(45)
  for (const [i, depth] of depths.entries()) {
    atlas.marine[i] = atlas.water[i] = 0
    atlas.temperature[i] = air
    atlas.rain[i] = .35
    atlas.geology.coverDepthM[i] = depth
    atlas.geology.permeability[i] = .52
    terrain.slope[i] = 0
  }
  const profile = makeSoilProfile(atlas, terrain)
  const advance = () => {frame.day++; stepSoilProfile(profile, atlas, terrain, frame)}
  return {atlas, terrain, frame, profile, advance}
}

test('같은 폭우에 얕은 암반 사면은 두꺼운 완경사보다 유출이 많고 토층의 물수지는 닫힌다', () => {
  const {atlas, terrain, frame, profile, advance} = fixture(24, [.05, 1.1])
  atlas.geology.permeability[0] = .1
  terrain.slope[0] = 25
  frame.rain.fill(50)
  advance()
  assert.ok(profile.runoffMm[0] > profile.runoffMm[1] + 10)
  assert.ok(profile.upperMm[1] + profile.lowerMm[1] > profile.upperMm[0] + profile.lowerMm[0])
  frame.rain.fill(0)
  for (let day = 0; day < 20; day++) {
    advance()
    assert.ok(profile.maxResidualMm < 1e-10)
  }
  assert.ok(profile.upperMm[1] > profile.upperMm[0])
  assert.ok(profile.lowerCapacityMm[1] > profile.upperCapacityMm[1])
})

test('얕은 지하수의 모세관 공급과 하층 함양을 별도 경계 유량으로 정산한다', () => {
  const {frame, profile, advance} = fixture(20)
  frame.ground[0] = 900
  const initial = profile.upperMm[0] + profile.lowerMm[0]
  let inputs = 0, outputs = 0
  for (let day = 0; day < 50; day++) {
    frame.rain[0] = frame.rain[1] = day % 7 === 1 ? 30 : 0
    frame.melt[0] = day === 0 ? 8 : 0
    advance()
    inputs += frame.rain[0] + frame.melt[0] + profile.capillaryMm[0]
    outputs += profile.evaporationMm[0] + profile.rechargeMm[0] + profile.runoffMm[0]
    assert.ok(profile.capillaryMm[0] > 0)
    assert.equal(profile.capillaryMm[1], 0)
    assert.ok(profile.lowerMm[0] >= profile.lowerMm[1])
  }
  assert.ok(Math.abs(initial + inputs - outputs - profile.upperMm[0] - profile.lowerMm[0]) < 1e-9)
})

test('같은 추위에서 눈 단열은 동결을 늦추고 봄철에는 얼어 있는 하층 위에서 표면이 먼저 녹는다', () => {
  const {frame, profile, advance} = fixture(5)
  frame.temperature.fill(-12)
  frame.snow[1] = 120
  for (let day = 0; day < 12; day++) advance()
  assert.ok(profile.frostDepthM[0] > profile.frostDepthM[1] + .12)
  for (let day = 0; day < 60; day++) advance()
  frame.temperature.fill(9)
  frame.snow.fill(0)
  let partialThaw = false
  for (let day = 0; day < 120; day++) {
    advance()
    partialThaw ||= profile.thawedDepthM[0] > 0 && profile.thawedDepthM[0] < profile.frostDepthM[0]
  }
  assert.ok(partialThaw)
  assert.equal(profile.frostDepthM[0], 0)
  assert.equal(profile.thawedDepthM[0], profile.depthM[0])
})

test('토주가 호수로 바뀌면 저장수를 한 번만 넘기고 새로 드러난 칸은 외부 공급으로만 젖는다', () => {
  const {atlas, frame, profile, advance} = fixture(13)
  const stored = profile.upperMm[0] + profile.lowerMm[0]
  atlas.water[0] = 2
  advance()
  assert.equal(profile.active[0], 0)
  assert.equal(profile.shoreExportMm[0], stored)
  advance()
  assert.equal(profile.shoreExportMm[0], 0)
  atlas.water[0] = 0
  advance()
  assert.equal(profile.active[0], 1)
  assert.equal(profile.upperMm[0] + profile.lowerMm[0], 0)
  frame.rain[0] = 4
  advance()
  assert.ok(profile.upperMm[0] > 0)
})

test('두 시드의 실제 일별 날씨를 인수하며 기존 모형을 변경하지 않고 수량·동결 깊이 범위를 지킨다', () => {
  for (const seed of ['솔바람', '은모래']) {
    const atlas = continentalAtlas({...EARTH_PLANET, seed, width: 64, height: 32})
    const host = new PlanetModel(atlas)
    const p = makeSoilProfile(atlas, host.terrain)
    for (let i = 0; i < 6; i++) {
      const f = host.step(false), inventory = host.inventory()
      stepSoilProfile(p, atlas, host.terrain, f, host.state.route)
      assert.deepEqual(host.inventory(), inventory)
      assert.ok(p.maxResidualMm < 1e-9)
      for (let j = 0; j < p.active.length; j++) {
        assert.ok(p.upperMm[j] >= 0 && p.upperMm[j] <= p.upperCapacityMm[j] + 1e-9)
        assert.ok(p.lowerMm[j] >= 0 && p.lowerMm[j] <= p.lowerCapacityMm[j] + 1e-9)
        assert.ok(p.frostDepthM[j] >= 0 && p.frostDepthM[j] <= p.depthM[j])
        assert.ok(p.thawedDepthM[j] >= 0 && p.thawedDepthM[j] <= p.depthM[j])
      }
    }
  }
})
