import { makeAeolian, stepAeolian, type WindBedWeather } from './aeolian.ts'
import type { AbioticTerrain } from './abiotic-terrain.ts'
import type { ContinentalAtlas } from './continental.ts'
import { bedThickness, type SedimentState } from './sediment.ts'

const density = 1600 // 모래 겉보기 밀도 kg/m³. 하상 입도 장부와 동일하다.

export function makeWindBedFeedback(a: ContinentalAtlas, t: AbioticTerrain, grains: SedimentState) {
  const wind = makeAeolian(a, t, grains), n = a.water.length
  // 현재의 실제 퇴적면을 바람 계산에 넘길 배열. 기존 행성의 기준 고도는 공유하지 않는다.
  wind.bedM = new Float32Array(n)
  const protectedSand = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    if (a.marine[i] || a.water[i] === 2) continue
    protectedSand[i] = Math.max(0, grains.minerals.bed[3*i+1] - wind.initialMm[i] * .001 * density * t.area[i])
  }
  return { wind, protectedSand, kgPerM3: density * t.area[0] / wind.areaM2[0],
    deltaKg: new Float64Array(n), deltaTagKg: new Float64Array(n), windBedChangeM: new Float64Array(n),
    day: 0, movedM3: 0, cumulativeMovedM3: 0 }
}
export type WindBedFeedback = ReturnType<typeof makeWindBedFeedback>
type BedState = { day: number, bed: Float64Array, grains?: SedimentState | null, tidalStore: Float64Array }

/** 일 마감 하천 퇴적 뒤, 재배수·해안선 판정 전에 호출한다. 바람은 모래 입도 한 종만 운반한다. */
export function advanceWindBed(w: WindBedFeedback, a: ContinentalAtlas, t: AbioticTerrain, s: BedState,
  f: WindBedWeather) {
  const g = s.grains
  if (!g || w.day !== s.day) throw Error('풍성 하상 결합에는 연속된 날짜와 입도 장부가 필요합니다.')
  const stock = g.minerals.bed, tag = g.trace?.stores.bed, wind = w.wind
  w.deltaKg.fill(0); w.deltaTagKg.fill(0); w.movedM3 = 0
  for (let i = 0; i < stock.length / 3; i++) {
    const mass = stock[3*i+1]
    // 물이 기존 피복을 이미 깎았으면 그만큼 보호량도 줄인다. 새로 쌓인 모래는 노출 피복이 된다.
    w.protectedSand[i] = Math.min(w.protectedSand[i], mass)
    const available = mass - w.protectedSand[i]
    wind.sandMm[i] = available * 1000 / (density * t.area[i])
    wind.bedM[i] = t.elevation[i] + g.change[i] - wind.sandMm[i] * .001
  }
  let donor = -1, remaining = 0, taggedFraction = 0
  stepAeolian(wind, a, t, f, s, (from, to, volume) => {
    if (donor !== from) {
      donor = from
      const k = 3*from+1
      remaining = stock[k] - w.protectedSand[from]
      taggedFraction = tag && stock[k] > 0 ? Math.min(1, tag[k] / stock[k]) : 0
    }
    // 기준 격자 면적으로 정규화한 고체 질량은 모든 위도에서 같은 환산계수를 쓴다.
    const kg = Math.min(remaining, volume * w.kgPerM3)
    remaining -= kg
    w.deltaKg[from] -= kg; w.deltaKg[to] += kg
    if (taggedFraction) {
      const traced = kg * taggedFraction
      w.deltaTagKg[from] -= traced; w.deltaTagKg[to] += traced
    }
    w.movedM3 += kg / w.kgPerM3
  })
  let rebuild = false
  for (let i = 0; i < w.deltaKg.length; i++) {
    const delta = w.deltaKg[i], k = 3*i+1
    if (tag && w.deltaTagKg[i]) tag[k] = Math.max(0, tag[k] + w.deltaTagKg[i])
    if (!delta) continue
    stock[k] = Math.max(0, stock[k] + delta)
    s.bed[i] = stock[k-1] + stock[k] + stock[k+1]
    // 하상 피복은 하도·호수가 차지하는 부분면적에서 환산한다.
    g.change[i] = g.rock[i] + bedThickness(g, i) - t.elevation[i]
    w.windBedChangeM[i] += delta / (density * g.area[i])
    if (!a.marine[i] && Math.abs(g.change[i] - g.routedChange[i]) > .35) rebuild = true
  }
  w.cumulativeMovedM3 += w.movedM3; w.day++
  return !g.fixed && rebuild
}
