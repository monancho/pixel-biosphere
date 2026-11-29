import type { World } from '../core/types.ts'
import { cycle } from './pixels.ts'

const treeKinds = ['temperate','tundra','taiga','temperate','steppe','desert','tropical','wetland','alpine']
const DRY = 1 << 8, BURNT = 1 << 9
const TILE = 16
export const MAX_TREE_HEIGHT = 52
let patchWidth = 0, patchHeight = 0
let standDensity = new Float32Array(0)

export function scatter(cell: number) {
  let h = Math.imul(cell + 4327, 0x45d9f3b)
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
  return h >>> 0
}

// 숲 밀도가 같은 곳에서도 작은 빈터와 무리가 생긴다. 경도 끝에서는 첫 격자의 값을 다시 잇는다.
function woodlandPattern(width: number,height: number) {
  if (width === patchWidth && height === patchHeight) return standDensity
  patchWidth = width
  patchHeight = height
  standDensity = new Float32Array(width*height)
  const columns = Math.max(1,Math.round(width/4))
  const sample = (x: number,y: number) => (scatter(y*columns + x%columns) >>> 16)/65536
  for (let y=0; y<height; y++) {
    const row = Math.floor(y/4), fy = (y%4)/4
    for (let x=0; x<width; x++) {
      const gx = x*columns/width, col = Math.floor(gx), fx = gx-col
      const top = sample(col,row)*(1-fx) + sample(col+1,row)*fx
      const bottom = sample(col,row+1)*(1-fx) + sample(col+1,row+1)*fx
      standDensity[y*width+x] = .12 + 1.85*(top*(1-fy) + bottom*fy)
    }
  }
  return standDensity
}

/** 각 두 비트는 풀·관목·나무의 표본 수다. 위치마다 고정된 문턱을 써서 작은 밀도 변화에도 숲이 깜빡이지 않는다. */
export function vegetationCode(w: World, cell: number) {
  const l = w.land
  if (l.water[cell]) return 0
  const forest = l.forest[cell], shrub = l.shrub[cell], grass = l.grass[cell]
  if (l.loss[cell] > .48 && l.fire[cell] > .01) return BURNT
  if (l.loss[cell] > .38 && forest + shrub + grass < .12 && l.rain[cell] * w.climate.rainFactor < .3) return DRY
  const n = scatter(cell)
  const tufts = Math.floor(grass * 3 + (n & 255) / 256)
  const bushes = Math.floor(shrub * 2 + ((n >>> 8) & 255) / 256)
  const patch = woodlandPattern(w.settings.width,w.settings.height)[cell]
  const trees = Math.min(3,Math.floor(forest * 2.25 * patch + ((n >>> 16) & 255) / 256))
  return tufts | (bushes << 2) | (trees << 4)
}

type Plant = { key: string, x: number, y: number, size: number, shade: number }

/** 이웃 칸에서 넘어오는 수관도 동일한 월드 좌표와 그리기 순서를 사용한다. */
export function vegetationInChunk(w: World, x0: number, y0: number, cols: number, rows: number) {
  const {width,height} = w.settings
  const plants: Plant[] = []
  for (let y = Math.max(0,y0-1); y < Math.min(height,y0+rows+1); y++) {
    for (let x = x0-1; x <= x0+cols; x++) {
      const cell = y*width + cycle(x,width), code = vegetationCode(w,cell)
      if (!code) continue
      const biome = w.land.biome[cell], treeKind = treeKinds[biome]
      const add = (kind: string, stage: string, slot: number, size: number, shade = 0) => {
        const n = scatter(cell*13+slot)
        // 위치는 뿌리 기준이다. 수관은 뿌리가 있는 지도 조각에서 한 번만 그린다.
        const px = (x-x0)*TILE + 2 + (n >>> 12) % 13
        const py = (y-y0)*TILE + (size > 16 ? 8 + (n >>> 23) % 8 : 2 + (n >>> 23) % 14)
        plants.push({key:'plant/'+kind+'/'+stage,x:px,y:py,size,shade})
      }
      const n = scatter(cell)
      if (code === BURNT || code === DRY) {
        add(n%3 === 0 ? treeKind : 'shrub',code === BURNT ? 'burnt' : 'dry',9,16)
        continue
      }
      const grassKind = biome === 7 ? 'reed' : 'grass'
      for (let i=0; i<(code&3); i++) {
        const variation = scatter(cell*13+i)
        add(grassKind,variation%4 === 0 ? '3' : '2',i,10+(variation>>>5)%5)
      }
      for (let i=0; i<((code>>>2)&3); i++) {
        const variation = scatter(cell*13+3+i)
        add('shrub',variation%4 === 0 ? '2' : '3',3+i,12+(variation>>>5)%5)
      }
      for (let i=0; i<((code>>>4)&3); i++) {
        const variation = scatter(cell*13+6+i), age = variation%10
        let stage = age === 0 ? '1' : age < 4 ? '2' : '3'
        if (stage === '3' && (variation&16) && (biome === 2 || biome === 3 || biome === 6)) stage = 'crown'
        const woodland = biome === 2 || biome === 3 || biome === 6 || biome === 7
        const tall = woodland && i === 0 && age >= 4 && (variation>>>24)<48
        const size = tall ? MAX_TREE_HEIGHT - (variation>>>8)%12 : (woodland && age>=4 ? 23 : 19)+(variation>>>5)%6
        add(treeKind,tall ? 'tall' : stage,6+i,size,tall ? 13 : stage === '1' ? 3 : stage === '2' ? 5 : 7)
      }
    }
  }
  return plants.sort((a,b)=>a.y-b.y || a.x-b.x)
}

// 작은 축척에서는 수관의 밝은 윗면과 그늘만 남겨 지형과 동물 기호가 함께 읽히게 한다.
export class WoodlandOverview {
  private readonly canvas = document.createElement('canvas')
  private readonly ctx = this.canvas.getContext('2d')!
  private image: ImageData | null = null
  private world: World | null = null

  forWorld(w: World) {
    if (w === this.world) return this.canvas
    const {width,height} = w.settings, stride = width*3
    if (!this.image || this.image.width !== stride || this.image.height !== height*3) {
      this.canvas.width = stride
      this.canvas.height = height*3
      this.image = this.ctx.createImageData(stride,height*3)
    }
    const pixels = this.image.data
    pixels.fill(0)
    const crown = [[132,150,84,150],[94,129,80,150],[198,171,113,160],[170,177,165,160]][w.climate.season]
    const shade = [43,80,62,172], dark = [38,51,54,126]
    for (let i=0; i<width*height; i++) {
      const trees = (vegetationCode(w,i)>>>4)&3
      if (!trees) continue
      const n = scatter(i), x = (i%width)*3 + (n&1), y = Math.floor(i/width)*3
      const pos = 4*(y*stride+x)
      pixels.set(crown,pos+4)
      pixels.set(shade,pos+stride*4)
      pixels.set(dark,pos+stride*4+4)
      if (trees>1) pixels.set(shade,pos+stride*8+4)
    }
    this.ctx.putImageData(this.image,0,0)
    this.world = w
    return this.canvas
  }
}
