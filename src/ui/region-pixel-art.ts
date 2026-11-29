import type { ContinentalAtlas } from '../core/continental.ts'
import { regionalShelfLight } from '../core/coastal-profile.ts'
import { FIELD_CELL } from '../core/field-world.ts'
import type { regionPatch } from '../core/region.ts'
import { mod } from '../core/sphere.ts'

export type RGB = readonly [number, number, number]
export type Ramp = readonly RGB[]
type Patch = ReturnType<typeof regionPatch>

const unit = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v)
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (t: number) => t * t * (3 - 2 * t)
const rise = (x: number, lo: number, hi: number) => smooth(unit((x - lo) / (hi - lo)))

// 4×4 정렬 베이어 디더 행렬 (0..15/16). 무작위 점잡음 대신 정돈된 픽셀 아트 경계를 만든다.
const BAYER4 = new Float32Array([
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
].map(v => (v + 0.5) / 16))

export function bayer4(x: number, y: number): number {
  return BAYER4[((y & 3) << 2) | (x & 3)]
}

// 근경 field-ground.ts와 동일한 정수 해시.
export function fieldHash(x: number, y: number, seed: number): number {
  let n = Math.imul(x ^ seed, 1597334677) ^ Math.imul(y, 3812015801)
  n = Math.imul(n ^ (n >>> 16), 2246822519)
  n = Math.imul(n ^ (n >>> 13), 3266489917)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

export function dotHash(x: number, y: number, seed: number): number {
  let h = Math.imul(x ^ seed, 374761393) + Math.imul(y, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function noise2d(x: number, y: number, period: number, cell: number, seed: number, stretch = 1): number {
  const cols = Math.max(1, Math.round(period / cell))
  const gx = (x * cols) / period
  const gy = (y * stretch) / cell
  const ix = Math.floor(gx), iy = Math.floor(gy)
  const u = smooth(gx - ix), v = smooth(gy - iy)
  const j = mod(ix, cols), k = (j + 1) % cols
  const a = fieldHash(j, iy, seed)
  const b = fieldHash(k, iy, seed)
  const c = fieldHash(j, iy + 1, seed)
  const d = fieldHash(k, iy + 1, seed)
  return mix(mix(a, b, u), mix(c, d, u), v)
}

export interface MacroCover {
  grove: number
  glade: number
  mosaic: number
  mosaicKind: number
  patch: number
  /** 1×에서 2px 잔 굴곡을 걷어낸 매끈한 군락 덩어리(근경 sharedGroundCover와 같은 중심·평균 유지) */
  coarseGrove: number
  /** 근경 grove를 세계 정렬 2도트 격자에서 약 22도트 폭 텐트 필터로 다듬은 그늘·빈터 덩어리(1× 덩어리 명암용) */
  shadeGrove?: number
}

// 근경 field-ground.ts의 sharedGroundCover와 동일한 주기·시드·왜곡을 써서
// 지역 확대의 빈터·수관 무리·꽃·황금풀 군락이 근경과 같은 세계 좌표에 놓이게 한다.
// 1×에서는 6×6 격자형 군락이 사각 얼룩(위장무늬)으로 보이지 않도록 큰 유기적 왜곡(20~40도트)으로
// 생물군 경계(patch)와 덩어리(coarseGrove)를 자연스럽게 엮는다.
export function sampleMacroCover(wx: number, wy: number, worldWidth: number, seed: number, out: MacroCover): MacroCover {
  const w0 = noise2d(wx, wy, worldWidth, 52, seed + 2111, 1.12) - 0.5
  const e0 = noise2d(wx, wy, worldWidth, 42, seed + 2143, 1.15)
  const tx = mod(wx + 26 * w0, worldWidth)
  const ty = wy + 20 * (e0 - 0.5)
  const m0 = noise2d(tx, ty, worldWidth, 98, seed + 2129, 1.20)
  const grove = rise(0.72 * m0 + 0.28 * e0, 0.36, 0.68)
  const mos = noise2d(tx, ty, worldWidth, 136, seed + 2161, 1.16)
  const mosEdge = noise2d(mod(tx + 31, worldWidth), ty - 19, worldWidth, 42, seed + 2143, 1.15)
  // 큰 덩어리용 유기적 도메인 왜곡(격자 직각 무늬 제거, 경도 래핑 보존)
  const swX = noise2d(wx, wy, worldWidth, 280, seed + 2207, 1.08) - 0.5
  const swY = noise2d(mod(wx + 97, worldWidth), wy + 61, worldWidth, 250, seed + 2213, 1.14) - 0.5
  const bx = mod(wx + 160 * swX, worldWidth)
  const by = wy + 140 * swY
  const b0 = noise2d(bx, by, worldWidth, 480, seed + 2221, 1.08)
  const b1 = noise2d(mod(bx + 73, worldWidth), by - 47, worldWidth, 210, seed + 2239, 1.15)
  // 대각선 기울임이 들어간 중규모 덩어리(m0의 6×6 사각 격자감을 깨면서 평균은 유지)
  const dx = mod(wx + 52 * swX + 0.42 * wy, worldWidth)
  const dy = wy + 44 * swY
  const mOrg = noise2d(dx, dy, worldWidth, 148, seed + 2251, 1.12)
  out.grove = grove
  out.glade = 1 - grove
  out.mosaic = rise(0.74 * mos + 0.26 * mosEdge, 0.56, 0.74)
  out.mosaicKind = noise2d(wx, wy, worldWidth, 224, seed + 2179, 1.10)
  // 생물군 경계: 큰 유기적 덩어리(b0+b1)가 넓은 자연 구획을 만들고, [0,1] 전 구간으로 펴서 소수 생물군도 유지한다.
  out.patch = clamp((0.66 * b0 + 0.26 * b1 + 0.08 * mOrg - 0.22) / 0.56, 0, 1)
  // 1×용 정리된 군락 덩어리: m0 주 덩어리에 대각 유기적 중규모(mOrg)를 섞어 6×6 사각 반점을 없앤다.
  // 1× 전체 화면에서는 3도트 주기 m0가 잔 점무늬로만 보이므로, 9~30도트 주기(mOrg·b1·b0)로 큰 숲·빈터 덩어리를 세운다.
  out.coarseGrove = rise(0.42 * b1 + 0.30 * mOrg + 0.16 * b0 + 0.12 * m0, 0.26, 0.74)
  return out
}

// 타일 내 2도트 간격의 조대 격자에 MacroCover를 미리 계산해 노이즈 호출을 4배 줄인다.
// 세계 좌표 정렬(2도트 배수)을 써서 타일 경계와 경도 래핑에서 100% 동일하다.
export interface MacroGrid {
  data: Float32Array
  cols: number
  gx0: number
  gy0: number
}

const MACRO_STRIDE = 6
const MACRO_MARGIN = 5
const TENT11 = [1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1].map(v => v / 36)

export function buildMacroGrid(
  a: ContinentalAtlas,
  left: number,
  top: number,
  width: number,
  rows: number,
  density: number,
): MacroGrid {
  const fieldWorldW = a.width * FIELD_CELL
  const fieldWorldH = a.height * FIELD_CELL
  const seed = a.detailSeed
  // 다듬은 그늘 덩어리(shadeGrove)를 세계 정렬 격자점에서 계산하도록 양옆에 여백 격자를 둔다(타일 경계 무이음매).
  const gx0 = Math.floor(left / 2) - MACRO_MARGIN
  const gy0 = Math.floor(top / 2) - MACRO_MARGIN
  const gx1 = Math.floor((left + width - 1) / 2) + 1 + MACRO_MARGIN
  const gy1 = Math.floor((top + rows - 1) / 2) + 1 + MACRO_MARGIN
  const cols = gx1 - gx0 + 1
  const gRows = gy1 - gy0 + 1
  const data = new Float32Array(cols * gRows * MACRO_STRIDE)
  const tmp: MacroCover = { grove: 0, glade: 1, mosaic: 0, mosaicKind: 0, patch: 0.5, coarseGrove: 0.5 }
  for (let r = 0; r < gRows; r++) {
    const py = (gy0 + r) * 2 + 0.5
    const rawFy = (py * FIELD_CELL) / density
    const wrappedFy = a.spherical ? mod(rawFy, 2 * fieldWorldH) : clamp(rawFy, 0, fieldWorldH - 1)
    const foldF = a.spherical && wrappedFy >= fieldWorldH
    const wy = foldF ? 2 * fieldWorldH - 1 - wrappedFy : wrappedFy
    const shiftX = foldF ? fieldWorldW * 0.5 : 0
    for (let c = 0; c < cols; c++) {
      const px = (gx0 + c) * 2 + 0.5
      const wx = mod((px * FIELD_CELL) / density + shiftX, fieldWorldW)
      sampleMacroCover(wx, wy, fieldWorldW, seed, tmp)
      const o = (r * cols + c) * MACRO_STRIDE
      data[o] = tmp.grove
      data[o + 1] = tmp.mosaic
      data[o + 2] = tmp.mosaicKind
      data[o + 3] = tmp.patch
      data[o + 4] = tmp.coarseGrove
    }
  }
  // 근경 grove 덩어리를 11×11 격자점(약 22도트) 텐트 필터로 다듬어 1× 그늘·빈터 큰 덩어리로 쓴다.
  const tmpRow = new Float32Array(cols * gRows)
  for (let r = 0; r < gRows; r++) {
    for (let c = MACRO_MARGIN; c < cols - MACRO_MARGIN; c++) {
      let v = 0
      for (let k = -MACRO_MARGIN; k <= MACRO_MARGIN; k++) v += data[(r * cols + c + k) * MACRO_STRIDE] * TENT11[k + MACRO_MARGIN]
      tmpRow[r * cols + c] = v
    }
  }
  for (let r = MACRO_MARGIN; r < gRows - MACRO_MARGIN; r++) {
    for (let c = MACRO_MARGIN; c < cols - MACRO_MARGIN; c++) {
      let v = 0
      for (let k = -MACRO_MARGIN; k <= MACRO_MARGIN; k++) v += tmpRow[(r + k) * cols + c] * TENT11[k + MACRO_MARGIN]
      data[(r * cols + c) * MACRO_STRIDE + 5] = v
    }
  }
  return { data, cols, gx0, gy0 }
}

export function lookupMacroGrid(g: MacroGrid, px: number, py: number, out: MacroCover): void {
  const ux = (px - 0.5) * 0.5 - g.gx0
  const uy = (py - 0.5) * 0.5 - g.gy0
  const ix = Math.floor(ux), iy = Math.floor(uy)
  const fx = ux - ix, fy = uy - iy
  const o00 = (iy * g.cols + ix) * MACRO_STRIDE
  const o10 = o00 + MACRO_STRIDE
  const o01 = o00 + g.cols * MACRO_STRIDE
  const o11 = o01 + MACRO_STRIDE
  const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy
  const d = g.data
  const grove = d[o00] * w00 + d[o10] * w10 + d[o01] * w01 + d[o11] * w11
  out.grove = grove
  out.glade = 1 - grove
  out.mosaic = d[o00 + 1] * w00 + d[o10 + 1] * w10 + d[o01 + 1] * w01 + d[o11 + 1] * w11
  out.mosaicKind = d[o00 + 2] * w00 + d[o10 + 2] * w10 + d[o01 + 2] * w01 + d[o11 + 2] * w11
  out.patch = d[o00 + 3] * w00 + d[o10 + 3] * w10 + d[o01 + 3] * w01 + d[o11 + 3] * w11
  out.coarseGrove = d[o00 + 4] * w00 + d[o10 + 4] * w10 + d[o01 + 4] * w01 + d[o11 + 4] * w11
  out.shadeGrove = d[o00 + 5] * w00 + d[o10 + 5] * w10 + d[o01 + 5] * w01 + d[o11 + 5] * w11
}

// 근경 field-mire.ts의 습지 골·둔덕 주기와 맞춘 세계 좌표 습지 미세지형(0=깊은 젖은 골, 1=마른 둔덕).
// zoomT=0(1×)에서는 잔 1.7도트 결(s1)을 줄여 큰 습지 골·둔덕 덩어리가 먼저 읽히게 한다.
export function sampleMireHeight(wx: number, wy: number, worldWidth: number, seed: number, zoomT = 1): number {
  const s0 = noise2d(wx, wy, worldWidth, 53, seed + 1201, 1.25)
  const s1 = zoomT > 0.1 ? noise2d(wx, wy, worldWidth, 27, seed + 1213, 1.45) : s0
  const gb = noise2d(wx, wy, worldWidth, 37, seed + 1249, 1.10)
  const gv = noise2d(mod(wx + 19 * gb, worldWidth), wy, worldWidth, 83, seed + 1237, 1.15)
  const runnel = 1 - Math.abs(2 * gv - 1)
  const fineW = mix(0.08, 0.34, zoomT)
  return clamp((0.90 - fineW) * s0 + fineW * s1 + 0.10 - 0.28 * runnel * runnel * runnel, 0, 1)
}

// 근경 실측(SI1/EI1/SI2/EI2/SM1/SM2/EM1/EM2/SW1/SW2/EW1/EW2/SC1/SC2/EC1/EC2)에서
// 직접 추출한 생물군별 제한 픽셀 아트 팔레트 (어두운 그늘 → 밝은 양지).
export const PIXEL_RAMPS = {
  // 온대·냉대·아고산 침엽·혼합림 (SI1/EI1 근경 평균 [71, 81, 57], 차분한 침엽 녹색 + 따뜻한 양지 빈터)
  forest: [
    [35, 44, 36],  // 0: 수관 아래 짙은 그늘
    [51, 61, 45],  // 1: 어두운 수관 하부
    [66, 76, 54],  // 2: 중간 침엽 수관
    [82, 92, 64],  // 3: 햇빛 든 수관 윗면
    [102, 111, 76], // 4: 양지 빈터 이끼·풀
    [124, 132, 88], // 5: 밝은 빈터 빛웅덩이
  ] as Ramp,
  // 열대 상록림·맹그로브
  tropical: [
    [32, 42, 34],
    [47, 57, 43],
    [62, 72, 51],
    [77, 87, 60],
    [96, 105, 71],
    [116, 124, 83],
  ] as Ramp,
  // 중습 초지·온대 평원·사바나 (SI2/EI2/EC1 근경 실측: 따뜻한 올리브·황록 풀 카펫, G-R ≈ 7)
  meadow: [
    [47, 55, 40],  // 0: 덤불 아래 짙은 그늘
    [67, 74, 51],  // 1: 그늘 풀결·어두운 관목 하부
    [85, 93, 62],  // 2: 중간 풀 카펫
    [110, 117, 76], // 3: 밝은 초지 풀
    [126, 132, 84], // 4: 양지 황록 초지
    [144, 149, 93], // 5: 햇빛 든 밝은 풀끝
  ] as Ramp,
  // 건조 관목지·반건조 사바나
  dryPlain: [
    [64, 59, 46],
    [85, 78, 58],
    [106, 96, 70],
    [126, 114, 84],
    [146, 132, 98],
    [164, 149, 112],
  ] as Ramp,
  // 습지·이탄지 (SW1/SW2/EW1/EW2 근경 실측: [87..101, 99..106, 65..74])
  wetland: [
    [48, 57, 41],  // 0: 젖은 이탄 골 바닥
    [66, 76, 51],  // 1: 물이끼 골
    [86, 97, 64],  // 2: 사초·습지 풀
    [106, 113, 76], // 3: 밝은 습지 풀
    [127, 130, 90], // 4: 마른 이탄 둔덕 초지
    [145, 145, 104], // 5: 밝은 둔덕 흙·사초
  ] as Ramp,
  // 고산 암반·노출 기반암·균열지 (SM2/EM1/EM2 근경 실측: [103..118, 99..111, 80..98])
  rock: [
    [63, 59, 50],  // 0: 절리·암벽 아래 깊은 그늘
    [82, 78, 66],  // 1: 그늘진 암면
    [99, 94, 80],  // 2: 중간 풍화 암반·고산 토양
    [116, 110, 95], // 3: 밝은 암석 블록
    [133, 126, 109], // 4: 햇빛 받는 능선·암반 턱
    [150, 143, 125], // 5: 밝은 화강암·석회암 모서리
  ] as Ramp,
  // 화산·현무암 암반
  lava: [
    [46, 45, 42],
    [64, 62, 58],
    [84, 81, 75],
    [104, 100, 92],
    [124, 119, 110],
    [144, 139, 129],
  ] as Ramp,
  // 모래·사구·해빈·염전 (SC1 근경 실측)
  sand: [
    [88, 80, 63],  // 0: 젖은 물가 모래·자갈
    [108, 99, 79], // 1: 그늘 모래·자갈
    [128, 116, 92], // 2: 중간 모래
    [146, 132, 105], // 3: 밝은 마른 모래
    [164, 148, 118], // 4: 햇빛 든 모래 마루
  ] as Ramp,
  // 고산·극지 적설 (SM1 근경 실측: [168, 167, 156] ~ [194, 199, 190], 중립 백회색)
  snow: [
    [154, 156, 152], // 0: 그늘진 눈면
    [175, 177, 170], // 1: 얇은 눈·반그늘 눈
    [193, 195, 185], // 2: 평평한 설면
    [208, 210, 200], // 3: 햇빛 든 밝은 설면
  ] as Ramp,
} as const

// 생태 색 악센트 (근경 field-ground.ts 원색에서 추출)
export const ACCENT_COLORS = {
  shrubWarmTop: [104, 83, 55] as RGB,
  shrubGreenTop: [74, 86, 54] as RGB,
  shrubShadow: [41, 51, 38] as RGB,
  goldenGrass: [[134, 128, 70], [150, 143, 78], [166, 157, 86]] as Ramp,
  russetGrass: [[116, 84, 54], [136, 98, 61], [154, 112, 68]] as Ramp,
  redSphagnum: [[116, 66, 48], [138, 78, 54]] as Ramp,
  leafLitter: [[80, 64, 46], [102, 78, 50]] as Ramp,
  flowers: [
    [210, 186, 80],
    [216, 216, 194],
    [162, 174, 204],
    [194, 130, 114],
  ] as Ramp,
  alpineTuft: [[72, 80, 54], [88, 96, 64]] as Ramp,
} as const

// 근경 수면 실측(SC1/SC2/EC2/EW2)에서 추출한 4단계 수심 팔레트 + 물가 1도트 밝은 테.
export const WATER_PALETTE = {
  // 바다·하구 (얕은 밝은 청록 → 대륙붕 청록 → 중심해 청남 → 심해 남색)
  sea: [
    [52, 121, 112], // 0: 얕은 연안 청록
    [40, 105, 103], // 1: 대륙붕 청록
    [30, 84, 95],   // 2: 중심해 청남
    [22, 65, 85],   // 3: 깊은 외해 남색
  ] as Ramp,
  // 담수 하천·호수
  fresh: [
    [54, 124, 114], // 0: 얕은 여울 밝은 청록
    [42, 108, 105], // 1: 본류 청록
    [31, 88, 97],   // 2: 깊은 수로 청남
    [23, 68, 87],   // 3: 깊은 소 남색
  ] as Ramp,
  // 물가 1도트 밝은 테 (근경 물선 거품·얕은 모래 비침)
  seaRim: [98, 140, 128] as RGB,
  freshRim: [102, 144, 132] as RGB,
  glintLift: [15, 19, 15] as RGB,
} as const

/**
 * 연속 스칼라 t ∈ [0, 1]을 제한 팔레트의 이산 인덱스로 변환한다.
 * 좁은 경계(ditherBand)에서만 4×4 베이어 디더를 적용해 매끈한 그라데이션·넓은 바둑판 없이 픽셀 덩어리 경계를 만든다.
 */
export function ditherStep(t: number, steps: number, dotX: number, dotY: number, ditherBand = 0.16): number {
  const maxIdx = steps - 1
  const scaled = clamp(t, 0, 1) * maxIdx
  const base = Math.floor(scaled)
  if (base >= maxIdx) return maxIdx
  const frac = scaled - base
  const half = ditherBand * 0.5
  if (frac <= 0.5 - half) return base
  if (frac >= 0.5 + half) return base + 1
  const local = (frac - (0.5 - half)) / ditherBand
  return local > bayer4(dotX, dotY) ? base + 1 : base
}

/**
 * 지형 법선 음영(rawRelief)을 뚜렷한 양자화 빛·그늘 면으로 나눈다.
 * 완만한 구릉(EI2·EI1·SC2의 ±2~14)과 급한 산지(EM1·EM2·SM1의 ±14~45) 모두
 * 1× 전체 화면에서 능선과 골이 변경 전 이상으로 선명하게 읽히도록 진폭과 경계를 잡는다.
 */
export function quantizeRelief(rawRelief: number, dotX: number, dotY: number): number {
  // ditherStep의 베이어 위상과 어긋나게(+2, +1) 배치해 급경사 암반에서 등고선 무아레 점고리가 생기지 않게 한다.
  const b = (bayer4(dotX + 2, dotY + 1) - 0.5) * 1.4
  const r = rawRelief + b
  if (r < -22) return -36
  if (r < -13.5) return -25
  if (r < -6.5) return -16
  if (r < -1.7) return -8
  if (r <= 1.7) return 0
  if (r <= 6.5) return 8
  if (r <= 13.5) return 16
  if (r <= 22) return 25
  return 36
}

/**
 * 숲·관목의 1–3도트 수관 픽셀 무리(밝은 위·어두운 아래)를 세계 정렬 3×3 격자에서 빠르게 판정한다.
 * 수관 반경이 1도트이므로 픽셀이 속한 칸과 맞닿은 최대 4칸만 검사한다(9칸 전수 대비 3~4배 고속).
 * 반환값: 0=없음(빈터/바닥), 1=수관 아래 그림자, 2=수관 몸통(중간/어두움), 3=수관 밝은 윗면.
 */
export function sampleCrownStamp(
  dotX: number,
  dotY: number,
  wrapW: number,
  densityProb: number,
  seed: number,
): number {
  if (densityProb <= 0.02) return 0
  const cx = Math.floor(dotX / 3)
  const cy = Math.floor(dotY / 3)
  const lx = dotX - cx * 3
  const ly = dotY - cy * 3
  const cellsX = Math.max(1, Math.floor(wrapW / 3))
  const dx0 = lx === 0 ? -1 : 0
  const dx1 = lx === 2 ? 1 : 0
  const dy0 = ly === 0 ? -1 : 0
  const dy1 = ly === 2 ? 1 : 0
  let best = 0
  for (let dy = dy0; dy <= dy1; dy++) {
    const ncy = cy + dy
    for (let dx = dx0; dx <= dx1; dx++) {
      const ncx = mod(cx + dx, cellsX)
      const h0 = dotHash(ncx, ncy, seed)
      if (h0 >= densityProb) continue
      const h1 = dotHash(ncx, ncy, seed ^ 911)
      const h2 = dotHash(ncx, ncy, seed ^ 1777)
      const tx = (cx + dx) * 3 + Math.floor(h1 * 3)
      const ty = ncy * 3 + Math.floor(h2 * 3)
      const rx = dotX - tx
      const ry = dotY - ty
      if (rx < -1 || rx > 1 || ry < -1 || ry > 1) continue
      const big = h0 < densityProb * 0.58
      let part = 0
      if (big) {
        if (rx === 0 && ry === -1) part = 3 // 밝은 위
        else if (ry === 0 && (rx === 0 || (rx === -1 && h1 > 0.30) || (rx === 1 && h2 > 0.42))) part = rx === -1 ? 3 : 2
        else if (ry === 1 && (rx === 0 || (rx === 1 && h1 > 0.46))) part = 1 // 어두운 아래 그림자
      } else {
        if (rx === 0 && ry === 0) part = 3
        else if (rx === 0 && ry === 1) part = 1
        else if (rx === -1 && ry === 0 && h2 > 0.52) part = 2
      }
      if (part > best) {
        best = part
        if (best === 3) return 3
      }
    }
  }
  return best
}

/**
 * 1–2도트 관목 픽셀 무리(초지·평원·사바나·사주용).
 * 반환값: 0=없음, 1=아래 그림자, 2=관목 윗면.
 */
export function sampleShrubStamp(
  dotX: number,
  dotY: number,
  wrapW: number,
  densityProb: number,
  seed: number,
): number {
  if (densityProb <= 0.015) return 0
  const cx = Math.floor(dotX / 3)
  const cy = Math.floor(dotY / 3)
  const lx = dotX - cx * 3
  const ly = dotY - cy * 3
  const cellsX = Math.max(1, Math.floor(wrapW / 3))
  const dx0 = lx === 0 ? -1 : 0
  const dx1 = lx === 2 ? 1 : 0
  const dy0 = ly === 0 ? -1 : 0
  let best = 0
  for (let dy = dy0; dy <= 0; dy++) {
    const ncy = cy + dy
    for (let dx = dx0; dx <= dx1; dx++) {
      const ncx = mod(cx + dx, cellsX)
      const h0 = dotHash(ncx, ncy, seed)
      if (h0 >= densityProb) continue
      const h1 = dotHash(ncx, ncy, seed ^ 613)
      const h2 = dotHash(ncx, ncy, seed ^ 1229)
      const tx = (cx + dx) * 3 + Math.floor(h1 * 3)
      const ty = ncy * 3 + Math.floor(h2 * 3)
      const rx = dotX - tx
      const ry = dotY - ty
      if (ry === 0 && (rx === 0 || (rx === 1 && h1 > 0.56))) {
        return 2
      } else if (ry === 1 && rx === 0) {
        best = 1
      }
    }
  }
  return best
}

/**
 * 수역(바다·호수·하천·하구)과 해빈·강변 띠를 근경과 같은 픽셀 아트 스타일로 채색한다.
 * - 물: 얕은 밝은 청록 → 깊은 남색 4단계 양자화 + 좁은 베이어 디더 + 물가 1도트 밝은 테 + 잔물결 점
 * - 마른 물가(해빈·모래톱): 4~5단계 모래·자갈 픽셀 팔레트 + 물선 바로 위 1도트 젖은 모래 테
 */
export function paintRegionWater(a: ContinentalAtlas, p: Patch): void {
  const { left, top, width, density } = p.grid
  const rows = p.waterKind.length / width
  const wrapW = a.width * density
  const worldHeight = a.height * density
  const fieldWorldW = a.width * FIELD_CELL
  const seed = a.detailSeed
  let shelfLight: ReturnType<typeof regionalShelfLight> | undefined
  const mcScratch: MacroCover = { grove: 0, glade: 1, mosaic: 0, mosaicKind: 0, patch: 0.5, coarseGrove: 0.5 }

  const isDryAt = (x: number, y: number): boolean => {
    if (x < 0 || x >= width || y < 0 || y >= rows) return false
    return p.waterKind[y * width + x] === 0
  }

  const isWaterAt = (x: number, y: number): boolean => {
    if (x < 0 || x >= width || y < 0 || y >= rows) return false
    return p.waterKind[y * width + x] !== 0
  }

  for (let row = 0; row < rows; row++) {
    const py = top + row
    const wrappedY = a.spherical ? mod(py, 2 * worldHeight) : clamp(py, 0, worldHeight - 1)
    const fold = a.spherical && wrappedY >= worldHeight
    const dotY = fold ? 2 * worldHeight - 1 - wrappedY : wrappedY
    for (let col = 0; col < width; col++) {
      const i = row * width + col
      const kind = p.waterKind[i]
      const px = left + col
      const dotX = mod(px + (fold ? wrapW >> 1 : 0), wrapW)
      const k = 4 * i

      if (kind !== 0) {
        // 1. 물가 1도트 밝은 테 판정.
        //    타일 경계(1px 외곽)에서는 얕은 평저 하천에서 bank.access 오탐을 막기 위해
        //    바다(shoreLevel > -1.0)와 하천 외곽(proximity > -0.85)만 보수적으로 보조한다.
        const onBorder = col === 0 || col === width - 1 || row === 0 || row === rows - 1
        let rim = isDryAt(col - 1, row) || isDryAt(col + 1, row) || isDryAt(col, row - 1) || isDryAt(col, row + 1)
        if (!rim && onBorder) {
          if (kind === 1) rim = p.shoreLevel[i] > -1.0 && p.shoreLevel[i] <= 0.1
          else if (kind === 2) rim = p.waterDepth[i] < 0.055
          else rim = p.proximity[i] > -0.75 && p.proximity[i] <= 0.05
        }

        // 2. 연속 수심/대륙붕 투과도 계산 (기존 대륙붕 해안 곡선·무격자 특성 유지)
        let depthT = p.waterDepth[i]
        if (a.margin && kind === 1) {
          shelfLight ??= regionalShelfLight(a, left, top, width, rows, density)
          const transmission = shelfLight(col, row)
          depthT = 1 - transmission * (0.76 + 0.24 * (1 - depthT))
        }
        const dCurve = kind === 1 ? unit(Math.pow(clamp(depthT, 0, 1), 0.78)) : unit(Math.pow(clamp(depthT, 0, 1), 0.74))
        const ramp = kind === 1 ? WATER_PALETTE.sea : WATER_PALETTE.fresh

        let r: number, g: number, b: number
        if (rim) {
          const rimCol = kind === 1 ? WATER_PALETTE.seaRim : WATER_PALETTE.freshRim
          const calm = clamp(dCurve * 0.50, 0, 0.42)
          const shallow = ramp[0]
          r = Math.round(mix(rimCol[0], shallow[0], calm))
          g = Math.round(mix(rimCol[1], shallow[1], calm))
          b = Math.round(mix(rimCol[2], shallow[2], calm))
        } else {
          // 4단계 수심 양자화 + 좁은 정렬 베이어 디더
          const band = ditherStep(dCurve, ramp.length, dotX, dotY, 0.18)
          const base = ramp[band]
          r = base[0]; g = base[1]; b = base[2]

          // 잔잔한 1–2도트 수평 픽셀 물결 반짝임
          const wCellX = dotX >> 1
          const hWave = dotHash(wCellX, dotY, seed ^ 3109)
          const glintRate = band === 0 ? 0.044 : band === 1 ? 0.028 : 0.018
          if (hWave < glintRate) {
            if (band > 0) {
              const up = ramp[band - 1]
              r = up[0]; g = up[1]; b = up[2]
            } else {
              r = Math.min(255, r + WATER_PALETTE.glintLift[0])
              g = Math.min(255, g + WATER_PALETTE.glintLift[1])
              b = Math.min(255, b + WATER_PALETTE.glintLift[2])
            }
          }
        }
        p.rgba[k] = r
        p.rgba[k + 1] = g
        p.rgba[k + 2] = b
        p.rgba[k + 3] = 255
        continue
      }

      // 3. 마른 해빈(shoreLevel <= 2.5m) 및 강변 자갈·모래톱(proximity <= 0.035*density):
      const isBeach = p.shoreLevel[i] <= 2.5
      const isBank = p.proximity[i] <= density * 0.035
      if (!isBeach && !isBank) continue

      const touchesWater =
        isWaterAt(col - 1, row) || isWaterAt(col + 1, row) || isWaterAt(col, row - 1) || isWaterAt(col, row + 1)
      const hSand = dotHash(dotX, dotY, seed ^ 4217)
      const sandRamp = PIXEL_RAMPS.sand
      const origR = p.rgba[k], origG = p.rgba[k + 1], origB = p.rgba[k + 2]
      const origLuma = 0.2126 * origR + 0.7152 * origG + 0.0722 * origB
      const rel = -(p.normalEast[i] * 0.65 - p.normalNorth[i]) * 75
      const qLuma = quantizeRelief(rel, dotX, dotY)
      let toneT = clamp((origLuma - 90) / 96 + qLuma * 0.008 + (hSand - 0.5) * 0.14, 0, 1)
      if (touchesWater) toneT = Math.max(0, toneT - 0.34)
      const idx = ditherStep(toneT, sandRamp.length, dotX, dotY, 0.16)
      let sr = sandRamp[idx][0], sg = sandRamp[idx][1], sb = sandRamp[idx][2]
      const cool = clamp((origB - origR + 28) / 36, 0, 0.55)
      if (cool > 0.08) {
        sr = Math.round(mix(sr, origR, cool * 0.45))
        sg = Math.round(mix(sg, origG, cool * 0.45))
        sb = Math.round(mix(sb, origB, cool * 0.45))
      }
      // 모래 사주 위 1–2도트 연안 관목 포기 (SC1 사주의 해안 관목 반영)
      if (!touchesWater && isBeach && p.shoreLevel[i] > 0.85) {
        const wx = ((px + 0.5) / density) * FIELD_CELL
        const wy = ((py + 0.5) / density) * FIELD_CELL
        sampleMacroCover(mod(wx, fieldWorldW), wy, fieldWorldW, seed, mcScratch)
        const coastalShrub = sampleShrubStamp(dotX, dotY, wrapW, 0.12 + 0.26 * mcScratch.grove, seed ^ 5107)
        if (coastalShrub === 2) {
          sr = 66; sg = 80; sb = 50
        } else if (coastalShrub === 1) {
          sr = 44; sg = 54; sb = 38
        }
      }
      p.rgba[k] = sr
      p.rgba[k + 1] = sg
      p.rgba[k + 2] = sb
      p.rgba[k + 3] = 255
    }
  }
}

/**
 * 기상 관측 모드(regionWeather)용 4단계 수심 양자화 + 1도트 물가 밝은 테.
 */
export function stylizeWeatherWater(
  out: Float64Array,
  depth01: number,
  kind: number,
  isRim: boolean,
  dotX: number,
  dotY: number,
  plume: number,
  glint: number,
  iceCover: number,
): void {
  const ramp = kind === 1 ? WATER_PALETTE.sea : WATER_PALETTE.fresh
  const dCurve = kind === 1 ? unit(Math.pow(clamp(depth01, 0, 1), 0.78)) : unit(Math.pow(clamp(depth01, 0, 1), 0.74))
  let r: number, g: number, b: number
  if (isRim) {
    const rim = kind === 1 ? WATER_PALETTE.seaRim : WATER_PALETTE.freshRim
    const shallow = ramp[0]
    const calm = clamp(dCurve * 0.5, 0, 0.42)
    r = mix(rim[0], shallow[0], calm)
    g = mix(rim[1], shallow[1], calm)
    b = mix(rim[2], shallow[2], calm)
  } else {
    const band = ditherStep(dCurve, ramp.length, dotX, dotY, 0.18)
    r = ramp[band][0]; g = ramp[band][1]; b = ramp[band][2]
  }
  if (plume > 0.04) {
    const pStep = Math.round(clamp(plume, 0, 1) * 3) / 3
    r = mix(r, 128, pStep * 0.48)
    g = mix(g, 134, pStep * 0.28)
    b = mix(b, 102, pStep * 0.36)
  }
  const gStep = glint > 10 ? 16 : glint > 4 ? 8 : glint < -3 ? -6 : 0
  r += gStep; g += gStep; b += gStep * 0.9
  if (iceCover > 0) {
    const ic = ditherStep(iceCover, 4, dotX, dotY, 0.18) / 3
    r += (204 - r) * ic; g += (219 - g) * ic; b += (218 - b) * ic
  }
  out[0] = r; out[1] = g; out[2] = b
}
