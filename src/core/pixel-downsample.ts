/**
 * 픽셀 아트 보존형 2:1 축소 모듈 (DOM/Canvas 비의존, 워커 실행 가능).
 *
 * 지각 군집 우세 평균(Perceptual Dominant-Cluster OKLab Mix):
 * - 2×2 블록 내 색차가 작은 균질 면(물 수심·양지·그늘 내부)은 OKLab에서 부드럽게 평균해
 *   노이즈나 계단 없이 그라데이션을 보존한다.
 * - 물/자갈톱, 숲/빈터 등 서로 다른 재질이 맞닿는 경계(3+1 또는 2+2)에서는 우세 군집만
 *   평균해 경계선의 탁한 회색 혼색을 차단한다.
 * - 2+2 동률 경계에서는 4×4 주변 문맥 지지도로 큰 덩어리의 연속성을 따르며, 완전 대칭일 때만
 *   좌표 패리티로 편향 없는 선택을 수행한다.
 * - 군집 내 평균으로 소실되는 미세 채도를 군집 RMS 채도 기준으로 복원한다.
 */

export interface PixelBuffer {
  readonly width: number
  readonly height: number
  readonly data: Uint8ClampedArray
}

export interface PixelDownsampleOptions {
  /** 출력 픽셀 기준 세계/타일 원점 X (2:2 완전 대칭 경계의 타일 경계 일관성 유지용). */
  readonly originX?: number
  /** 출력 픽셀 기준 세계/타일 원점 Y (2:2 완전 대칭 경계의 타일 경계 일관성 유지용). */
  readonly originY?: number
}

// 경계 분리 기준(정규화 redmean 색차 제곱, 대략 OKLab ΔE 12~14 수준)
const CLUSTER_SIGMA2 = 0.016
const UNIFORM_MAX_D2 = CLUSTER_SIGMA2 * 0.75
const INV_CLUSTER_SIGMA2 = 1 / CLUSTER_SIGMA2
const INV_INNER_SIGMA2 = 1 / (CLUSTER_SIGMA2 * 0.65)
const INV_CONTEXT_SIGMA2 = 1 / (CLUSTER_SIGMA2 * 1.4)
const MAX_MEMBER_D2 = CLUSTER_SIGMA2 * 1.35

const SRGB_TO_LIN = new Float32Array(256)
for (let i = 0; i < 256; i++) {
  const c = i / 255
  SRGB_TO_LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function linToSrgbByte(c: number): number {
  if (c <= 0) return 0
  if (c >= 1) return 255
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
  const v = Math.round(s * 255)
  return v < 0 ? 0 : v > 255 ? 255 : v
}

function fastColorDist2(
  r1: number, g1: number, b1: number,
  r2: number, g2: number, b2: number,
): number {
  const dr = r1 - r2
  const dg = g1 - g2
  const db = b1 - b2
  const rMean = (r1 + r2) * 0.5
  return ((2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db) / (9 * 255 * 255)
}

function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// GC 부담을 없애기 위해 블록 내 4픽셀용 고정 작업 버퍼를 재사용한다.
const labL = new Float64Array(4)
const labA = new Float64Array(4)
const labB = new Float64Array(4)
const d2Mat = new Float64Array(16)
const coh = new Float64Array(4)
const blkIdx = new Int32Array(4)

function fillBlockOklab(src: Uint8ClampedArray): void {
  for (let k = 0; k < 4; k++) {
    const i = blkIdx[k]
    const lr = SRGB_TO_LIN[src[i]]
    const lg = SRGB_TO_LIN[src[i + 1]]
    const lb = SRGB_TO_LIN[src[i + 2]]
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
    labL[k] = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
    labA[k] = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
    labB[k] = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  }
}

function writeOklabPixel(
  out: Uint8ClampedArray,
  o: number,
  L: number,
  A: number,
  B: number,
  alpha: number,
): void {
  const l_ = L + 0.3963377774 * A + 0.2158037573 * B
  const m_ = L - 0.1055613458 * A - 0.0638541728 * B
  const s_ = L - 0.0894841775 * A - 1.2914855480 * B
  const l = l_ * l_ * l_
  const m = m_ * m_ * m_
  const s = s_ * s_ * s_
  const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  out[o] = linToSrgbByte(lr)
  out[o + 1] = linToSrgbByte(lg)
  out[o + 2] = linToSrgbByte(lb)
  out[o + 3] = alpha
}

function downsampleCore(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  originX: number,
  originY: number,
): PixelBuffer {
  if (w <= 0 || h <= 0) return { width: 0, height: 0, data: new Uint8ClampedArray(0) }
  if (src.length < w * h * 4) {
    throw new RangeError(`Expected at least ${w * h * 4} RGBA bytes, got ${src.length}`)
  }
  if (w === 1 && h === 1) {
    return { width: 1, height: 1, data: new Uint8ClampedArray(src.subarray(0, 4)) }
  }

  const dw = Math.max(1, w >> 1)
  const dh = Math.max(1, h >> 1)
  const out = new Uint8ClampedArray(dw * dh * 4)

  for (let y = 0; y < dh; y++) {
    const sy0 = y << 1
    const sy1 = sy0 + 1 < h ? sy0 + 1 : sy0
    const row0 = sy0 * w
    const row1 = sy1 * w
    for (let x = 0; x < dw; x++) {
      const sx0 = x << 1
      const sx1 = sx0 + 1 < w ? sx0 + 1 : sx0
      blkIdx[0] = (row0 + sx0) << 2
      blkIdx[1] = (row0 + sx1) << 2
      blkIdx[2] = (row1 + sx0) << 2
      blkIdx[3] = (row1 + sx1) << 2

      const o = (y * dw + x) << 2
      const a0 = src[blkIdx[0] + 3]
      const a1 = src[blkIdx[1] + 3]
      const a2 = src[blkIdx[2] + 3]
      const a3 = src[blkIdx[3] + 3]
      const totalAlpha = a0 + a1 + a2 + a3
      if (totalAlpha === 0) {
        out[o] = 0; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 0
        continue
      }

      let maxD2 = 0
      d2Mat.fill(0)
      for (let a = 0; a < 4; a++) {
        const ia = blkIdx[a]
        const ra = src[ia], ga = src[ia + 1], ba = src[ia + 2]
        for (let b = a + 1; b < 4; b++) {
          const ib = blkIdx[b]
          const d2 = fastColorDist2(ra, ga, ba, src[ib], src[ib + 1], src[ib + 2])
          d2Mat[(a << 2) | b] = d2
          d2Mat[(b << 2) | a] = d2
          if (d2 > maxD2) maxD2 = d2
        }
      }

      fillBlockOklab(src)

      if (maxD2 <= UNIFORM_MAX_D2) {
        // 균질한 면: 알파 가중 OKLab 평균 + 미세 채도 복원
        let L = 0, A = 0, B = 0, c2Sum = 0
        for (let k = 0; k < 4; k++) {
          const aw = src[blkIdx[k] + 3]
          if (aw === 0) continue
          const lk = labL[k], ak = labA[k], bk = labB[k]
          L += lk * aw
          A += ak * aw
          B += bk * aw
          c2Sum += (ak * ak + bk * bk) * aw
        }
        const invA = 1 / totalAlpha
        L *= invA; A *= invA; B *= invA
        const avgC = Math.hypot(A, B)
        const rmsC = Math.sqrt(c2Sum * invA)
        if (avgC > 0.004 && rmsC > avgC) {
          const boost = Math.min(1.12, 1 + 0.55 * (rmsC / avgC - 1))
          A *= boost; B *= boost
        }
        writeOklabPixel(out, o, L, A, B, (totalAlpha + 2) >> 2)
        continue
      }

      // 경계 블록: 각 픽셀의 군집 결속도(알파 반영) 계산
      let bestA = 0
      for (let a = 0; a < 4; a++) {
        let s = 0
        const aa = src[blkIdx[a] + 3]
        if (aa > 0) {
          for (let b = 0; b < 4; b++) {
            const ab = src[blkIdx[b] + 3]
            if (ab === 0) continue
            s += (ab / 255) * Math.exp(-d2Mat[(a << 2) | b] * INV_CLUSTER_SIGMA2)
          }
        }
        coh[a] = s
        if (s > coh[bestA]) bestA = a
      }

      // 반대편 군집 검출 (2+2 대칭 경계 판정)
      let farB = bestA
      let farD2 = -1
      for (let k = 0; k < 4; k++) {
        if (src[blkIdx[k] + 3] === 0) continue
        const d2 = d2Mat[(bestA << 2) | k]
        if (d2 > farD2) { farD2 = d2; farB = k }
      }

      let winner = bestA
      if (farD2 > CLUSTER_SIGMA2 && Math.abs(coh[bestA] - coh[farB]) < 0.22) {
        // 4×4 외곽 12픽셀 문맥 지지도로 큰 덩어리 연속성을 유지한다.
        const ia = blkIdx[bestA], ib = blkIdx[farB]
        const ra = src[ia], ga = src[ia + 1], ba = src[ia + 2]
        const rb = src[ib], gb = src[ib + 1], bb = src[ib + 2]
        let supA = 0, supB = 0
        for (let oy = -1; oy <= 2; oy++) {
          const ny = sy0 + oy < 0 ? 0 : sy0 + oy >= h ? h - 1 : sy0 + oy
          const nRow = ny * w
          for (let ox = -1; ox <= 2; ox++) {
            if (ox >= 0 && ox <= 1 && oy >= 0 && oy <= 1) continue
            const nx = sx0 + ox < 0 ? 0 : sx0 + ox >= w ? w - 1 : sx0 + ox
            const ni = (nRow + nx) << 2
            const na = src[ni + 3]
            if (na === 0) continue
            const nr = src[ni], ng = src[ni + 1], nb = src[ni + 2]
            const naW = na / 255
            supA += naW * Math.exp(-fastColorDist2(nr, ng, nb, ra, ga, ba) * INV_CONTEXT_SIGMA2)
            supB += naW * Math.exp(-fastColorDist2(nr, ng, nb, rb, gb, bb) * INV_CONTEXT_SIGMA2)
          }
        }
        if (Math.abs(supA - supB) > 0.35) {
          winner = supA >= supB ? bestA : farB
        } else {
          // 완전 대칭 경계: 위치 패리티로 덩어리 중심 편향을 방지한다.
          const pickBright = (((x + originX + y + originY) & 1) === 0)
          const la = luma(ra, ga, ba)
          const lb = luma(rb, gb, bb)
          winner = (pickBright ? la >= lb : la < lb) ? bestA : farB
        }
      }

      // 승자 군집 소속 픽셀만 가중 평균해 이질 재질의 탁한 혼색을 막는다.
      let wSum = 0, L = 0, A = 0, B = 0, c2Sum = 0, aWeightSum = 0, rawWeightSum = 0
      for (let k = 0; k < 4; k++) {
        const d2 = d2Mat[(winner << 2) | k]
        if (d2 > MAX_MEMBER_D2) continue
        const geomW = Math.exp(-d2 * INV_INNER_SIGMA2)
        const akByte = src[blkIdx[k] + 3]
        rawWeightSum += geomW
        aWeightSum += akByte * geomW
        if (akByte === 0) continue
        const wt = geomW * akByte
        const lk = labL[k], ak = labA[k], bk = labB[k]
        L += lk * wt
        A += ak * wt
        B += bk * wt
        c2Sum += (ak * ak + bk * bk) * wt
        wSum += wt
      }
      if (wSum <= 0) {
        out[o] = 0; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 0
        continue
      }
      const invW = 1 / wSum
      L *= invW; A *= invW; B *= invW
      const avgC = Math.hypot(A, B)
      const rmsC = Math.sqrt(c2Sum * invW)
      if (avgC > 0.004 && rmsC > avgC) {
        const boost = Math.min(1.15, 1 + 0.65 * (rmsC / avgC - 1))
        A *= boost; B *= boost
      }
      writeOklabPixel(out, o, L, A, B, Math.round(aWeightSum / rawWeightSum))
    }
  }

  return { width: dw, height: dh, data: out }
}

/**
 * RGBA 버퍼(ImageData 호환 객체 또는 Uint8ClampedArray)를 픽셀 아트 덩어리와 채도를 유지하며 2:1 축소한다.
 */
export function downsamplePixelArt2x(
  input: PixelBuffer,
  options?: PixelDownsampleOptions,
): PixelBuffer
export function downsamplePixelArt2x(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options?: PixelDownsampleOptions,
): PixelBuffer
export function downsamplePixelArt2x(
  first: PixelBuffer | Uint8ClampedArray,
  second?: number | PixelDownsampleOptions,
  third?: number,
  fourth?: PixelDownsampleOptions,
): PixelBuffer {
  if (first instanceof Uint8ClampedArray) {
    const width = second as number
    const height = third as number
    const opts = fourth
    return downsampleCore(first, width, height, opts?.originX ?? 0, opts?.originY ?? 0)
  }
  const opts = second as PixelDownsampleOptions | undefined
  return downsampleCore(first.data, first.width, first.height, opts?.originX ?? 0, opts?.originY ?? 0)
}

/**
 * 2:1 축소를 steps회 반복 적용한다(1 → 1/2, 2 → 1/4, 3 → 1/8).
 */
export function downsamplePixelArt(
  input: PixelBuffer,
  steps = 1,
  options?: PixelDownsampleOptions,
): PixelBuffer {
  if (steps <= 0) {
    return {
      width: input.width,
      height: input.height,
      data: new Uint8ClampedArray(input.data),
    }
  }
  let cur: PixelBuffer = input
  let ox = options?.originX ?? 0
  let oy = options?.originY ?? 0
  for (let s = 0; s < steps; s++) {
    cur = downsampleCore(cur.data, cur.width, cur.height, ox, oy)
    ox >>= 1
    oy >>= 1
  }
  return cur
}

/**
 * 2:1 축소를 반복해 [1/2, 1/4, ..., 1/2^levels] 단계 축소본 배열을 생성한다.
 */
export function buildPixelMipChain(
  input: PixelBuffer,
  levels = 3,
  options?: PixelDownsampleOptions,
): PixelBuffer[] {
  const chain: PixelBuffer[] = []
  let cur: PixelBuffer = input
  let ox = options?.originX ?? 0
  let oy = options?.originY ?? 0
  for (let i = 0; i < levels; i++) {
    cur = downsampleCore(cur.data, cur.width, cur.height, ox, oy)
    chain.push(cur)
    ox >>= 1
    oy >>= 1
  }
  return chain
}
