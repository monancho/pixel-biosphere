import { recordHistory } from './chronicle.ts'
import { stepWeather } from './weather.ts'
import { seedFauna, stepFauna } from './fauna.ts'
import { growFlora } from './flora.ts'
import { ALPINE_PLANET, validateSettings } from './balance.ts'
import { seedHash, randomSource } from './random.ts'
import { generateTerrain } from './terrain.ts'
import { continentalLand } from './continental.ts'
import type { Settings, World } from './types.ts'
import { emptyRoutes } from './routes.ts'

export function createWorld(input: Settings = ALPINE_PLANET, routeStart = 0, singleExtinctionThrough = 0, mealsAfter = 0): World {
  const settings = validateSettings(input)
  const seed = {rngState:seedHash(settings.seed)}
  const land = (settings.terrainVersion?continentalLand:generateTerrain)(settings, randomSource(seed))
  const world: World = {
    settings, land, tick:0, rngState:seed.rngState, animals:[], nextId:1,
    climate:{tempDelta:0, rainFactor:1, wind:1, season:0, night:false, event:'', eventCell:0, eventUntil:0},
    ledger:{vegetation:{}, deaths:{}, births:Array(6).fill(0), grazed:0, migrations:0, details:[]},
    history:[], chronicle:[], era:'첫 지평', carcasses:new Float32Array(settings.width * settings.height),
    routes:emptyRoutes(routeStart), singleExtinctionThrough, mealsAfter, meals:[],
  }
  seedFauna(world, randomSource(world))
  recordHistory(world)
  return world
}

export function advance(world: World, days = 1): void {
  const rng = randomSource(world)
  for (let day = 0; day < days; day++) {
    world.tick++
    stepWeather(world, rng)
    growFlora(world, rng)
    stepFauna(world, rng)
    recordHistory(world)
  }
}
