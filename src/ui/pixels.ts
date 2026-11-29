import type { World } from '../core/types.ts'

export { SPECIES, BIOMES } from '../core/balance.ts'
export const BIOME_COLORS = ['#28617b', '#b6c2a6', '#436e57', '#64814b', '#9da758', '#c4a66b', '#397652', '#6b986f', '#b1a99a']
export const SPECIES_COLORS = ['#e1c896', '#e4a56a', '#ad92c7', '#e67f55', '#91b8cf', '#a8b7a0']
export const LAYERS = ['지형', '기온', '강수', '바이옴', '식생', '개체 밀도', '비옥도'] as const
export type Layer = typeof LAYERS[number]
export function clamp(value: number, low: number, high: number) { return Math.max(low, Math.min(value, high)) }
export function cycle(n: number, span: number) { return ((n % span) + span) % span }
export function pct(n: number) { return Math.round(n * 100) + '%' }
export function coordinate(w: World, cell: number) {
  const { width, height } = w.settings
  const lon = ((cell % width + .5) / width - .5) * 360
  const lat = (.5 - (Math.floor(cell / width) + .5) / height) * 180
  return Math.abs(lat).toFixed(1) + '°' + (lat >= 0 ? 'N' : 'S') + ' · ' + Math.abs(lon).toFixed(1) + '°' + (lon >= 0 ? 'E' : 'W')
}
export function dateLabel(tick: number) {
  return (Math.floor(tick / 360) + 1).toLocaleString('ko') + '년 ' + (tick % 360 + 1) + '일'
}

// 8×8 격자에서 같은 색의 픽셀을 가로로 묶어 그린다.
const glyphs: Record<string, string[]> = {
  play: ['00000000','00100000','00110000','00111000','00111000','00110000','00100000','00000000'],
  pause: ['00000000','01100110','01100110','01100110','01100110','01100110','01100110','00000000'],
  layers: ['00011000','00111100','01111110','11000011','00111100','11000011','00111100','00011000'],
  expand: ['11100111','10000001','10000001','00000000','00000000','10000001','10000001','11100111'],
  plus: ['00000000','00011000','00011000','01111110','01111110','00011000','00011000','00000000'],
  minus: ['00000000','00000000','00000000','01111110','01111110','00000000','00000000','00000000'],
  target: ['00011000','01100110','01000010','10011001','10011001','01000010','01100110','00011000'],
  gear: ['00100100','01111110','11000011','10011001','10011001','11000011','01111110','00100100'],
  down: ['00000000','00000000','01000010','00100100','00011000','00000000','00000000','00000000'],
  book: ['00000000','11111110','10010010','10110110','10110110','10010010','11111110','00000000'],
  gearleaf: ['00000111','00001101','00111001','01101010','10010100','10001000','01110000','11000000'],
}
const animalPixels = [
  ['00002000','00022020','00022220','00222230','02222220','22222200','02200200','02200220'],
  ['01000101','01100110','00101100','00002230','02222220','22222200','02002000','02002200'],
  ['00000000','00000000','00222210','02222220','22222231','22222220','02200200','02200220'],
  ['00000101','00000121','00002223','12002220','02222220','00222200','00200200','00200220'],
  ['00000101','00000221','00002223','00222220','22222200','02222200','00200200','02200220'],
  ['00000000','00002220','00022321','00222200','02212200','22222000','00101000','01101100'],
]
function stamp(ctx: CanvasRenderingContext2D, rows: string[], x: number, y: number, step: number, inks: string[]) {
  for (let row = 0; row < rows.length; row++) {
    for (let col = 0; col < rows[row].length; col++) {
      const index = Number(rows[row][col])
      if (index) { ctx.fillStyle = inks[index - 1]; ctx.fillRect(x + col * step, y + row * step, step, step) }
    }
  }
}
export function icon(name: string, label = '') {
  const c = document.createElement('canvas')
  c.className = 'pixel-icon'
  c.width = c.height = 8
  if (label) { c.setAttribute('role', 'img'); c.setAttribute('aria-label', label) }
  else c.setAttribute('aria-hidden', 'true')
  const ctx = c.getContext('2d')!
  stamp(ctx, glyphs[name] ?? glyphs.target, 0, 0, 1, ['#c1c8b7'])
  return c
}
export function drawAnimal(ctx: CanvasRenderingContext2D, species: number, x: number, y: number, step: number) {
  stamp(ctx, animalPixels[species] ?? animalPixels[0], x, y, step, ['#716449', SPECIES_COLORS[species], '#232c2c'])
}
export function planetMark() {
  const c = document.createElement('canvas')
  c.width = c.height = 32
  c.className = 'planet-mark'
  c.setAttribute('aria-hidden', 'true')
  const ctx = c.getContext('2d')!
  const colors = ['#345c56', '#3d8170', '#90be7a', '#c4d99b', '#649f79']
  for (let y = -12; y <= 12; y++) for (let x = -12; x <= 12; x++) {
    if (x*x + y*y > 135) continue
    const continent = Math.sin(x * .54 + y * .22) + Math.sin(y * .58 - x * .14) > .08
    const light = x + y
    ctx.fillStyle = colors[continent ? (light < -4 ? 3 : light > 7 ? 4 : 2) : light > 3 ? 0 : 1]
    ctx.fillRect(16+x, 16+y, 1, 1)
  }
  for (let x = 1; x < 31; x++) {
    const y = Math.round(18 - .38*x + 3.6*Math.sin(x / 30*Math.PI))
    ctx.fillStyle = x % 4 ? '#c6d296' : '#91a67e'
    ctx.fillRect(x, y + 3, 1, x > 4 && x < 28 ? 2 : 1)
  }
  return c
}
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', content = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (content) el.textContent = content
  return el
}
export function button(label: string, className: string, glyph?: string) {
  const b = h('button', className)
  b.type = 'button'; b.title = label; b.setAttribute('aria-label', label)
  if (glyph) b.append(icon(glyph))
  else b.textContent = label
  return b
}
