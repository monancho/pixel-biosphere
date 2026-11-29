import type { Animal, World } from '../src/core/types.ts'
import { emptyRoutes } from '../src/core/routes.ts'

export function meadow(width = 24, height = 12): World {
  const n = width * height
  const density = (value: number) => new Float32Array(n).fill(value)
  return {
    settings: {seed: '사슴초원', width, height, seaRatio: 0, baseTemp: 14, species: Array(6).fill(true)},
    tick: 0, rngState: 7, nextId: 1, animals: [], era: '풀의 시대', history: [], chronicle: [], routes: emptyRoutes(), singleExtinctionThrough: 0, mealsAfter:0, meals:[],
    carcasses: new Float32Array(n),
    climate: {tempDelta: 0, rainFactor: 1, wind: 1, season: 0, night: false, event: '', eventCell: -1, eventUntil: 0},
    ledger: {deaths: {}, births: Array(6).fill(0), vegetation: {}, grazed: 0, migrations: 0, details: []},
    land: {elevation: density(0.2), temperature: density(14), rain: density(0.65), soil: density(0.6),
      grass: density(0.4), shrub: density(0.25), forest: density(0.12), loss: density(0), fire: density(0),
      water: new Uint8Array(n), biome: new Uint8Array(n).fill(4), downstream: new Int32Array(n).fill(-1)},
  } as World
}
export function individual(w: World, species: number, cell: number, overrides: Partial<Animal> = {}) {
  const a: Animal = {id: w.nextId++, species, cell, energy: 60, age: 100, sick: 0, cooldown: 50, facing: 1, action: 'idle', ...overrides}
  w.animals.push(a)
  return a
}
export function stream(seed: number) {
  let state = seed
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296 }
}
