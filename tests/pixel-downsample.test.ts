import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildPixelMipChain,
  downsamplePixelArt,
  downsamplePixelArt2x,
  type PixelBuffer,
} from '../src/core/pixel-downsample.ts'

function fillBuffer(
  width: number,
  height: number,
  painter: (x: number, y: number) => readonly [number, number, number, number],
): PixelBuffer {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = painter(x, y)
      const i = (y * width + x) * 4
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a
    }
  }
  return { width, height, data }
}

function pixelAt(buf: PixelBuffer, x: number, y: number): [number, number, number, number] {
  const i = (y * buf.width + x) * 4
  return [buf.data[i], buf.data[i + 1], buf.data[i + 2], buf.data[i + 3]]
}

test('단색 입력은 모든 축소 단계에서 원색을 정확히 유지하고 원본 버퍼를 변경하지 않는다', () => {
  const src = fillBuffer(16, 16, () => [42, 136, 140, 255])
  const snapshot = src.data.slice()
  const chain = buildPixelMipChain(src, 3)

  assert.deepEqual(src.data, snapshot)
  assert.equal(chain.length, 3)
  assert.deepEqual(
    chain.map(b => [b.width, b.height]),
    [[8, 8], [4, 4], [2, 2]],
  )
  for (const level of chain) {
    for (let i = 0; i < level.data.length; i += 4) {
      assert(Math.abs(level.data[i] - 42) <= 1)
      assert(Math.abs(level.data[i + 1] - 136) <= 1)
      assert(Math.abs(level.data[i + 2] - 140) <= 1)
      assert.equal(level.data[i + 3], 255)
    }
  }
})

test('물과 자갈톱의 3:1 경계에서 탁한 중간색을 만들지 않고 우세 재질 색을 보존한다', () => {
  // 2×2 블록 중 3픽셀은 청록 물(28, 138, 146), 1픽셀은 따뜻한 자갈(166, 142, 106)
  const water = [28, 138, 146, 255] as const
  const gravel = [166, 142, 106, 255] as const
  const src = fillBuffer(4, 4, (x, y) => (x === 1 && y === 1 ? gravel : water))

  const out = downsamplePixelArt2x(src)
  assert.equal(out.width, 2)
  assert.equal(out.height, 2)
  const [r, g, b] = pixelAt(out, 0, 0)
  // 단순 평균이라면 (63, 139, 136)으로 붉은 기가 탁하게 섞인다. 우세 군집 평균은 물색을 유지한다.
  assert(Math.abs(r - water[0]) <= 2, `red drifted to ${r}`)
  assert(Math.abs(g - water[1]) <= 2, `green drifted to ${g}`)
  assert(Math.abs(b - water[2]) <= 2, `blue drifted to ${b}`)
})

test('2:2 경계에서는 주변 덩어리 문맥을 따라 탁한 혼색 없이 선명한 경계를 유지한다', () => {
  // 왼쪽(x < 3)은 짙은 숲, 오른쪽(x >= 3)은 밝은 빈터 -> x=2..3 열이 2:2 경계 블록
  const forest = [38, 52, 36, 255] as const
  const glade = [132, 144, 88, 255] as const
  const src = fillBuffer(8, 8, (x) => (x < 3 ? forest : glade))

  const out = downsamplePixelArt2x(src)
  // x=2..3 블록(출력 x=1)은 왼쪽에 숲 2열, 오른쪽에 빈터 4열이지만 인접 외곽 4×4에서는
  // 숲 6픽셀 vs 빈터 6픽셀(좌우 1칸씩: x=1은 숲, x=4는 빈터) 대칭 -> 어느 쪽이든 탁한 중간색이 아니어야 한다.
  for (let y = 0; y < out.height; y++) {
    const [r, g, b] = pixelAt(out, 1, y)
    const dForest = Math.hypot(r - forest[0], g - forest[1], b - forest[2])
    const dGlade = Math.hypot(r - glade[0], g - glade[1], b - glade[2])
    assert(Math.min(dForest, dGlade) <= 3, `expected crisp forest or glade at y=${y}, got [${r},${g},${b}]`)
  }
})

test('Uint8ClampedArray 직접 호출과 PixelBuffer 호출, 반복 호출이 완전히 일치한다', () => {
  const src = fillBuffer(32, 24, (x, y) => {
    if (x + y < 24) return [32, 128, 138, 255]
    if ((x >> 2) % 2 === (y >> 2) % 2) return [54, 72, 46, 255]
    return [118, 128, 82, 255]
  })
  const byObj = downsamplePixelArt2x(src)
  const byRaw = downsamplePixelArt2x(src.data, src.width, src.height)
  assert.deepEqual(byRaw, byObj)

  const manual3 = downsamplePixelArt2x(downsamplePixelArt2x(downsamplePixelArt2x(src)))
  const auto3 = downsamplePixelArt(src, 3)
  const chain3 = buildPixelMipChain(src, 3)[2]
  assert.deepEqual(auto3, manual3)
  assert.deepEqual(chain3, manual3)
  assert.equal(auto3.width, 4)
  assert.equal(auto3.height, 3)
})

test('투명 픽셀은 불투명 색에 검은 테두리를 번지게 하지 않으며 경계 크기와 오류 입력을 안전히 처리한다', () => {
  // 2×2 중 3픽셀 투명(0,0,0,0), 1픽셀 불투명 녹색(90,150,70,255)
  const sprite = fillBuffer(2, 2, (x, y) => (x === 0 && y === 0 ? [90, 150, 70, 255] : [0, 0, 0, 0]))
  const half = downsamplePixelArt2x(sprite)
  const [r, g, b, a] = pixelAt(half, 0, 0)
  assert(Math.abs(r - 90) <= 2 && Math.abs(g - 150) <= 2 && Math.abs(b - 70) <= 2, `unexpected RGB [${r},${g},${b}]`)
  assert(a > 0 && a <= 255)

  // 홀수 크기 및 1×1·0×0 경계 처리
  const odd = fillBuffer(5, 3, (x) => [x * 40, 100, 120, 255])
  const oddHalf = downsamplePixelArt2x(odd)
  assert.equal(oddHalf.width, 2)
  assert.equal(oddHalf.height, 1)

  const one = fillBuffer(1, 1, () => [12, 34, 56, 255])
  assert.deepEqual(downsamplePixelArt2x(one), one)

  const empty = downsamplePixelArt2x(new Uint8ClampedArray(0), 0, 0)
  assert.equal(empty.width, 0)
  assert.equal(empty.height, 0)

  assert.throws(() => downsamplePixelArt2x(new Uint8ClampedArray(8), 4, 4), RangeError)
})
