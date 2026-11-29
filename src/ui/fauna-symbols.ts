import type { Animal } from '../core/types.ts'
import { SPECIES_COLORS, drawAnimal } from './pixels.ts'

type Occupied = Map<number, { first: Animal, several: boolean }>
type Projection = { scale: number, left: number, top: number, width: number }

/** 한 칸의 대표는 ID가 가장 작은 개체로 정하고 겹침은 모서리에 표시한다. */
function occupiedCells(animals: Animal[]): Occupied {
  const occupied: Occupied = new Map()
  for (const animal of animals) {
    if (animal.energy <= 0) continue
    const group = occupied.get(animal.cell)
    if (group) {
      group.several = true
      if (animal.id < group.first.id) group.first = animal
    } else occupied.set(animal.cell, { first: animal, several: false })
  }
  return occupied
}

export class FaunaSymbols {
  private sheet?: HTMLCanvasElement
  private readonly groups = new WeakMap<Animal[], Occupied>()

  draw(ctx: CanvasRenderingContext2D, animals: Animal[], columns: number, p: Projection, cw: number, ch: number) {
    if (!animals.length) return
    if (!this.sheet) {
      this.sheet = document.createElement('canvas')
      this.sheet.width = SPECIES_COLORS.length * 8
      this.sheet.height = 8
      const ink = this.sheet.getContext('2d')!
      for (let species = 0; species < SPECIES_COLORS.length; species++) drawAnimal(ink, species, species * 8, 0, 1)
    }
    let occupied = this.groups.get(animals)
    if (!occupied) {
      occupied = occupiedCells(animals)
      this.groups.set(animals, occupied)
    }
    const size = Math.floor(p.scale)
    for (const [cell, { first, several }] of occupied) {
      const y = Math.round(p.top + (Math.floor(cell / columns) + .5) * p.scale - size / 2)
      if (y + size <= 0 || y >= ch) continue
      const left = p.left + (cell % columns + .5) * p.scale - size / 2
      const wrap = Math.ceil((-size - left) / p.width)
      for (let repeated = left + wrap * p.width; repeated < cw; repeated += p.width) {
        const x = Math.round(repeated)
        ctx.drawImage(this.sheet, first.species * 8, 0, 8, 8, x, y, size, size)
        if (several) {
          ctx.fillStyle = '#232c2c'
          ctx.fillRect(x, y, 2, 2)
          ctx.fillStyle = SPECIES_COLORS[first.species]
          ctx.fillRect(x, y, 1, 1)
        }
      }
    }
  }
}
