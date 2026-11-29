import { STORY, WEATHER } from './balance.ts'
import type { Entry, Passage, Routes, RouteSummary, World } from './types.ts'

export const routeLines = (STORY.routeRows - 1) * 2
export const routeGates = routeLines * STORY.routeColumns
const seasonDays = WEATHER.seasonLength
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

export function emptyRoutes(start = 0): Routes {
  return { start, current: [], previous: [[], [], [], []] }
}

/** 한 행 이동으로 위도선을 넘었을 때의 방향·경도 구간. 경계를 넘지 않으면 -1이다. */
export function passageGate(width: number, height: number, fromY: number, cell: number) {
  const toY = Math.floor(cell / width)
  if (fromY < 0 || fromY >= height || Math.abs(fromY - toY) !== 1) return -1
  const band = (y: number) => Math.floor((y + .5) * STORY.routeRows / height)
  const before = band(fromY), after = band(toY)
  if (before === after) return -1
  const line = 2 * Math.min(before, after) + Number(after > before)
  return line * STORY.routeColumns + Math.floor((cell % width + .5) * STORY.routeColumns / width)
}

/** 이주로 판정된 걸음 중 위도 경계선을 넘은 실제 도착지만 기록한다. */
export function recordPassage(w: World, id: number, from: number, to: number) {
  if (w.tick < w.routes.start) return
  const {width, height} = w.settings
  const gate = passageGate(width, height, Math.floor(from / width), to)
  if (gate < 0) return
  const slots = w.routes.current
  while (slots.length <= gate) slots.push(null)
  const pass = slots[gate] ??= { count: 0, dates: [], cell: to, ids: [] }
  pass.count++
  const offset = w.tick % seasonDays
  if (pass.dates.length < STORY.routeWitnesses && pass.dates.at(-1) !== offset) pass.dates.push(offset)
  if (pass.ids.length < STORY.routeWitnesses && !pass.ids.includes(id)) pass.ids.push(id)
}

function summarize(gates: (Passage | null)[]): RouteSummary | null {
  const counts = Array.from({length: STORY.routeColumns}, (_, col) => gates[col]?.count ?? 0)
  if (sum(counts) < STORY.routePassages) return null
  const highest = Math.max(...counts), leader = counts.indexOf(highest), gate = gates[leader]!
  if (counts.lastIndexOf(highest) !== leader || gate.ids.length < STORY.routeWitnesses ||
      gate.dates.length < STORY.routeWitnesses) return null
  return {leader, counts}
}

function longitude(col: number) {
  const low = col * 360 / STORY.routeColumns - 180, high = low + 360 / STORY.routeColumns
  return low < 0 ? `서경 ${-high}~${-low}°` : `동경 ${low}~${high}°`
}

/** 계절 마지막 날의 모든 이동이 끝난 뒤 판정한다. 증거의 날짜와 판정 날짜를 각각 보존한다. */
export function finishRouteSeason(w: World): Entry[] {
  const {start, current, previous} = w.routes
  if (w.tick < start || w.tick % seasonDays !== seasonDays - 1 || w.routes.closedAt === w.tick) return []
  const season = Math.floor(w.tick / seasonDays) % 4
  const previousOnset = w.tick - seasonDays + 1 - WEATHER.year
  const older = previousOnset >= start ? previous[season] : []
  const latest: (RouteSummary | null)[] = []
  const found: Entry[] = []
  for (let line = 0; line < routeLines; line++) {
    const first = line * STORY.routeColumns, gates = current.slice(first, first + STORY.routeColumns)
    const next = summarize(gates), old = older[line]
    latest.push(next)
    if (!next || !old || next.leader === old.leader) continue
    const was = sum(old.counts), now = sum(next.counts)
    const delta = (col: number) => next.counts[col] / now - old.counts[col] / was
    if (delta(next.leader) < STORY.routeShareChange || -delta(old.leader) < STORY.routeShareChange) continue
    const gate = gates[next.leader]!, latitude = 90 - (Math.floor(line / 2) + 1) * 180 / STORY.routeRows
    const parallel = latitude === 0 ? '적도' : (latitude > 0 ? '북위 ' : '남위 ') + Math.abs(latitude) + '°'
    const name = ['봄','여름','가을','겨울'][season], direction = line % 2 ? '남행' : '북행'
    const text = `${parallel}에서 순록의 ${direction} 통과 지점을 비교했다. 지난해 ${name}에는 ${longitude(old.leader)}에서 ${was}회 중 ${old.counts[old.leader]}회, 올해 ${name}에는 ${longitude(next.leader)}에서 ${now}회 중 ${next.counts[next.leader]}회를 관측했다.`
    found.push({tick: w.tick, witnessTick: w.tick - (seasonDays - 1) + gate.dates[0], cell: gate.cell,
      kind: 'migration-route', title: `순록의 ${name} ${direction} 통로 변화`, text, era: w.era})
  }
  previous[season] = latest
  w.routes.current = []
  w.routes.closedAt = w.tick
  return found
}
