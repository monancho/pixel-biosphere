import type { EnvironmentFrame } from './abiotic.ts'
import { clamp, type AbioticTerrain } from './abiotic-terrain.ts'
import type { ContinentalAtlas } from './continental.ts'
import { regionNoise } from './detail-noise.ts'
import { lithologies } from './geologic-history.ts'
import type { SedimentState } from './sediment.ts'

// 표층의 모래만 담는 일방향 연구 장부다. PB9 하천의 퇴적 장부에는 쓰지 않는다.
// 물과 얼음은 날림을 막고, 바람이 넘겨준 모래는 수역에서도 그대로 퇴적된다.
const bulkDensity = 1600 // kg/m³, 하천 모래와 동일
const radius = 6371000
type SandGrid = {
  width: number, height: number, east: Int32Array, west: Int32Array, north: Int32Array, south: Int32Array,
  areaM2: Float64Array, dx: Float64Array, dy: number, latitudeFace: Float64Array, bedM: Float32Array, rough: Float32Array,
  patchPeriodM?: number,
}
function sandState(grid: SandGrid, initialMm: Float64Array) {
  const n = initialMm.length
  return { ...grid, initialMm, sandMm: initialMm.slice(), changeMm: new Float64Array(n),
    movedMm: new Float64Array(n), deltaVolume: new Float64Array(n), wrapMomentM4: 0, day: 0 }
}
export type AeolianState = ReturnType<typeof sandState>

export function makeAeolian(a: ContinentalAtlas, t: AbioticTerrain, grains?: SedimentState | null) {
  const n = a.water.length, dy = Math.PI * radius / a.height
  const areaM2 = new Float64Array(n), dx = new Float64Array(n), initial = new Float64Array(n), rough = new Float32Array(n)
  const meanArea = 4 * Math.PI * radius ** 2 / n
  const latitudeFace = Float64Array.from({ length: a.height + 1 }, (_, row) =>
    row === a.height ? 0 : 2 * Math.PI * radius / a.width * Math.sin(Math.PI * row / a.height))
  for (let i = 0; i < n; i++) {
    areaM2[i] = meanArea * t.area[i]
    dx[i] = areaM2[i] / dy
    const rock = a.geology ? lithologies[a.geology.lithology[i]] : undefined
    const cover = a.geology?.coverDepthM[i] ?? t.regolith[i]
    rough[i] = clamp((rock?.gravel ?? .30) * .75 + .38 * (1 - t.regolith[i]), 0, 1)
    if (a.marine[i] || a.water[i] === 2) continue
    // 암반의 단단한 부분과 세립분을 제외한다. 기존 입도 장부가 있으면 출발 재고를 그 모래량으로 제한한다.
    const fraction = 1 - (rock?.gravel ?? .30) - (rock?.fines ?? .20)
    const loose = Math.max(0, cover - .012) * fraction * 1000
    initial[i] = grains ? Math.min(loose, grains.minerals.bed[i * 3 + 1] / (bulkDensity * t.area[i]) * 1000) : loose
  }
  return sandState({ width: a.width, height: a.height, east: t.east, west: t.west, north: t.north, south: t.south,
    areaM2, dx, dy, latitudeFace, bedM: t.elevation, rough }, initial)
}

// 한 번의 계산에서 모든 유출을 시작 시점 재고로 제한하고, 유입은 마지막에 반영한다.
// V는 m³. 방향별 면 길이가 다르므로, 극지에서도 수신 칸의 면적으로 나눠 두께를 복원한다.
type SandTransfer = (from: number, to: number, volumeM3: number) => void
function saltate(s: AeolianState, i: number, east: number, north: number, wetness: number, snow: number, transfer?: SandTransfer) {
  const depth = s.sandMm[i]
  if (depth <= 0 || snow >= 1 || wetness >= 1) return
  const speed = Math.hypot(east, north)
  if (!speed) return
  const fx = east / speed, fy = north / speed
  const upX = fx >= 0 ? s.west[i] : s.east[i], upY = fy >= 0 ? s.south[i] : s.north[i]
  const z = s.bedM[i] + depth / 1000
  const slope = Math.abs(fx) * (z - s.bedM[upX] - s.sandMm[upX] / 1000) / s.dx[i]
    + Math.abs(fy) * (z - s.bedM[upY] - s.sandMm[upY] / 1000) / s.dy
  const friction = speed * .045 * clamp(1 + 2.8 * slope, .20, 1.45)
  const threshold = .19 + .32 * wetness + .095 * s.rough[i]
  if (friction <= threshold) return
  // 초과 전단과 바람걸림을 반영하는 근사 체적 유속(m²/일). .20은 일평균 바람의 활동시간 가정이다.
  const flux = .20 * 86400 * 1.2 / (9.81 * bulkDensity) * friction * (friction ** 2 - threshold ** 2)
    * (depth / (depth + 24)) * (1 - Math.min(1, snow))
  const x = fx >= 0 ? s.east[i] : s.west[i], y = fy >= 0 ? s.north[i] : s.south[i]
  const qx = x === i ? 0 : flux * Math.abs(fx) * s.dy
  const rowFace = Math.floor(i / s.width) + (fy < 0 ? 1 : 0)
  const qy = y === i ? 0 : flux * Math.abs(fy) * s.latitudeFace[rowFace]
  if (qx + qy === 0) return
  const volume = Math.min(depth * .001 * s.areaM2[i], qx + qy)
  const volX = volume * qx / (qx + qy)
  // 주기 패치의 경계선을 통과한 질량중심을 연속 좌표로 되돌릴 때 필요한 보정이다.
  if (s.patchPeriodM && Math.abs(x - i) > 1) s.wrapMomentM4 += Math.sign(fx) * volX * s.patchPeriodM
  s.deltaVolume[i] -= volume
  s.deltaVolume[x] += volX
  s.deltaVolume[y] += volume - volX
  s.movedMm[i] = volume / s.areaM2[i] * 1000
  if (transfer) {
    if (volX > 0) transfer(i, x, volX)
    if (volume > volX) transfer(i, y, volume - volX)
  }
}
function applyTransport(s: AeolianState) {
  for (let i = 0; i < s.sandMm.length; i++) {
    s.sandMm[i] = Math.max(0, s.sandMm[i] + 1000 * s.deltaVolume[i] / s.areaM2[i])
    s.changeMm[i] = s.sandMm[i] - s.initialMm[i]
  }
  s.day++
}
function surfaceWetness(soilPct: number, rainMm: number, meltMm: number) {
  return clamp(soilPct / 100 + (rainMm + meltMm) / 12, 0, 1)
}
export type WindBedWeather = Pick<EnvironmentFrame,'east'|'north'|'rain'|'melt'|'soil'|'snow'|'stored'|'planet'>
export function stepAeolian(s: AeolianState, a: ContinentalAtlas, t: AbioticTerrain, f: WindBedWeather,
  physical?: { tidalStore: Float64Array }, transfer?: SandTransfer) {
  const route = f.planet?.routing, marine = route?.marine ?? a.marine
  s.deltaVolume.fill(0); s.movedMm.fill(0)
  for (let i = 0; i < s.sandMm.length; i++) {
    if (marine[i] || (route?.water ?? a.water)[i] === 2 || ((route?.rivers ?? a.rivers).active[i] && f.stored[i] > .1)) continue
    if (physical && physical.tidalStore[i] > .1 * t.area[i]) continue
    saltate(s, i, f.east[i], f.north[i], surfaceWetness(f.soil[i], f.rain[i], f.melt[i]), f.snow[i], transfer)
  }
  applyTransport(s)
}

/** 같은 법칙을 2 m 간격에서 살펴보는 주기 경계 실험. 좌표와 표토 특성으로 출발 지형을 생성한다. */
export function makeDunePatch(a: ContinentalAtlas, cell: number) {
  const width = 64, height = 40, dy = 2, n = width * height
  const east = new Int32Array(n), west = east.slice(), north = east.slice(), south = east.slice()
  const initial = new Float64Array(n), bedM = new Float32Array(n), rough = new Float32Array(n)
  const dx = new Float64Array(n).fill(dy), areaM2 = new Float64Array(n).fill(dy * dy)
  const seed = a.detailSeed ^ Math.imul(cell + 1, 0x45d9f3b)
  const cover = a.geology?.coverDepthM[cell] ?? .2
  const rock = a.geology ? lithologies[a.geology.lithology[cell]] : undefined
  const coverMm = Math.max(0, cover - .012) * (1 - (rock?.gravel ?? .3) - (rock?.fines ?? .2)) * 1000
  const sandAllowed = !a.marine[cell] && a.water[cell] !== 2
  // 맞은편 가장자리는 실제 이웃이다. 바람 방향을 돌려도 인공 절벽이 생기지 않도록 기반면을 주기화한다.
  function periodicBed(x: number, y: number) {
    const tx = x / width, ty = y / height
    const u = tx * tx * (3 - 2 * tx), v = ty * ty * (3 - 2 * ty)
    const noise = (xx: number, yy: number) => regionNoise(xx / 12, yy / 14, .5, seed)
    return (1 - v) * ((1 - u) * noise(x, y) + u * noise(x - width, y))
      + v * ((1 - u) * noise(x, y - height) + u * noise(x - width, y - height))
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x
    east[i] = y * width + (x + 1) % width; west[i] = y * width + (x + width - 1) % width
    north[i] = ((y + height - 1) % height) * width + x; south[i] = ((y + 1) % height) * width + x
    const substrate = periodicBed(x, y)
    bedM[i] = .45 * substrate
    rough[i] = clamp((rock?.gravel ?? .3) + .45 * substrate, 0, 1)
    // 실험 가장자리에는 공급을 완만히 줄인다. 내부의 공급 띠와 얇게 벗겨진 자리는
    // 기복과 두 공간 규모의 피복 편차에서 생겨 시드마다 처음 모양도 달라진다.
    const edge = clamp(Math.min(x, width - 1 - x, y * 1.3, (height - 1 - y) * 1.3) / 14, 0, 1)
    const supply = Math.max(0, .25 - .85 * substrate + 1.65 * regionNoise(x / 11, y / 8, 1.5, seed + 3)
      + .42 * regionNoise(x / 5, y / 6, 2.5, seed + 5))
    initial[i] = sandAllowed ? 2.5 * coverMm * edge ** 2 * (3 - 2 * edge) * supply : 0
  }
  const latitudeFace = new Float64Array(height + 1).fill(dy)
  return sandState({ width, height, east, west, north, south, dx, dy, latitudeFace, areaM2, bedM, rough, patchPeriodM:width * dy }, initial)
}
export function stepDunePatch(s: AeolianState, east: number, north: number, soilPct = 0, rainMm = 0, snowMm = 0, inundated = false) {
  s.deltaVolume.fill(0); s.movedMm.fill(0)
  if (!inundated) {
    const wet = surfaceWetness(soilPct, rainMm, 0)
    for (let i = 0; i < s.sandMm.length; i++) saltate(s, i, east, north, wet, snowMm)
  }
  applyTransport(s)
}
