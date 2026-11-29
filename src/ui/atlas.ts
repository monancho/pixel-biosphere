import type { World } from '../core/types.ts'
import { plantCover } from '../core/flora.ts'
import { BIOME_COLORS, type Layer, clamp, cycle } from './pixels.ts'

import { Sprites } from './sprites.ts'
import { FaunaSymbols } from './fauna-symbols.ts'
import { WoodlandOverview } from './vegetation.ts'

const biomes = BIOME_COLORS.map(c => Number.parseInt(c.slice(1), 16))
export const plantCoverColors = [0xc2ab83, 0xb1bd7c, 0x7d9d5a, 0x517a50, 0x295342]
const ramps = {
  temp: [0x44668d, 0x88acc2, 0xc6cfa9, 0xe7b574, 0xc46249],
  rain: [0xb59b74, 0xc4c996, 0x80b091, 0x437f7b, 0x214e61],
  soil: [0x74574a, 0xaa8062, 0xcdb184, 0xbbc189, 0x799e73],
}
export const emptyWaterDensity = { label: '바다·호수 0마리', color: 0x465565 }
export const densityBands = [
  { max: 0, label: '육지·강 0마리', color: 0x536556 },
  { max: 1, label: '1마리', color: 0x90a26b },
  { max: 3, label: '2~3마리', color: 0xe2c46b },
  { max: 4, label: '4마리', color: 0xe68c54 },
  { max: Infinity, label: '5마리 이상', color: 0xd94f49 },
]
const densityColors = Array.from({ length: 6 }, (_, count) => densityBands.find(band => count <= band.max)!.color)
function mix(a: number, b: number, factor: number) {
  const f = clamp(factor, 0, 1)
  const red = Math.round((a >> 16) + ((b >> 16) - (a >> 16)) * f)
  const green = Math.round((a >> 8 & 255) + ((b >> 8 & 255) - (a >> 8 & 255)) * f)
  const blue = Math.round((a & 255) + ((b & 255) - (a & 255)) * f)
  return red << 16 | green << 8 | blue
}
function tone(color: number, shade: number) {
  return clamp((color >> 16) + shade, 0, 255) << 16 |
    clamp((color >> 8 & 255) + shade, 0, 255) << 8 | clamp((color & 255) + shade, 0, 255)
}
function ramp(palette: number[], value: number) {
  const p = clamp(value, 0, 1) * (palette.length - 1)
  return mix(palette[Math.floor(p)], palette[Math.ceil(p)], p % 1)
}
function noise(i: number) {
  let n = Math.imul(i ^ (i >>> 8), 0x45d9f3b)
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b)
  return (n >>> 16) / 65535
}
export function colorAt(w: World, i: number, layer: Layer, density = 0): number {
  const { land, settings, climate } = w
  const { width, height } = settings
  const elevation = land.elevation[i], water = land.water[i]
  const y = Math.floor(i / width), x = i % width
  if (layer === '기온') return ramp(ramps.temp, (land.temperature[i] + climate.tempDelta + 25) / 66)
  if (layer === '강수') return ramp(ramps.rain, land.rain[i] * climate.rainFactor)
  if (layer === '개체 밀도') {
    if (density === 0 && (water === 1 || water === 2)) return emptyWaterDensity.color
    return densityColors[Math.min(density, 5)]
  }
  if (water === 1 || water === 2) {
    const shelf = 1 - clamp(-elevation * 3.4, 0, 1)
    const bank = land.water[y * width + (x + 1) % width] === 0 || land.water[Math.min(height - 1, y + 1) * width + x] === 0
    const color = water === 2 ? 0x4a8f92 : bank ? 0x71b2a9 : mix(0x20495d, 0x40858f, shelf)
    return tone(color, Math.floor(noise(i >> 1) * 5) - 2 + (water === 1 && shelf > .04 && Math.floor(shelf * 38) % 11 === 1 ? 3 : 0))
  }
  if (layer === '식생') return ramp(plantCoverColors, plantCover(land,i))
  if (layer === '비옥도') return ramp(ramps.soil, land.soil[i])
  if (layer === '바이옴') return biomes[land.biome[i]] ?? biomes[4]
  const west = y * width + cycle(x - 1, width), north = Math.max(0, y - 1) * width + x
  const slope = (elevation - land.elevation[west]) * .45 + (elevation - land.elevation[north]) * .55
  const mottling = noise(i), biome = land.biome[i]
  let base = biomes[biome] ?? biomes[4]
  base = mix(base, 0x315c47, land.forest[i] * .7)
  if (land.grass[i] > .2) base = mix(base, 0xa7ac63, land.grass[i] * .19)
  if (elevation > .34) base = mix(base, 0xb5ab84, (elevation - .34) * 1.6)
  if (elevation > .68 || (land.temperature[i] + climate.tempDelta < -8 && biome !== 8)) {
    base = mix(base, 0xe1dfc8, clamp((elevation - .62) * 3.2, .15, .86))
  }
  if (climate.season === 2) base = mix(base, 0xb18b49, land.forest[i] * .21)
  if (water === 3) base = mix(base, 0x6eada8, .83)
  if (land.loss[i] > .2) base = mix(base, 0x775e46, land.loss[i] * .48)
  if (land.fire[i] > .02) base = mix(0xd7653d, 0xffc66c, mottling)
  const shade = Math.round(clamp(slope * 230, -38, 36) + (mottling - .5) * (land.forest[i] > .4 ? 23 : 10))
  return tone(base, shade)
}
export const hex = (n: number) => '#' + n.toString(16).padStart(6, '0')
export type View = { x: number, y: number, zoom: number }
type AtlasHandlers = { select: (cell: number) => void, manual: () => void, projected: (zoom: number, pixelsPerCell: number) => void, viewChanged: () => void }
export class Atlas {
  readonly canvas: HTMLCanvasElement
  readonly view: View = { x: .5, y: .5, zoom: 1 }
  private readonly ctx: CanvasRenderingContext2D
  private readonly map = document.createElement('canvas')
  private readonly buffer = this.map.getContext('2d')!
  private readonly sprites = new Sprites(() => { this.dirty = true })
  private readonly faunaSymbols = new FaunaSymbols()
  private readonly woodland = new WoodlandOverview()
  private readonly handlers: AtlasHandlers
  private image: ImageData | null = null
  private world: World | null = null
  private layer: Layer = '지형'
  private selected = -1
  private dirty = true
  private paused = true
  private reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
  private lastRaster = -1
  private rasterWorld: World | null = null
  private renderedZoom = 0
  private projection = { scale: 1, left: 0, top: 0, width: 1, height: 1 }
  private drag = new Map<number, { x: number, y: number }>()
  private moved = 0
  private target: View | null = null
  private glideMs = 230
  private lastDraw = 0
  private raf = 0
  private resizeObserver: ResizeObserver
  constructor(canvas: HTMLCanvasElement, handlers: AtlasHandlers) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d', { alpha: false })!; this.handlers = handlers
    this.resizeObserver = new ResizeObserver(() => { this.dirty = true })
    this.resizeObserver.observe(canvas)
    canvas.addEventListener('wheel', e => {
      e.preventDefault(); this.handlers.manual()
      const box = canvas.getBoundingClientRect()
      this.zoomBy(Math.exp(-clamp(e.deltaY, -150, 150) * .004), e.clientX - box.left, e.clientY - box.top)
    }, { passive: false })
    canvas.addEventListener('pointerdown', e => {
      if (e.button !== 0) return
      canvas.focus({ preventScroll: true }); canvas.setPointerCapture(e.pointerId)
      this.handlers.manual(); this.target = null
      if (!this.drag.size) this.moved = 0
      else this.moved = 9
      this.drag.set(e.pointerId, { x: e.clientX, y: e.clientY })
    })
    canvas.addEventListener('pointermove', e => {
      const previous = this.drag.get(e.pointerId)
      if (!previous || !this.world) return
      const dx = e.clientX - previous.x, dy = e.clientY - previous.y
      this.moved += Math.hypot(dx, dy)
      const other = [...this.drag].find(([id]) => id !== e.pointerId)?.[1]
      if (other) {
        const before = Math.hypot(previous.x-other.x, previous.y-other.y), after = Math.hypot(e.clientX-other.x, e.clientY-other.y)
        const box = canvas.getBoundingClientRect()
        if (before > 3) this.zoomBy(after / before, (e.clientX + other.x) / 2 - box.left, (e.clientY + other.y) / 2 - box.top)
      } else this.pan(-dx, -dy)
      this.drag.set(e.pointerId, { x: e.clientX, y: e.clientY })
    })
    canvas.addEventListener('pointerup', e => {
      if (!this.drag.has(e.pointerId)) return
      this.drag.delete(e.pointerId)
      if (this.moved <= 5) {
        const box = canvas.getBoundingClientRect()
        const cell = this.cellAt(e.clientX-box.left, e.clientY-box.top)
        if (cell !== -1) this.handlers.select(cell)
      }
    })
    canvas.addEventListener('pointercancel', e => this.drag.delete(e.pointerId))
    this.raf = requestAnimationFrame(this.draw)
  }
  destroy() { cancelAnimationFrame(this.raf); this.resizeObserver.disconnect() }
  setWorld(world: World, paused: boolean) { this.world = world; this.paused = paused; this.dirty = true }
  setLayer(layer: Layer) { this.layer = layer; this.lastRaster = -1; this.dirty = true }
  select(cell: number) { this.selected = cell; this.dirty = true }
  pan(dx: number, dy: number) {
    const p = this.projection
    this.target = null
    this.view.x = cycle(this.view.x + dx / p.width, 1)
    this.view.y = clamp(this.view.y + dy / p.height, 0, 1)
    this.dirty = true
  }
  zoomBy(by: number, x = this.canvas.clientWidth / 2, y = this.canvas.clientHeight / 2) {
    const oldZoom = this.view.zoom, newZoom = clamp(oldZoom * by, 1, 32)
    const p = this.projection
    this.target = null
    const factor = 1 - oldZoom / newZoom
    this.view.x = cycle(this.view.x + (x - this.canvas.clientWidth / 2) / p.width * factor, 1)
    this.view.y = clamp(this.view.y + (y - this.canvas.clientHeight / 2) / p.height * factor, 0, 1)
    this.view.zoom = newZoom; this.dirty = true
  }
  cancelFocus() {this.target = null}
  cellIntersects(cell:number, box:DOMRectReadOnly) {
    if(!this.world || !box.width || !box.height)return false
    const {width,height}=this.world.settings, p=this.projection
    const cellWidth=Math.ceil(p.width)/width, cellHeight=Math.ceil(p.height)/height
    const y=Math.round(p.top)+Math.floor(cell/width)*cellHeight
    if(y>=box.bottom || y+cellHeight<=box.top)return false
    // 자막 중심에서 가장 가까운 경도 사본을 실제 래스터와 같은 반올림으로 비교한다.
    const column=cell%width
    const wrap=Math.round((box.x+box.width/2-p.left-(column+.5)*cellWidth)/p.width)
    const x=Math.round(p.left+wrap*p.width)+column*cellWidth
    return x<box.right && x+cellWidth>box.left
  }
  home(smooth = false, glideMs = 230) {
    this.glideMs = glideMs
    const v = { x: .5, y: .5, zoom: 1 }
    if (smooth) this.target = v
    else { this.target = null; Object.assign(this.view, v) }
    this.dirty = true
  }
  focus(cell: number, zoom: number, smooth = true, glideMs = 230) {
    if (!this.world) return
    this.glideMs = glideMs
    const { width, height } = this.world.settings
    const v = { x: (cell % width + .5) / width, y: (Math.floor(cell / width) + .5) / height, zoom: clamp(zoom, 1, 32) }
    if (smooth) this.target = v
    else { this.target = null; Object.assign(this.view, v) }
    this.dirty = true
  }
  private cellAt(x: number, y: number) {
    if (!this.world) return -1
    const {width,height} = this.world.settings, p = this.projection
    const cy = Math.floor((y - p.top) / p.scale)
    return cy >= 0 && cy < height ? cy * width + cycle(Math.floor((x - p.left) / p.scale), width) : -1
  }
  private raster(world: World) {
    const { width, height } = world.settings
    if (!this.image || this.image.width !== width || this.image.height !== height) {
      this.map.width = width; this.map.height = height; this.image = this.buffer.createImageData(width, height)
    }
    const pixels = this.image.data
    let density: Uint16Array | undefined
    if (this.layer === '개체 밀도') {
      density = new Uint16Array(width * height)
      for (const a of world.animals) {
        const y = Math.floor(a.cell / width), x = a.cell % width
        for (let dy = -2; dy <= 2; dy++) {
          if (y+dy < 0 || y+dy >= height) continue
          for (let dx = -2; dx <= 2; dx++) if (dx*dx+dy*dy <= 4) density[(y+dy)*width+cycle(x+dx,width)]++
        }
      }
    }
    const reference = this.layer !== '지형' && this.layer !== '바이옴' ? new Uint8Array(width) : null
    for (let i = 0; i < width * height; i++) {
      let color = colorAt(world, i, this.layer, density?.[i] ?? 0)
      // 바이옴은 고유한 빗금 간격으로도 구분한다.
      if (this.layer === '바이옴' && world.land.water[i] === 0) {
        const b = world.land.biome[i]
        if (((i % width) + Math.floor(i/width) * (b % 3)) % (4 + b) === 0) color = tone(color, -14)
      } else if (reference) {
        // 위 행의 원래 색을 비교해야 음영이 다음 행의 새 경계가 되지 않는다.
        const x = i % width, red = color >> 16
        if (i >= width && (x & 1) === 0 && Math.abs(red - reference[x]) > 13) color = tone(color, -14)
        reference[x] = red
      }
      const pos = i * 4
      pixels[pos] = color >> 16; pixels[pos+1] = color >> 8 & 255; pixels[pos+2] = color & 255; pixels[pos+3] = 255
    }
    this.buffer.putImageData(this.image, 0, 0)
    this.rasterWorld = world
  }
  private draw = (now: number) => {
    this.raf = requestAnimationFrame(this.draw)
    const w = this.world
    const animate = this.layer === '지형' && !this.paused && !this.reducedMotion
    const rasterDue = this.rasterWorld !== w && now - this.lastRaster >= 150
    if (!w || (!this.dirty && !this.target && !animate && !rasterDue)) return
    const cw = this.canvas.clientWidth, ch = this.canvas.clientHeight
    if (!cw || !ch) return
    const dpr = Math.min(devicePixelRatio || 1, 2), ctx = this.ctx
    const bw = Math.round(cw * dpr), bh = Math.round(ch * dpr)
    if (this.canvas.width !== bw || this.canvas.height !== bh) { this.canvas.width = bw; this.canvas.height = bh }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingEnabled = false
    if (this.target) {
      const t = this.target, v = this.view, dx = cycle(t.x - v.x + .5, 1) - .5
      const ease = 1 - Math.exp(-clamp(now - this.lastDraw, 1, 90) / this.glideMs)
      v.x = cycle(v.x + dx * ease, 1); v.y += (t.y - v.y) * ease; v.zoom += (t.zoom - v.zoom) * ease
      if (Math.abs(dx) < .0001 && Math.abs(t.y - v.y) < .0001 && Math.abs(t.zoom - v.zoom) < .005) { Object.assign(v,t); this.target = null }
    }
    this.lastDraw = now
    const { width, height } = w.settings
    if (this.lastRaster < 0 || this.map.width !== width || this.map.height !== height || rasterDue) {
      this.raster(w); this.lastRaster = now
    }
    const scale = Math.min(cw / width, ch / height) * this.view.zoom, pw = scale * width, ph = scale * height
    const left = cw/2 - this.view.x*pw
    const top = ph > ch ? clamp(ch/2 - this.view.y*ph, ch-ph, 0) : (ch-ph)/2
    if (scale !== this.projection.scale || this.view.zoom !== this.renderedZoom) {
      this.renderedZoom = this.view.zoom
      this.handlers.projected(this.view.zoom, scale)
    }
    if(scale!==this.projection.scale || left!==this.projection.left || top!==this.projection.top || pw!==this.projection.width || ph!==this.projection.height){
      this.projection = { scale, left, top, width: pw, height: ph }
      this.handlers.viewChanged()
    }
    ctx.fillStyle = '#203444'; ctx.fillRect(0,0,cw,ch)
    const start = Math.floor(-left / pw), end = Math.ceil((cw - left) / pw)
    const crowns = this.layer === '지형' && scale < 9 && this.rasterWorld ? this.woodland.forWorld(this.rasterWorld) : null
    for (let wraps = start; wraps < end; wraps++) {
      const x = Math.round(left + wraps*pw), y = Math.round(top)
      ctx.drawImage(this.map,x,y,Math.ceil(pw),Math.ceil(ph))
      if (crowns) ctx.drawImage(crowns,x,y,Math.ceil(pw),Math.ceil(ph))
    }
    const tiled = this.layer === '지형' && scale >= 9 && this.sprites.draw(ctx,w,this.projection,cw,ch,now,this.paused || this.reducedMotion)
    if(this.sprites.unavailable&&!this.canvas.title)this.canvas.title='상세 그림을 불러오지 못해 셀 색으로 표시합니다.'
    if (animate && scale < 9) this.ripples(w,now)
    if (this.layer === '지형' && w.climate.night && !tiled) { ctx.fillStyle = 'rgba(28,38,77,.12)'; ctx.fillRect(0,0,cw,ch) }
    if (this.layer === '지형' && this.view.zoom > 1 && scale >= 4 && scale < 9) {
      this.faunaSymbols.draw(ctx, w.animals, width, this.projection, cw, ch)
    }
    if (this.layer === '지형' && scale < 9) {
      this.sprites.drawFlood(ctx, w, this.projection, cw, ch, now, !animate)
    }
    if (this.selected >= 0) {
      const px = this.pixelX(this.selected % width), py = top + (Math.floor(this.selected / width)+.5)*scale
      this.marker(px,py,Math.round(clamp(scale*.65,6,15)))
    }
    this.dirty = false
  }
  private ripples(w: World, now: number) {
    const {width,height}=w.settings, p=this.projection, ctx=this.ctx
    const phase=now/1000
    const zoom=this.view.zoom
    // 고정된 바다 좌표에서만 작은 물결이 밝아졌다 사라진다.
    const count=Math.min(100,Math.ceil(54*zoom))
    for(let i=0;i<count;i++){
      const cell=Math.floor(noise(i*193+41)*width*height)
      if(w.land.water[cell]!==1 && w.land.water[cell]!==2)continue
      const pulse=Math.sin(phase*(.36+noise(i)*.5)+i*2.3)
      if(pulse<.45)continue
      const x=this.pixelX(cell%width),y=p.top+(Math.floor(cell/width)+.5)*p.scale
      if(y<0||y>this.canvas.clientHeight)continue
      ctx.fillStyle='rgba(190,226,207,'+((pulse-.45)*.5).toFixed(2)+')'
      const s=Math.max(1,Math.round(p.scale*.35))
      ctx.fillRect(Math.round(x),Math.round(y),s*3,s);ctx.fillRect(Math.round(x+s*3),Math.round(y-s),s*2,s)
    }
  }
  private pixelX(x: number) {
    const p = this.projection
    const px = p.left + (x + .5) * p.scale
    return px + Math.round((this.canvas.clientWidth / 2 - px) / p.width) * p.width
  }
  private marker(x: number, y: number, r: number) {
    const ctx = this.ctx
    for (const [ink, line] of [['#283729', 3], ['#f4df8f', 1.3]] as const) {
      ctx.strokeStyle = ink; ctx.lineWidth = line; ctx.beginPath()
      for (const sx of [-1,1]) for (const sy of [-1,1]) {
        ctx.moveTo(x+sx*(r-4),y+sy*r); ctx.lineTo(x+sx*r,y+sy*r); ctx.lineTo(x+sx*r,y+sy*(r-4))
      }
      ctx.stroke()
    }
  }
}
