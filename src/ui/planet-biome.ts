import type { ContinentalAtlas } from '../core/continental.ts'
import { floraGuilds, potentialFloraAt } from '../core/potential-flora.ts'
import { vegetationPalette } from './region-vegetation.ts'

const unit = (v: number) => Math.min(1, Math.max(0, v))
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const rise = (x: number, lo: number, hi: number) => {
  const t = unit((x - lo) / (hi - lo))
  return t * t * (3 - 2 * t)
}

type GuildTone = (typeof vegetationPalette.guilds)[keyof typeof vegetationPalette.guilds]
const guildTones: (GuildTone | undefined)[] = floraGuilds.map(
  g => (vegetationPalette.guilds as Record<string, GuildTone | undefined>)[g.id],
)

export interface PlanetBiomes {
  /** 지역 지도(region-vegetation)와 같은 길드 팔레트로 계산한 정적 육지 생물군 고유색 (RGB, 길이 3N) */
  albedo: Uint8ClampedArray
  /** 식생 피복으로 기반암이 가려지는 비율 (0..1, regionWeather의 coverForTile과 동일 식) */
  cover: Float32Array
  /** 연평균 토양 수분 기준선 (0..1) */
  moisture: Float32Array
  /** 계절 반응용 기능군 비중 (0..1) */
  evergreen: Float32Array
  deciduous: Float32Array
  grass: Float32Array
  tropical: Float32Array
  /** 육지 표본 유효 여부 (1=육지, 0=수역) */
  valid: Uint8Array
  /** 인접 육지에서 외삽한 수변 보조 표본 여부 (1=유효 또는 인접 육지 외삽) */
  filled: Uint8Array
}

const cache = new WeakMap<ContinentalAtlas, PlanetBiomes>()

/**
 * 지역 지도(`region-vegetation.ts`)의 길드 팔레트·수관 비중·아고산 전이·정적 적설을
 * 행성 격자 단위로 집계해 구면·평면 행성 육지의 바탕 생물군 색과 계절 반응 비중을 만든다.
 */
export function planetBiomes(a: ContinentalAtlas): PlanetBiomes {
  const saved = cache.get(a)
  if (saved) return saved

  const n = a.water.length
  const albedo = new Uint8ClampedArray(n * 3)
  const cover = new Float32Array(n)
  const moisture = new Float32Array(n)
  const evergreen = new Float32Array(n)
  const deciduous = new Float32Array(n)
  const grass = new Float32Array(n)
  const tropical = new Float32Array(n)
  const valid = new Uint8Array(n)
  const filled = new Uint8Array(n)

  for (let i = 0; i < n; i++) {
    const { scores, site } = potentialFloraAt(a, i)
    if (site.domain) continue

    let total = 0
    let gR = 0, gG = 0, gB = 0
    let cR = 0, cG = 0, cB = 0
    let sR = 0, sG = 0, sB = 0
    let trees = 0, shrubs = 0, herbs = 0, cushion = 0
    let evg = 0, dec = 0, grs = 0, trp = 0

    const bareTone = site.snow > .55 ? vegetationPalette.guilds.bareSnow : vegetationPalette.guilds.bareRock
    for (let k = 0; k < scores.length; k++) {
      if (scores[k] <= .018) continue
      const tone = k === 22 ? bareTone : guildTones[k]
      if (!tone) continue
      const w = scores[k] ** 2.5
      total += w
      gR += w * tone.ground[0]; gG += w * tone.ground[1]; gB += w * tone.ground[2]
      cR += w * tone.canopy[0]; cG += w * tone.canopy[1]; cB += w * tone.canopy[2]
      sR += w * tone.speck[0]; sG += w * tone.speck[1]; sB += w * tone.speck[2]
      trees += w * tone.tree; shrubs += w * tone.shrub; herbs += w * tone.herb
      if (k === 11 || k === 13 || k === 21) cushion += w
      // 기능군: 0=tropical, 1=temperate, 2=boreal, 3=savanna, 4=meadow, 5=scrub,
      //         11=tundra, 12=alpine, 13=wetland, 14=riparian, 15=saltmarsh, 17=mangrove, 21=bog
      if (k === 0 || k === 2 || k === 17) evg += w
      if (k === 0 || k === 17) trp += w
      if (k === 1 || k === 14) dec += w
      if (k === 3 || k === 4 || k === 11 || k === 12 || k === 13 || k === 15 || k === 21) grs += w
      else if (k === 5) grs += w * .45
    }
    if (!total) continue

    gR /= total; gG /= total; gB /= total
    cR /= total; cG /= total; cB /= total
    sR /= total; sG /= total; sB /= total
    cushion /= total
    evg /= total; dec /= total; grs /= total; trp /= total

    const timberline = 2130 + unit((site.annualC + 8) / 33) * 1450
    const habitat = unit((site.warmC - 5.5) / 7) * unit((timberline + 180 - site.elevationM) / 470) * (1 - unit((site.snow - .35) / .50))
    let tree = trees * habitat / total
    const shrub = shrubs / total
    const herb = herbs / total

    // 근경·지역 지도의 아고산 수림대 전이와 동일한 식.
    if (site.elevationM > 850 && site.warmC > 1 && site.warmC < 23) {
      const ecoW = rise(site.elevationM, 850, 1450) * rise(site.warmC, 1, 6) * (1 - rise(site.warmC, 17, 23))
        * rise(site.moisture, .17, .43) * rise(site.coverM, .018, .095) * (1 - rise(site.snow, .32, .83))
        * (1 - rise(site.lava, .28, .78))
      if (ecoW > .001) {
        const shelter = 1 - unit(.66 * site.wind + .34 * site.exposure)
        const thermal = rise(site.warmC, 6, 15.5)
        const soil = rise(site.coverM, .038, .44)
        const forest = .55 * thermal + .25 * soil + .25 * shelter + .09 * site.aspectWarmth - .13 * site.snow
        const woodland = rise(forest, .36, .78)
        const sub = vegetationPalette.guilds.subalpine
        const w = ecoW * (.35 + .65 * woodland) * .88
        gR = mix(gR, sub.ground[0], w); gG = mix(gG, sub.ground[1], w); gB = mix(gB, sub.ground[2], w)
        cR = mix(cR, sub.canopy[0], w); cG = mix(cG, sub.canopy[1], w); cB = mix(cB, sub.canopy[2], w)
        sR = mix(sR, sub.speck[0], w); sG = mix(sG, sub.speck[1], w); sB = mix(sB, sub.speck[2], w)
        tree = mix(tree, Math.max(tree, sub.tree * woodland), ecoW * .92)
        evg = mix(evg, 1, w)
      }
    }

    const snowCover = rise(site.snow, .55, .95) * (1 - .50 * site.exposure)
    if (snowCover > 0) {
      const sn = vegetationPalette.guilds.bareSnow
      gR = mix(gR, sn.ground[0], snowCover); gG = mix(gG, sn.ground[1], snowCover); gB = mix(gB, sn.ground[2], snowCover)
      tree *= 1 - snowCover
    }

    // region-vegetation.ts의 공간 평균 수관·군락·점 밀도를 구면 픽셀의 대표 고유색으로 계산한다.
    const denseFloor = unit((tree - .45) * 1.4) * .24
    const canopyPotential = 1 - Math.exp(-tree * vegetationPalette.canopyContrast)
    const crownWeight = unit(canopyPotential * .69 + denseFloor)
    let r = mix(gR, cR, crownWeight)
    let g = mix(gG, cG, crownWeight)
    let b = mix(gB, cB, crownWeight)

    const openness = unit(1 - tree * 2.6)
    if (cushion > .05 && openness > .1) {
      const mat = .48 * cushion * openness * (1 - site.snow) * .42
      r = mix(r, sR, mat); g = mix(g, sG, mat); b = mix(b, sB, mat)
    }
    const speckRate = clamp(shrub * .26 + tree * .58 + (herb > .35 ? .012 : 0), .008, .105) * (1 - .75 * cushion)
    const speckMix = openness * (1 - site.snow) * speckRate * .36
    if (speckMix > 0) {
      r = mix(r, sR, speckMix); g = mix(g, sG, speckMix); b = mix(b, sB, speckMix)
    }

    albedo[3 * i] = Math.round(r)
    albedo[3 * i + 1] = Math.round(g)
    albedo[3 * i + 2] = Math.round(b)

    const vegTotal = unit(tree + shrub + herb)
    cover[i] = vegTotal * unit((vegTotal - .20) / .35)
    moisture[i] = site.moisture
    evergreen[i] = evg
    deciduous[i] = dec
    grass[i] = grs
    tropical[i] = trp
    valid[i] = 1
    filled[i] = 1
  }

  // 호수·해안 단면의 격자 내 육지 띠에서 네 모서리가 모두 수역일 때 구형 고도 램프 테두리가 비치지 않도록
  // 인접 육지 색·식생 계수를 2단계 외삽해 보조 표본으로 채운다(valid는 육지만 유지).
  const w = a.width, h = a.height
  for (let pass = 0; pass < 2; pass++) {
    const src = filled.slice()
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (src[i]) continue
      let cnt = 0, r = 0, g = 0, b = 0, cov = 0, mo = 0, ev = 0, dc = 0, gr = 0, tr = 0
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue
          const nx = (x + dx + w) % w, j = ny * w + nx
          if (!src[j]) continue
          cnt++
          r += albedo[3 * j]; g += albedo[3 * j + 1]; b += albedo[3 * j + 2]
          cov += cover[j]; mo += moisture[j]; ev += evergreen[j]; dc += deciduous[j]; gr += grass[j]; tr += tropical[j]
        }
      }
      if (!cnt) continue
      const inv = 1 / cnt
      albedo[3 * i] = Math.round(r * inv); albedo[3 * i + 1] = Math.round(g * inv); albedo[3 * i + 2] = Math.round(b * inv)
      cover[i] = cov * inv; moisture[i] = mo * inv
      evergreen[i] = ev * inv; deciduous[i] = dc * inv; grass[i] = gr * inv; tropical[i] = tr * inv
      filled[i] = 1
    }
  }

  const result: PlanetBiomes = { albedo, cover, moisture, evergreen, deciduous, grass, tropical, valid, filled }
  cache.set(a, result)
  return result
}

/**
 * 계절 토양수분·기온에 따라 구면·평면 식생의 색조를 변조한다.
 * 건기 초지·사바나는 황토로, 한랭기 온대 낙엽수림은 갈녹으로, 열대·상록수는 녹색을 유지한다.
 */
export function applySeasonalBiomeTint(
  out: Float32Array,
  soilPercent: number,
  temperatureC: number,
  baseMoisture: number,
  grass: number,
  deciduous: number,
  evergreen: number,
  tropical: number,
) {
  const soil = unit(soilPercent / 100)
  const dryGrass = grass * (1 - tropical) * rise(.32 - soil, 0, .24)
  const wetGrass = grass * rise(soil - Math.max(.35, baseMoisture), 0, .35) * rise(temperatureC, 4, 16)
  const autumn = deciduous * (1 - tropical) * rise(11 - temperatureC, 0, 12)
  const ochre = dryGrass * (1 - .50 * evergreen)
  out[0] = clamp(out[0] + ochre * 15 - wetGrass * 3 + autumn * 9, 0, 255)
  out[1] = clamp(out[1] + ochre * 4 + wetGrass * 4 - autumn * 3, 0, 255)
  out[2] = clamp(out[2] - ochre * 9 - wetGrass * 2 - autumn * 6, 0, 255)
}
