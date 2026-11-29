import type { Animal, Meal, World } from './types.ts'
import { FAUNA as B } from './ecology-balance.ts'
import { calendarWave } from './calendar.ts'
import { recordPassage } from './routes.ts'

type Random = () => number
type Bins = { cols: number; rows: number; groups: Animal[][]; meat: Int32Array }
const steps = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]
const within = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n))
const dry = (w: World, cell: number) => w.land.water[cell] !== 1 && w.land.water[cell] !== 2
const migrationWave = calendarWave(B.migrationPeriod, -0.12)

export function addEcologySignal(w: World, kind: string, cell: number, species: number, amount: number, cause: string) {
  const details = w.ledger.details
  const match = details.find(item => item.kind === kind && item.species === species && item.cause === cause)
  if (match) match.amount += amount
  else if (details.length < B.signalLimit) {
    const first = { kind, cell, species, amount, cause, tick: w.tick }
    details.push(first)
  }
}

function thermalExcess(w: World, cell: number, species: number) {
  const t = w.land.temperature[cell] + w.climate.tempDelta
  const [low, high] = B.comfort[species]
  return Math.max(0, low - t, t - high)
}

function habitat(w: World, cell: number, species: number) {
  if (!dry(w, cell)) return -100
  const preferred: readonly number[] = B.habitat[species]
  const affinity = preferred.includes(w.land.biome[cell]) ? 1 : 0
  return affinity - thermalExcess(w, cell, species) / 13 - 12 * w.land.fire[cell]
}

function createAnimal(w: World, species: number, cell: number, age: number, energy: number, rng: Random): Animal {
  return { id: w.nextId++, species, cell, age, energy, cooldown: Math.floor(rng() * B.gestation[species]),
    sick: 0, facing: rng() < 0.5 ? -1 : 1, action: 'idle' }
}

function neighbor(w: World, cell: number, dx: number, dy: number) {
  const { width, height } = w.settings
  const y = Math.floor(cell / width) + dy
  if (y < 0 || y >= height) return cell
  return y * width + ((cell % width + dx) % width + width) % width
}

function limits(w: World) {
  const area = w.land.water.length
  const habitatArea = area * (1 - w.settings.seaRatio)
  return { habitatArea, cap: Math.max(B.minimumLimit, Math.min(B.absoluteLimit, Math.round(area * B.terrainLimit))) }
}

export function seedFauna(w: World, rng: Random) {
  const { habitatArea, cap } = limits(w)
  const land = []
  for (let cell = 0; cell < w.land.water.length; cell++) if (dry(w, cell)) land.push(cell)
  if (!land.length) return
  for (let species = 0; species < B.names.length; species++) {
    if (!w.settings.species[species]) continue
    const n = Math.max(2, Math.round(habitatArea * B.perThousand[species] / 1000))
    let origin = land[0]
    for (let i = 0; i < n && w.animals.length < cap; i++) {
      if (i % B.groupSize[species] === 0) {
        let best = -Infinity
        for (let j = 0; j < B.seedCandidates; j++) {
          const cell = land[Math.floor(rng() * land.length)]
          const score = habitat(w, cell, species) + rng() * 0.9
          if (score > best) { best = score; origin = cell }
        }
      }
      const nearby = neighbor(w, origin, Math.floor(rng() * 5) - 2, Math.floor(rng() * 5) - 2)
      const cell = dry(w, nearby) ? nearby : origin
      w.animals.push(createAnimal(w, species, cell, Math.floor((0.6 + rng() * 2) * B.mature[species]), 52 + rng() * 34, rng))
    }
  }
}

function makeBins(w: World): Bins {
  const cols = Math.ceil(w.settings.width / B.tile)
  const rows = Math.ceil(w.settings.height / B.tile)
  const groups: Animal[][] = Array.from({length: cols * rows}, () => [])
  for (const a of w.animals) {
    const bx = Math.floor(a.cell % w.settings.width / B.tile)
    const by = Math.floor(Math.floor(a.cell / w.settings.width) / B.tile)
    const bucket = by * cols + bx
    ;(groups[bucket] ??= []).push(a)
  }
  const meat = new Int32Array(cols * rows).fill(-1)
  for (let i = 0; i < w.carcasses.length; i++) {
    if (w.carcasses[i] < B.carrionScent) continue
    const group = Math.floor(Math.floor(i / w.settings.width) / B.tile) * cols + Math.floor((i % w.settings.width) / B.tile)
    const best = meat[group]
    if (best < 0 || w.carcasses[best] < w.carcasses[i]) meat[group] = i
  }
  return { cols, rows, groups, meat }
}

function members(w: World, a: Animal, bins: Bins, candidates: Animal[]) {
  const { width } = w.settings
  const bx = Math.floor(a.cell % width / B.tile)
  const by = Math.floor(Math.floor(a.cell / width) / B.tile)
  candidates.length = 0
  const start = bins.cols < 3 ? 0 : bx - 1
  const end = bins.cols < 3 ? bins.cols - 1 : bx + 1
  for (let y = Math.max(0, by - 1); y <= Math.min(bins.rows - 1, by + 1); y++) {
    for (let x = start; x <= end; x++) {
      const bin = bins.groups[y * bins.cols + (x + bins.cols) % bins.cols]
      if (bin) for (const other of bin) if (other !== a && other.energy > 0) candidates.push(other)
    }
  }
  // 마지막 구역이 짧으면 첫 구역에서 끝에서 두 번째 구역까지 한 타일 거리로 닿는다.
  if (w.settings.neighborRule === 1 || bins.cols <= 3 || width % B.tile === 0 || (bx !== 0 && bx !== bins.cols - 2)) return
  const extra = bx === 0 ? bins.cols - 2 : 0
  for (let y = Math.max(0, by - 1); y <= Math.min(bins.rows - 1, by + 1); y++) {
    for (const other of bins.groups[y * bins.cols + extra]) {
      if (other === a || other.energy <= 0) continue
      const dx = Math.abs(a.cell % width - other.cell % width)
      if (dx > width / 2 && cellDistance(width, a.cell, other.cell) <= B.tile) candidates.push(other)
    }
  }

}

export function cellDistance(width: number, c: number, other: number) {
  const dx = Math.abs(c % width - other % width)
  return Math.max(Math.min(dx, width - dx), Math.abs(Math.floor(c / width) - Math.floor(other / width)))
}

function food(w: World, cell: number, species: number) {
  const l = w.land
  switch (species) {
    case 0: return l.grass[cell] + 0.14 * l.shrub[cell]
    case 1: return 0.44 * l.grass[cell] + 0.9 * l.shrub[cell]
    case 2: return 0.68 * l.grass[cell] + 0.58 * l.shrub[cell] + Math.min(0.7, w.carcasses[cell])
    case 5: return Math.min(1, w.carcasses[cell]) + 0.15 * l.grass[cell]
    default: return Math.min(0.65, w.carcasses[cell] * 0.4)
  }
}

function migrateLatitude(w: World, a: Animal) {
  const y = Math.floor(a.cell / w.settings.width)
  const summer = migrationWave(w.tick)
  return w.settings.height * (y < w.settings.height / 2 ? 0.31 - summer * 0.13 : 0.69 + summer * 0.13)
}

/** 먹이가 시야에서 벗어난 육식동물은 가까운 구역부터 더 넓은 냄새 흔적을 좇는다. */
function scent(w: World, a: Animal, bins: Bins, diet: readonly number[], visible: Animal | undefined) {
  const bx = Math.floor(a.cell % w.settings.width / B.tile)
  const by = Math.floor(Math.floor(a.cell / w.settings.width) / B.tile)
  let prey = visible, meat = -1
  let best = visible ? cellDistance(w.settings.width, a.cell, visible.cell) : Infinity
  for (let ring = 0; ring <= B.scentRings; ring++) {
    for (let oy = -ring; oy <= ring; oy++) {
      const y = by + oy
      if (y < 0 || y >= bins.rows) continue
      for (let ox = -ring; ox <= ring; ox++) {
        if (Math.max(Math.abs(ox), Math.abs(oy)) !== ring) continue
        const x = ((bx + ox) % bins.cols + bins.cols) % bins.cols
        const groupIndex = y * bins.cols + x
        const cell = bins.meat[groupIndex]
        if (cell >= 0 && w.carcasses[cell] >= B.carrionScent) {
          const cost = cellDistance(w.settings.width, a.cell, cell) - Math.min(5, w.carcasses[cell] / 6)
          if (cost < best) { best = cost; meat = cell }
        }
        const group = bins.groups[groupIndex]
        if (ring < 2 || !group || visible) continue
        for (const other of group) {
          if (other.energy <= 0 || !diet.includes(other.species)) continue
          const d = cellDistance(w.settings.width, a.cell, other.cell)
          if (d < best) { best = d; prey = other; meat = -1 }
        }
      }
    }
    if (best < ring * B.tile - B.tile) break
  }
  return { prey, target: meat >= 0 ? meat : prey?.cell }
}

function move(w: World, a: Animal, nearby: Animal[], bins: Bins, rng: Random) {
  let prey: Animal | undefined
  let nearest = Infinity
  let threat: Animal | undefined, threatDistance = Infinity
  const predator = a.species === 3 || a.species === 4
  let herd: Animal | undefined
  let mates = 0
  let infected = 0
  const diet: readonly number[] = B.prey[a.species]
  for (const other of nearby) {
    const d = cellDistance(w.settings.width, a.cell, other.cell)
    if (other.species === a.species && d <= B.tile) {
      mates++
      if (other.sick > 0) infected++
      if (a.species === 1 && other.id < a.id && (!herd || other.id < herd.id)) herd = other
    }
    if (a.species <= 2 && (other.species === 4 || (other.species === 3 && a.species === 0)) && d <= B.alarmRadius && d < threatDistance) {
      threat = other; threatDistance = d
    }
    if (d < nearest && diet.includes(other.species)) { prey = other; nearest = d }
  }
  let target = prey?.cell
  if (predator && a.energy < B.huntingEnergy) {
    const trail = scent(w, a, bins, diet, prey)
    prey = trail.prey; target = trail.target
  } else if (predator) target = undefined
  const stride = predator && target !== undefined && cellDistance(w.settings.width, a.cell, target) > B.huntRadius[a.species] + 1 ? 2 : 1
  const yTarget = a.species === 1 ? migrateLatitude(w, a) : 0
  const old = a.cell
  let best = -Infinity
  let dest = old
  const offset = Math.floor(rng() * steps.length)
  for (let i = -1; i < B.searchSteps; i++) {
    const [dx, dy] = i < 0 ? [0, 0] : steps[(offset + 2 * i) % steps.length]
    if (stride > 1 && !dry(w, neighbor(w, old, dx, dy))) continue
    const cell = neighbor(w, old, dx * stride, dy * stride)
    if (!dry(w, cell)) continue
    let score = habitat(w, cell, a.species) + rng() * 1.25
    score += food(w, cell, a.species) * B.browseAttract
    if (threat) score += B.escapeBias * cellDistance(w.settings.width, cell, threat.cell) + 0.6 * w.land.shrub[cell]
    if (predator && target !== undefined) score -= 1.7 * cellDistance(w.settings.width, cell, target)
    if (a.species === 1) {
      score -= 0.43 * Math.abs(Math.floor(cell / w.settings.width) - yTarget)
      if (herd) score -= 0.21 * cellDistance(w.settings.width, cell, herd.cell)
    }
    if (score > best) { best = score; dest = cell }
  }
  a.cell = dest
  const dx = (dest % w.settings.width - old % w.settings.width + w.settings.width) % w.settings.width
  if (dx) a.facing = dx < w.settings.width / 2 ? 1 : -1
  a.action = dest === old ? 'idle' : 'walk'
  if (a.species === 1 && Math.abs(Math.floor(old / w.settings.width) - yTarget) > w.settings.height * B.migrationStart
      && Math.abs(Math.floor(dest / w.settings.width) - yTarget) < Math.abs(Math.floor(old / w.settings.width) - yTarget)) {
    w.ledger.migrations++
    recordPassage(w, a.id, old, dest)
    addEcologySignal(w, 'migration', dest, 1, 1, yTarget < Math.floor(old / w.settings.width) ? '북쪽 이동' : '남쪽 이동')
  }
  return { prey, mates, infected }
}

function die(w: World, a: Animal, cause: string) {
  a.energy = 0
  w.carcasses[a.cell] += B.corpse[a.species]
  const key = `${a.species}:${cause}`
  w.ledger.deaths[key] = (w.ledger.deaths[key] ?? 0) + 1
  addEcologySignal(w, 'death', a.cell, a.species, 1, cause)
}

function eat(w: World, a: Animal, prey: Animal | undefined, rng: Random) {
  const { cell, species } = a
  const before = a.energy
  const observeMeal = (species === 3 || species === 4) && w.tick > w.mealsAfter
  let observed: Meal | undefined
  const concealment = prey ? Math.min(1, w.land.shrub[prey.cell] + w.land.forest[prey.cell]) : 0
  if (a.energy < B.huntingEnergy && prey && prey.energy > 0 && cellDistance(w.settings.width, cell, prey.cell) <= B.huntRadius[species] && rng() < B.huntChance[species] * (1 - B.coverShelter * concealment)) {
    die(w, prey, '포식')
    const meal = Math.min(w.carcasses[prey.cell], B.energyCap - a.energy)
    w.carcasses[prey.cell] -= meal
    a.energy += meal
    if (observeMeal && a.energy > before) observed = { id:a.id, hunt:[prey.species, prey.cell] }
    addEcologySignal(w, 'hunt', prey.cell, species, 1, B.names[prey.species])
  }
  if (species >= 2) {
    const beforeCarrion = a.energy
    const serving = Math.min(w.carcasses[cell], species === 5 ? 2.2 : 3, B.energyCap - a.energy)
    w.carcasses[cell] -= serving
    a.energy += serving
    if (observeMeal && a.energy > beforeCarrion) (observed ??= {id:a.id}).carrion = true
  }
  if (observed) w.meals.push(observed)
  const ration = B.bite[species] * Math.max(0, 1 - Math.max(0, a.energy - B.breedEnergy) / 40)
  if (ration > 0) {
    const { grass, shrub, soil, loss } = w.land
    const woody = species === 1 ? 0.56 : species === 2 ? 0.36 : 0.12
    const grassBite = Math.min(grass[cell], ration * (1 - woody))
    const shrubBite = Math.min(shrub[cell], ration - grassBite)
    const amount = grassBite + shrubBite
    grass[cell] -= grassBite
    shrub[cell] -= shrubBite
    a.energy += amount * B.yield[species]
    w.ledger.grazed += amount
    w.ledger.vegetation['방목'] = (w.ledger.vegetation['방목'] ?? 0) + amount
    if (amount > 0 && grass[cell] + shrub[cell] < B.bareThreshold) {
      soil[cell] = Math.max(0, soil[cell] - amount * B.compaction)
      loss[cell] = Math.min(1, loss[cell] + amount * B.recoveryDebt)
      addEcologySignal(w, 'graze', cell, species, amount, '과방목')
    }
  }
  a.energy = Math.min(B.energyCap, a.energy)
  if (a.energy > before) a.action = 'eat'
}

export function stepFauna(w: World, rng: Random) {
  w.meals = []
  const { cap, habitatArea } = limits(w)
  const tally = Array<number>(B.names.length).fill(0)
  for (const a of w.animals) tally[a.species]++
  const bins = makeBins(w)
  const nearby: Animal[] = []
  const young: Animal[] = []
  const decayPeriod = B.carrionDecayPeriod
  for (let c = w.tick % decayPeriod; c < w.carcasses.length; c += decayPeriod) {
    const decay = w.carcasses[c] * (1 - B.carrionRetention)
    w.carcasses[c] -= decay
    if (w.carcasses[c] < 0.02) w.carcasses[c] = 0
    if (decay > 0) w.land.soil[c] = Math.min(1, w.land.soil[c] + decay * 0.004)
  }
  for (const a of w.animals) {
    if (a.energy <= 0) continue
    a.age++
    if (a.cooldown > 0) a.cooldown--
    const s = a.species
    if (w.land.fire[a.cell] > B.fireThreshold && rng() < B.fireMortality) { die(w, a, '화재'); continue }
    if (a.age > B.lifespan[s] && rng() < B.senescence) { die(w, a, '노화'); continue }
    members(w, a, bins, nearby)
    const { prey, mates, infected } = move(w, a, nearby, bins, rng)
    if (!a.sick && mates >= B.infectionDensity &&
        rng() < Math.min(0.4, B.infectionSeedChance + infected * B.infectionContactChance)) {
      a.sick = B.infectionDays
      addEcologySignal(w, 'disease', a.cell, s, 1, '밀집 감염')
    }
    const ill = a.sick > 0
    if (ill) a.sick--
    const heatLoss = thermalExcess(w, a.cell, s) * B.extremeDamage
    a.energy -= B.dailyCost[s]
    if (a.energy <= 0) { die(w, a, '굶주림'); continue }
    a.energy -= heatLoss
    if (a.energy <= 0) {
      die(w, a, w.land.temperature[a.cell] + w.climate.tempDelta < B.comfort[s][0] ? '추위' : '고온')
      continue
    }
    if (ill) a.energy -= B.illnessCost
    if (a.energy <= 0) { die(w, a, '질병'); continue }
    if (a.energy < B.breedEnergy + 12) eat(w, a, prey, rng)
    if (w.climate.night && a.energy > B.breedEnergy && rng() < 0.48) a.action = 'sleep'
    if (a.cooldown || ill || a.age < B.mature[s] || a.energy < B.breedEnergy || w.animals.length + young.length >= cap) continue
    if ((s === 3 || s === 4) && mates >= B.territory[s]) continue
    const multiplier = s === 3 || s === 4 ? B.predatorCapacity : B.densityMultiplier
    const capacity = Math.max(3, habitatArea * B.perThousand[s] * multiplier / 1000)
    if (rng() > within(1 - tally[s] / capacity, 0, 1) * 0.16) continue
    a.energy -= B.offspringInvestment
    a.cooldown = B.gestation[s]
    young.push(createAnimal(w, s, a.cell, 0, B.youngEnergy, rng))
    tally[s]++
    w.ledger.births[s] = (w.ledger.births[s] ?? 0) + 1
    addEcologySignal(w, 'birth', a.cell, s, 1, '출생')
  }
  w.animals = w.animals.filter(a => a.energy > 0).concat(young)
}
