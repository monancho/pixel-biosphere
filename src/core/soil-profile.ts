import type { EnvironmentFrame } from './abiotic.ts'
import { clamp, type AbioticTerrain } from './abiotic-terrain.ts'
import type { ContinentalAtlas } from './continental.ts'

/** PB9 날씨·지하수를 경계조건으로 읽는 독립 토주. 저장량과 유량은 격자 면적당 물환산 mm다. */
export function makeSoilProfile(atlas: ContinentalAtlas, terrain: AbioticTerrain) {
  const size = atlas.water.length
  const field = () => new Float64Array(size)
  const profile = {
    day: 0, active: new Uint8Array(size), depthM: field(), upperDepthM: field(),
    upperCapacityMm: field(), lowerCapacityMm: field(), upperMm: field(), lowerMm: field(),
    upperTempC: field(), lowerTempC: field(), frostDepthM: field(), thawedDepthM: field(),
    evaporationMm: field(), runoffMm: field(), rechargeMm: field(), capillaryMm: field(),
    shoreExportMm: field(), maxResidualMm: 0,
  }
  for (let i = 0; i < size; i++) {
    const cover = atlas.geology?.coverDepthM[i] ?? terrain.regolith[i] * 1.25
    const permeability = atlas.geology?.permeability[i] ?? .5
    const depth = clamp(cover, 0, 2)
    const upperDepth = Math.min(.20, depth * .4)
    profile.depthM[i] = depth
    profile.upperDepthM[i] = upperDepth
    profile.upperCapacityMm[i] = 1000 * upperDepth * (.34 + .07 * (1 - permeability))
    profile.lowerCapacityMm[i] = 1000 * (depth - upperDepth) * (.28 + .06 * (1 - permeability))
    if (atlas.marine[i] || atlas.water[i] === 2 || depth <= 0) continue
    profile.active[i] = 1
    const initialSaturation = clamp(.20 + .50 * atlas.rain[i], 0, 1)
    profile.upperMm[i] = profile.upperCapacityMm[i] * initialSaturation
    profile.lowerMm[i] = profile.lowerCapacityMm[i] * initialSaturation
    profile.upperTempC[i] = profile.lowerTempC[i] = atlas.temperature[i]
    profile.frostDepthM[i] = atlas.temperature[i] < 0 ? depth : 0
    profile.thawedDepthM[i] = atlas.temperature[i] < 0 ? 0 : depth
  }
  return profile
}

export type SoilProfile = ReturnType<typeof makeSoilProfile>
type SurfaceMask = Pick<ContinentalAtlas, 'water'> & Partial<Pick<ContinentalAtlas, 'marine'>>

// 0°C 선형 교차 위치. 두 끝의 온도 부호가 다를 때만 호출한다.
function zeroDepth(z0: number, t0: number, z1: number, t1: number) {
  return z0 + (z1 - z0) * t0 / (t0 - t1)
}

/** 두 층의 중심 사이 전도와 적설 단열을 하루 간격으로 암시적으로 적분한다.
 * 동결 전이대에서는 수분량에 따른 유효 열용량을 크게 둔다. 열계수는 격자 평균 근사다. */
export function advanceSoilTemperature(p: SoilProfile, i: number, air: number, snow: number, basal: number) {
  const depth = p.depthM[i], upperDepth = p.upperDepthM[i], lowerDepth = depth - upperDepth
  const z1 = upperDepth * .5, z2 = upperDepth + lowerDepth * .5
  const upper = p.upperTempC[i], lower = p.lowerTempC[i]
  const heatCapacity = (dz: number, water: number, temperature: number) =>
    dz * 1.65 + water * (.00418 + .167 / (1 + 4 * temperature * temperature))
  const c1 = heatCapacity(upperDepth, p.upperMm[i], upper)
  const c2 = heatCapacity(lowerDepth, p.lowerMm[i], lower)
  // 열전도도는 MJ/(m·일·K), 눈은 물환산 mm를 사용한다.
  const snowResistance = .06 + .009 * snow
  const surface = .075 / (snowResistance + z1)
  const between = .075 / (z2 - z1)
  const bottom = .075 / (1.4 + depth - z2)
  const a = c1 + surface + between, b = c2 + between + bottom
  const rhs1 = c1 * upper + surface * air, rhs2 = c2 * lower + bottom * basal
  const determinant = c1 * b + surface * b + between * (c2 + bottom)
  const u = (b * rhs1 + between * rhs2) / determinant
  const l = (a * rhs2 + between * rhs1) / determinant
  p.upperTempC[i] = u
  p.lowerTempC[i] = l
  const top = u + (air - u) * z1 / (snowResistance + z1)
  const base = l + (basal - l) * (depth - z2) / (1.4 + depth - z2)
  // 봄에는 표면이 먼저 녹는다. 가장 깊은 동결 경계와 표면부터 녹은 깊이를 따로 기록한다.
  if (base < 0) p.frostDepthM[i] = depth
  else if (l < 0) p.frostDepthM[i] = zeroDepth(z2, l, depth, base)
  else if (u < 0) p.frostDepthM[i] = zeroDepth(z1, u, z2, l)
  else if (top < 0) p.frostDepthM[i] = zeroDepth(0, top, z1, u)
  else p.frostDepthM[i] = 0
  if (top < 0) p.thawedDepthM[i] = 0
  else if (u < 0) p.thawedDepthM[i] = zeroDepth(0, top, z1, u)
  else if (l < 0) p.thawedDepthM[i] = zeroDepth(z1, u, z2, l)
  else if (base < 0) p.thawedDepthM[i] = zeroDepth(z2, l, depth, base)
  else p.thawedDepthM[i] = depth
}

export function soilLiquidFraction(temperature: number) {
  return clamp(1 + temperature / 1.5, .025, 1)
}

export function soilIntakeRate(permeability: number, liquid: number, slope: number) {
  return (3 + 52 * permeability) * liquid / (1 + .18 * slope)
}

/** 하루 동안 일어난 층간 이동·하부 경계 교환을 mm로 정산한다. */
export function drainSoilLayers(p: SoilProfile, i: number, k: number, cover: number, ground: number) {
  const upperCap = p.upperCapacityMm[i], lowerCap = p.lowerCapacityMm[i]
  const upperLiquid = soilLiquidFraction(p.upperTempC[i]), lowerLiquid = soilLiquidFraction(p.lowerTempC[i])
  let upper = p.upperMm[i], lower = p.lowerMm[i]
  const upperDrain = Math.min(lowerCap - lower, Math.max(0, upper - upperCap * .48)
    * (.14 + .42 * k) * Math.min(upperLiquid, lowerLiquid))
  upper -= upperDrain
  lower += upperDrain
  const wicking = Math.min(upperCap - upper, lower * lowerLiquid, Math.max(0, lower / lowerCap - upper / upperCap)
    * (1.5 + 2.5 * (1 - k)) * Math.min(upperLiquid, lowerLiquid))
  upper += wicking
  lower -= wicking
  // 지하수면 깊이 환산은 groundwater.ts의 유효 바닥과 비산출률을 따른다.
  const waterTable = .45 + 3.5 * cover + 2 * k - ground / (1000 * (.035 + .18 * k))
  const gap = Math.max(0, waterTable - p.depthM[i]), capillaryReach = .30 + 1.05 * (1 - k)
  const capillary = Math.min(ground, (lowerCap - lower) * .16, 4 * Math.max(0, 1 - gap / capillaryReach) * lowerLiquid)
  lower += capillary
  const recharge = Math.max(0, lower - lowerCap * (.66 - .18 * k)) * (.04 + .22 * k) * lowerLiquid * Math.min(1, gap)
  p.upperMm[i] = upper
  p.lowerMm[i] = lower - recharge
  p.capillaryMm[i] = capillary
  p.rechargeMm[i] = recharge
}

/** 하부 경계는 PB9 대수층 수면을 사용한다. 이 토주의 물을 PB9 하도나 대수층에 재투입하지 않는다. */
export function stepSoilProfile(
  p: SoilProfile, atlas: ContinentalAtlas, terrain: AbioticTerrain, frame: EnvironmentFrame,
  surface: SurfaceMask = frame.planet?.routing ?? atlas,
) {
  if (frame.day !== p.day + 1) throw RangeError('토양 관측에는 연속된 날짜가 필요합니다.')
  const marine = surface.marine ?? atlas.marine
  p.maxResidualMm = 0
  for (let i = 0; i < p.active.length; i++) {
    const before = p.upperMm[i] + p.lowerMm[i]
    p.shoreExportMm[i] = 0
    if (marine[i] || surface.water[i] === 2 || p.depthM[i] <= 0) {
      if (!p.active[i]) continue
      p.shoreExportMm[i] = before
      p.upperMm[i] = p.lowerMm[i] = 0
      p.evaporationMm[i] = p.runoffMm[i] = p.rechargeMm[i] = p.capillaryMm[i] = 0
      p.frostDepthM[i] = p.thawedDepthM[i] = 0
      p.upperTempC[i] = p.lowerTempC[i] = 0
      p.active[i] = 0
      continue
    }
    const air = frame.temperature[i]
    if (!p.active[i]) {
      p.upperTempC[i] = p.lowerTempC[i] = air
      p.active[i] = 1
    }
    advanceSoilTemperature(p, i, air, frame.snow[i], atlas.temperature[i])
    const k = atlas.geology?.permeability[i] ?? .5
    const upperCap = p.upperCapacityMm[i], upperLiquid = soilLiquidFraction(p.upperTempC[i])
    const rainAndMelt = frame.rain[i] + frame.melt[i]
    const intakeRate = soilIntakeRate(k, upperLiquid, terrain.slope[i])
    const intake = Math.min(rainAndMelt, upperCap - p.upperMm[i], intakeRate)
    p.upperMm[i] += intake
    p.runoffMm[i] = rainAndMelt - intake
    const cover = atlas.geology?.coverDepthM[i] ?? terrain.regolith[i] * 1.25
    drainSoilLayers(p,i,k,cover,frame.ground[i])
    let upper = p.upperMm[i]
    const lower = p.lowerMm[i]
    const wind = Math.hypot(frame.east[i], frame.north[i])
    const demand = Math.max(0, .55 + .13 * air) * (1 + .04 * wind) * (1 - frame.humidity[i] / 100)
    const evaporated = Math.min(upper * upperLiquid, demand * Math.min(1, upper / (.55 * upperCap))
      * upperLiquid / (1 + frame.snow[i] * .04))
    upper -= evaporated
    p.upperMm[i] = upper
    p.evaporationMm[i] = evaporated
    const change = rainAndMelt + p.capillaryMm[i] - p.runoffMm[i] - p.rechargeMm[i] - evaporated
    p.maxResidualMm = Math.max(p.maxResidualMm, Math.abs((upper + lower) - before - change))
  }
  p.day = frame.day
  return p
}
