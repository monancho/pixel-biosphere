import assert from 'node:assert/strict'
import test from 'node:test'
import { ALPINE_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { floraGuilds, potentialFlora } from '../src/core/potential-flora.ts'
import { DETAIL, regionPatch } from '../src/core/region.ts'
import { globeDetail, globePixels } from '../src/ui/globe-surface.ts'
import { applySeasonalBiomeTint, planetBiomes } from '../src/ui/planet-biome.ts'
import { paintRegionVegetation } from '../src/ui/region-vegetation.ts'

function srgbToLab(r: number, g: number, b: number): [number, number, number] {
  const lin = (c: number) => {
    const v = Math.max(0, Math.min(255, c)) / 255
    return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4
  }
  const R = lin(r), G = lin(g), B = lin(b)
  const x = (.4124564 * R + .3575761 * G + .1804375 * B) / .95047
  const y = (.2126729 * R + .7151522 * G + .0722000 * B)
  const z = (.0193339 * R + .1191920 * G + .9503041 * B) / 1.08883
  const f = (t: number) => (t > .008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const fx = f(x), fy = f(y), fz = f(z)
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

function deltaE(a: readonly number[], b: readonly number[]) {
  const [L1, a1, b1] = srgbToLab(a[0], a[1], a[2])
  const [L2, a2, b2] = srgbToLab(b[0], b[1], b[2])
  return Math.hypot(L1 - L2, a1 - a2, b1 - b2)
}

function median(vals: number[]) {
  const s = vals.slice().sort((x, y) => x - y)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

test('행성 구면 생물군 색이 SI1 숲·SI2 사바나·사막을 구별하고 지역 1x 중앙값과 평균 ΔE 10 이내로 이어진다', () => {
  const atlas = continentalAtlas({ ...ALPINE_PLANET, seed: '솔바람' })
  const detail = globeDetail(atlas)
  const normals = new Int8Array(detail.width * detail.height * 2)
  const waterKind = new Uint8Array(detail.width * detail.height)
  const pixels = globePixels(atlas, detail, 8, 'relief', 'year', false, null, normals, waterKind)
  const flora = potentialFlora(atlas)

  const cellMedianGlobe = (cell: number) => {
    const cx = cell % atlas.width, cy = Math.floor(cell / atlas.width)
    const sx = detail.width / atlas.width, sy = detail.height / atlas.height
    const x0 = Math.floor(cx * sx), x1 = Math.ceil((cx + 1) * sx)
    const y0 = Math.floor(cy * sy), y1 = Math.ceil((cy + 1) * sy)
    const rs: number[] = [], gs: number[] = [], bs: number[] = []
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const idx = y * detail.width + x
      if (waterKind[idx]) continue
      rs.push(pixels[4 * idx]); gs.push(pixels[4 * idx + 1]); bs.push(pixels[4 * idx + 2])
    }
    return [median(rs), median(gs), median(bs)] as const
  }

  const cellMedianRegion = (cell: number) => {
    const cx = cell % atlas.width, cy = Math.floor(cell / atlas.width)
    const patch = regionPatch(atlas, cx * DETAIL, cy * DETAIL, DETAIL, DETAIL, false, DETAIL, true)
    paintRegionVegetation(atlas, patch)
    const rs: number[] = [], gs: number[] = [], bs: number[] = []
    for (let i = 0; i < patch.waterKind.length; i++) {
      if (patch.waterKind[i]) continue
      rs.push(patch.rgba[4 * i]); gs.push(patch.rgba[4 * i + 1]); bs.push(patch.rgba[4 * i + 2])
    }
    return [median(rs), median(gs), median(bs)] as const
  }

  const si1 = cellMedianGlobe(5542)
  const si2 = cellMedianGlobe(20006)
  const sandIdx = flora.bestSites[floraGuilds.findIndex(g => g.id === 'sand')]
  const tropicalIdx = flora.bestSites[floraGuilds.findIndex(g => g.id === 'tropical')]
  const sand = cellMedianGlobe(sandIdx)
  const tropical = cellMedianGlobe(tropicalIdx)

  // SI1 침엽수림은 어두운 녹색(G > R), SI2 사바나는 밝은 황토(R > G), 사막은 더 밝은 모래색이다.
  assert(si1[1] > si1[0], `SI1 숲은 G > R이어야 합니다: ${si1.join(',')}`)
  assert(si2[0] > si2[1] + 5, `SI2 사바나는 따뜻한 황토(R > G+5)여야 합니다: ${si2.join(',')}`)
  assert(si2[0] - si1[0] >= 25, `SI2 적색은 SI1보다 25 이상 높아야 합니다: si1=${si1.join(',')} si2=${si2.join(',')}`)
  assert(deltaE(si1, si2) >= 8, `SI1과 SI2의 정적 구면 색 차이는 8 이상이어야 합니다: ${deltaE(si1, si2).toFixed(1)}`)
  assert(sand[0] > si2[0] + 15, `사막 모래는 사바나보다 밝아야 합니다: sand=${sand.join(',')} si2=${si2.join(',')}`)
  assert(tropical[1] > tropical[0] && tropical[0] < si1[0], `열대 우림은 가장 짙은 녹색이어야 합니다: ${tropical.join(',')}`)

  const sampleCells = [5785, 5542, 20006, 11094, 10073, 26974, sandIdx, tropicalIdx]
  for (const id of ['temperate', 'boreal', 'savanna', 'meadow', 'scrub', 'tundra', 'wetland', 'alpine']) {
    const cell = flora.bestSites[floraGuilds.findIndex(g => g.id === id)]
    if (cell >= 0 && !atlas.marine[cell]) sampleCells.push(cell)
  }
  let sumDE = 0
  for (const cell of sampleCells) {
    sumDE += deltaE(cellMedianGlobe(cell), cellMedianRegion(cell))
  }
  const avgDE = sumDE / sampleCells.length
  assert(avgDE <= 10, `행성·지역 평균 ΔE가 10을 초과했습니다: ${avgDE.toFixed(2)}`)
})

test('계절 식생 변조는 건기 초지를 황토로 기울이고 열대·상록수는 녹색을 유지한다', () => {
  const dryGrass = new Float32Array([110, 110, 82])
  const wetGrass = new Float32Array([110, 110, 82])
  applySeasonalBiomeTint(dryGrass, 10, 26, .35, 1, 0, 0, 0)
  applySeasonalBiomeTint(wetGrass, 65, 22, .35, 1, 0, 0, 0)
  assert(dryGrass[0] - dryGrass[2] > wetGrass[0] - wetGrass[2] + 18)
  assert(dryGrass[0] > dryGrass[1] + 8)

  const tropDry = new Float32Array([66, 73, 51])
  const tropWet = new Float32Array([66, 73, 51])
  applySeasonalBiomeTint(tropDry, 12, 30, .60, 0, 0, 1, 1)
  applySeasonalBiomeTint(tropWet, 75, 28, .60, 0, 0, 1, 1)
  assert.deepEqual([...tropDry], [...tropWet])

  const coniferAutumn = new Float32Array([78, 86, 65])
  const broadleafAutumn = new Float32Array([78, 86, 65])
  applySeasonalBiomeTint(coniferAutumn, 45, 2, .50, 0, 0, 1, 0)
  applySeasonalBiomeTint(broadleafAutumn, 45, 2, .50, 0, 1, 0, 0)
  assert.deepEqual([...coniferAutumn], [78, 86, 65])
  assert(broadleafAutumn[0] > coniferAutumn[0] + 5)
})

test('호수 연안의 육지 픽셀에 구형 고도 램프 테두리가 남지 않고 형성 단계 지도는 유지된다', () => {
  const atlas = continentalAtlas({ ...ALPINE_PLANET, seed: '솔바람' })
  const biomes = planetBiomes(atlas)
  let lakeAdjacentFilled = 0
  for (let i = 0; i < atlas.water.length; i++) {
    if (atlas.water[i] === 2 && biomes.filled[i]) lakeAdjacentFilled++
  }
  assert(lakeAdjacentFilled > 0, '호수 인접 칸에 외삽 육지 색이 채워져야 합니다')

  const detail = globeDetail(atlas)
  const normals = new Int8Array(detail.width * detail.height * 2)
  const waterKind = new Uint8Array(detail.width * detail.height)
  const finalImg = globePixels(atlas, detail, 8, 'relief', 'year', false, null, normals, waterKind)
  const earlyImg = globePixels(atlas, detail, 4, 'relief', 'year', false, null)
  // 형성 중간 단계(step 4)는 생물군 색 대신 기존 고도 램프를 유지한다.
  assert.notDeepEqual(finalImg.slice(0, 4000), earlyImg.slice(0, 4000))
})
