import type { World } from './types.ts'
import { WEATHER as B } from './ecology-balance.ts'
import { addEcologySignal } from './fauna.ts'
import { calendarWave } from './calendar.ts'

type SkyEvent = typeof B.events[number]
type Random = () => number
const windWave = calendarWave(B.year, 0.12)
const temperatureWave = calendarWave(B.year, -0.125)
const rainfallWave = calendarWave(B.rainCycle)

function chooseEvent(rng: Random) {
  let roll = rng() * B.events.reduce((total, event) => total + event.weight, 0)
  for (const event of B.events) {
    roll -= event.weight
    if (roll < 0) return event
  }
  return B.events[0]
}

function findOrigin(w: World, event: SkyEvent, rng: Random) {
  const land = w.land
  let origin = -1
  let best = -Infinity
  for (let i = 0; i < B.originCandidates; i++) {
    const cell = Math.floor(rng() * land.water.length)
    if (land.water[cell] === 1 || land.water[cell] === 2) continue
    let score = -land.rain[cell]
    if (event.name === '홍수') score = (land.water[cell] === 3 ? 2 : 0) - land.elevation[cell]
    if (event.name === '화산') score = land.elevation[cell]
    if (event.name === '빙하기' || event.name === '한파') score = -land.temperature[cell]
    if (event.name === '온난기') score = land.temperature[cell]
    if (score > best) { origin = cell; best = score }
  }
  if (origin >= 0) return origin
  return land.water.findIndex(state => state === 0 || state === 3)
}

function affectGround(w: World, event: SkyEvent, firstDay: boolean) {
  const flood = event.name === '홍수'
  if (!flood && (event.name !== '화산' || !firstDay)) return
  const { width, height } = w.settings
  const { land } = w
  const origin = w.climate.eventCell
  const ox = origin % width
  const oy = Math.floor(origin / width)
  const radius = flood ? B.floodRadius : B.eruptionRadius
  const left = Math.max(-radius, -Math.floor(width / 2))
  const right = Math.min(radius, Math.ceil(width / 2) - 1)
  let total = 0
  for (let y = Math.max(0, oy - radius); y <= Math.min(height - 1, oy + radius); y++) {
    for (let dx = left; dx <= right; dx++) {
      const d = Math.hypot(dx, y - oy)
      if (d > radius) continue
      const cell = y * width + (ox + dx + width) % width
      if (land.water[cell] === 1 || land.water[cell] === 2) continue
      if (flood && land.elevation[cell] > land.elevation[origin] + B.overflowHeight) continue
      const strength = 1 - d / (radius + 1)
      const loss = (flood ? B.floodDamage : B.eruptionDamage) * strength
      let old = land.grass[cell] + land.shrub[cell] + land.forest[cell]
      land.grass[cell] *= 1 - loss
      land.shrub[cell] *= 1 - loss * 0.8
      land.forest[cell] *= 1 - loss * (flood ? 0.18 : 1)
      old -= land.grass[cell] + land.shrub[cell] + land.forest[cell]
      total += old
      land.loss[cell] = Math.min(1, land.loss[cell] + old)
      land.soil[cell] = Math.min(1, land.soil[cell] + strength * (flood ? B.floodSoil : B.ashSoil))
      if (!flood && strength >= 0.5) land.fire[cell] = Math.max(land.fire[cell], B.ignition)
    }
  }
  if (total > 0) {
    w.ledger.vegetation[event.name] = (w.ledger.vegetation[event.name] ?? 0) + total
    addEcologySignal(w, 'flora', origin, -1, total, event.name)
  }
}

export function stepWeather(w: World, rng: Random) {
  const c = w.climate
  c.season = Math.floor(w.tick % B.year / B.seasonLength)
  const daylight = (w.tick * B.sampleHours / B.solarDayHours + 0.5) % 1
  c.night = daylight < 0.22 || daylight > 0.78
  c.wind = windWave(w.tick) >= 0 ? 1 : -1
  c.tempDelta = B.seasonalAmplitude * temperatureWave(w.tick)
  c.rainFactor = 1 + B.seasonalRain * rainfallWave(w.tick)
  let firstDay = false
  if (c.event && w.tick >= c.eventUntil) {
    addEcologySignal(w, 'recovery', c.eventCell, -1, 1, c.event)
    c.event = ''
    c.eventCell = -1
    c.eventUntil = 0
  } else if (!c.event && w.tick >= B.firstEventDay && rng() < B.eventChance) {
    const event = chooseEvent(rng)
    const origin = findOrigin(w, event, rng)
    if (origin >= 0) {
      c.event = event.name
      c.eventUntil = w.tick + event.days
      c.eventCell = origin
      firstDay = true
      addEcologySignal(w, 'climate', origin, -1, 1, event.name)
    }
  }
  if (!c.event) return
  const event = B.events.find(e => e.name === c.event)
  if (!event || c.eventCell < 0 || c.eventCell >= w.land.water.length) return
  const age = event.days - (c.eventUntil - w.tick)
  const intensity = Math.min(1, Math.max(0, (age + 1) / B.shoulder), Math.max(0, (c.eventUntil - w.tick) / B.shoulder))
  c.tempDelta += event.heat * intensity
  c.rainFactor *= 1 + (event.rain - 1) * intensity
  affectGround(w, event, firstDay)
}
