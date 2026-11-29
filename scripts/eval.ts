import { pathToFileURL } from 'node:url'
import { DEFAULTS, DAYS_PER_SECOND, SPECIES } from '../src/core/balance.ts'
import { STORY, WEATHER } from '../src/core/ecology-balance.ts'
import { advance, createWorld } from '../src/core/engine.ts'
import type { Entry, Land, Sample, World } from '../src/core/types.ts'

const training = ['솔바람', '달여울', '은모래', '해오름']
const holdout = '철새곶'
const warmup = 360
const daysPerTenMinutes = 600 * DAYS_PER_SECOND
const avg = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0
const round = (n: number) => Number(n.toFixed(4))
const cover = (land: Land, i: number) => 1 - (1 - land.grass[i]) * (1 - land.shrub[i]) * (1 - land.forest[i])

function diversity(pop: number[]) {
  const total = pop.reduce((a, b) => a + b, 0)
  return pop.reduce((h, n) => { const p = total ? n / total : 0; return p ? h - p * Math.log(p) : h }, 0)
}

export function peaks(values: number[], ticks: number[]) {
  const sums = values.map((n, i) => n + (values[i - 1] ?? n) + (values[i + 1] ?? n))
  const found: number[] = []
  for (let i = 3; i < values.length - 3; i++) {
    const center = sums[i]
    const left = sums.slice(i - 3, i), right = sums.slice(i + 1, i + 4)
    if (center <= Math.max(...left) || center < Math.max(...right)) continue
    // 세 표본의 합으로 비교하면 평균 1마리와 봉우리 높이의 5%를 정확히 포함한다.
    const rise = center - Math.max(Math.min(...left), Math.min(...right))
    if (rise < 3 || 20 * rise < center) continue
    found.push(ticks[i])
  }
  return found
}

export function cycles(samples: Pick<Sample, 'tick' | 'pop'>[], prey: number[], predator: number) {
  const ticks = samples.map(s => s.tick)
  const preyPeaks = peaks(samples.map(s => prey.reduce((sum, i) => sum + s.pop[i], 0)), ticks)
  const predatorPeaks = peaks(samples.map(s => s.pop[predator]), ticks)
  const matches: { preyDay: number; predatorDay: number }[] = []
  for (const preyDay of preyPeaks) {
    const last = matches.at(-1)
    if (last && preyDay - last.preyDay < 90) continue
    const predatorDay = predatorPeaks.find(day => day > (last?.predatorDay ?? -1) && day - preyDay >= 15 && day - preyDay <= 120)
    if (predatorDay !== undefined) matches.push({ preyDay, predatorDay })
  }
  return { predator: SPECIES[predator], prey: prey.map(i => SPECIES[i]), matches, observed: matches.length >= 2 }
}

function footprint(w: World, landCells: number[]) {
  const { event, eventCell } = w.climate
  if (event !== '화산' && event !== '홍수') return landCells
  const width = w.settings.width
  const radius = event === '홍수' ? WEATHER.floodRadius : WEATHER.eruptionRadius
  const ox = eventCell % width, oy = Math.floor(eventCell / width)
  return landCells.filter(i => {
    const dx = Math.abs(i % width - ox)
    return Math.hypot(Math.min(dx, width - dx), Math.floor(i / width) - oy) <= radius &&
      (event !== '홍수' || w.land.elevation[i] <= w.land.elevation[eventCell] + WEATHER.overflowHeight)
  })
}
type RecoveryStatus = '회복' | '미회복' | '피해 미검출' | '관측 중단' | '사건 진행 중'
type Method = 1 | 2
type Episode = { name: string; start: number; end: number | null; cell: number; area: number[]; baselineDay: number; baseline: number; minimumDay: number; minimum: number; recoveredDay: number | null; status: RecoveryStatus }

export function trackRecovery(w: World, landCells: number[], method: Method) {
  const previous = method === 1 ? new Float32Array(w.land.water.length) : new Float64Array(w.land.water.length)
  const meanCover = (area: number[]) => area.reduce((sum, i) => sum + cover(w.land, i), 0) / Math.max(area.length, 1)
  const episodes: Episode[] = []
  let active: Episode | undefined, followup: Episode | undefined
  let baselineDay = w.tick
  function remember() {
    for (const i of landCells) previous[i] = cover(w.land, i)
    baselineDay = w.tick
  }
  function measureMinimum(e: Episode) {
    const value = meanCover(e.area)
    if (value < e.minimum) { e.minimum = value; e.minimumDay = w.tick }
  }
  remember()
  function observe() {
    const day = w.tick, event = w.climate.event
    const sampleDay = day % STORY.sampleDays === 0
    if (active && active.name !== event) {
      active.end = day
      if (method === 1) measureMinimum(active)
      active.status = active.baseline - active.minimum >= 0.005 ? '관측 중단' : '피해 미검출'
      if (active.status !== '피해 미검출') followup = active
      active = undefined
    }
    if (event && !active) {
      // 새 사건이 시작된 날에는 앞선 사건의 회복을 판정할 수 없다.
      followup = undefined
      const area = footprint(w, landCells)
      const baseline = area.reduce((sum, i) => sum + previous[i], 0) / Math.max(area.length, 1)
      active = { name: event, start: day, end: null, cell: w.climate.eventCell, area, baselineDay, baseline,
        minimumDay: day, minimum: meanCover(area), recoveredDay: null, status: '사건 진행 중' }
      episodes.push(active)
    } else if (active && (method === 2 || sampleDay)) measureMinimum(active)
    if (followup && followup.end !== null && (method === 2 || sampleDay || day === followup.end || day === followup.end + 120)) {
      if (meanCover(followup.area) >= (followup.baseline + followup.minimum) / 2) {
        followup.status = '회복'; followup.recoveredDay = day; followup = undefined
      } else if (day - followup.end >= 120) { followup.status = '미회복'; followup = undefined }
    }
    if (method === 2 || sampleDay) remember()
  }
  return { episodes, observe }
}

function evaluate(seed: string, days: number, method: Method) {
  const w = createWorld({ ...DEFAULTS, seed })
  const landCells = Array.from(w.land.water.keys()).filter(i => w.land.water[i] !== 1 && w.land.water[i] !== 2)
  const recovery = trackRecovery(w, landCells, method)
  let olderLayers = [w.land.grass.slice(), w.land.shrub.slice(), w.land.forest.slice()]
  const populations = [w.history[0]], initial = [...populations[0].pop], maxima = [...initial]
  const extinctions: (number | null)[] = initial.map(n => n === 0 ? 0 : null)
  const changes: number[] = [], examples: Entry[] = []
  const storyKinds: Record<string, number> = {}
  let storyCount = 0
  for (let day = 1; day <= days; day++) {
    advance(w)
    const count = Array<number>(SPECIES.length).fill(0)
    for (const a of w.animals) count[a.species]++
    count.forEach((n, i) => { if (!n && extinctions[i] === null) extinctions[i] = day })
    const sampleDay = day % STORY.sampleDays === 0
    recovery.observe()
    for (let i = w.chronicle.length - 1; i >= 0 && w.chronicle[i].tick === day; i--) {
      const e = w.chronicle[i]
      storyCount++; storyKinds[e.kind] = (storyKinds[e.kind] ?? 0) + 1
      if (!examples.some(other => other.kind === e.kind)) examples.push({...e})
    }
    if (!sampleDay) continue
    const sample = w.history.at(-1)!
    populations.push(sample)
    sample.pop.forEach((n, i) => { maxima[i] = Math.max(n, maxima[i]) })
    if (day % 90 === 0) {
      const layers = [w.land.grass, w.land.shrub, w.land.forest]
      if (day - 90 >= warmup) {
        let changed = 0
        for (const i of landCells) {
          if (layers.some((layer, k) => Math.abs(layer[i] - olderLayers[k][i]) >= 0.04)) changed++
        }
        changes.push(changed / Math.max(1, landCells.length))
      }
      olderLayers = layers.map(a => a.slice())
    }
  }
  const stable = populations.filter(s => s.tick >= warmup)
  const last = populations.at(-1)!.pop
  const relatives = [cycles(stable, [0], 3), cycles(stable, [0, 1, 2], 4)]
  const survival = last.filter(n => n > 0).length
  const booms = maxima.map((n, i) => n >= 4 * initial[i] && n >= initial[i] + 8)
  const { episodes } = recovery
  const resolved = episodes.filter(e => e.status === '회복' || e.status === '미회복')
  const recovered = resolved.filter(e => e.status === '회복').length
  const shannon = avg(stable.map(s => diversity(s.pop)))
  const activity = avg(changes), cadence = storyCount * daysPerTenMinutes / days
  const parts = { survival: 30 * survival / 6, stablePopulation: 10 * (1 - booms.filter(Boolean).length / 6),
    cycles: 15 * relatives.filter(p => p.observed).length / 2, vegetation: 15 * Math.min(1, activity / 0.15),
    recovery: resolved.length ? 10 * recovered / resolved.length : null,
    cadence: 10 * Math.min(1, cadence / 10, 42 / Math.max(1, cadence)),
    diversity: 10 * shannon / Math.log(6) }
  const possible = parts.recovery === null ? 90 : 100
  const score = Object.values(parts).reduce<number>((sum, v) => sum + (v ?? 0), 0) / possible * 100
  const grouped = Object.fromEntries((['회복', '미회복', '피해 미검출', '관측 중단', '사건 진행 중'] as const)
    .map(status => [status, episodes.filter(e => e.status === status).length]))
  return { seed, days, score: round(score), applicableWeight: possible, parts, survival, species: SPECIES.map((name, i) =>
    ({name, initial: initial[i], last: last[i], peak: maxima[i], extinctDay: extinctions[i], boom: booms[i]})),
    cycles: relatives, vegetationChange: { averageFraction: round(activity), comparisons: changes.length },
    recovery: { recovered, assessable: resolved.length, counts: grouped, events: episodes.map(({area, ...e}) =>
      ({...e, cells: area.length, baseline: round(e.baseline), minimum: round(e.minimum)})) },
    chronicle: {count: storyCount, perTenMinutes: round(cadence), byKind: storyKinds, examples}, shannon: round(shannon) }
}

function main(args: string[]) {
  const allowed = ['--json', '--training', '--holdout', '--method=v1', '--method=v2']
  if (args.some(a => !allowed.includes(a) && !a.startsWith('--days=') && !a.startsWith('--seeds='))) throw Error('알 수 없는 평가 인자입니다.')
  const days = Number(args.find(a => a.startsWith('--days='))?.slice(7) ?? 2400)
  if (!Number.isInteger(days) || days < 450 || days > 7200 || days % STORY.sampleDays) throw Error('평가 기간은 450~7200일, 15일의 배수여야 합니다.')
  const seeds = args.find(a => a.startsWith('--seeds='))?.slice(8).split(',') ?? (args.includes('--training') ? training : args.includes('--holdout') ? [holdout] : [...training, holdout])
  if (!seeds.length || seeds.length > 8 || seeds.some(s => !s.trim() || s.length > 128)) throw Error('평가 시드는 1~8개까지 지정할 수 있습니다.')
  if (args.includes('--method=v1') && args.includes('--method=v2')) throw Error('회복 측정 방법을 하나만 지정하세요.')
  const method = args.includes('--method=v1') ? 1 : 2
  const results = seeds.map(seed => evaluate(seed, days, method))
  const summary = { version: method, size: [DEFAULTS.width, DEFAULTS.height], days, daysPerTenMinutes,
    mean: round(avg(results.map(r => r.score))), trainingSeeds: training, holdoutSeed: holdout, results }
  if (args.includes('--json')) console.log(JSON.stringify(summary, null, 2))
  else {
    console.log(`행성 생태 점수표 · 회복 v${method} · ${days}일 · 1배속 ${(days / DAYS_PER_SECOND / 60).toFixed(1)}분 · 훈련 외 시드 ${holdout}`)
    console.table(results.map(r => ({'시드': r.seed, '점수': r.score.toFixed(1), '생존 종': r.survival + '/6',
      '폭증 종': r.species.filter(s => s.boom).length, '순환 쌍': r.cycles.filter(s => s.observed).length + '/2',
      '식생 변화': (100 * r.vegetationChange.averageFraction).toFixed(1) + '%',
      '회복/평가 가능': r.recovery.assessable ? r.recovery.recovered + '/' + r.recovery.assessable : '미측정',
      '연대기/10분': r.chronicle.perTenMinutes.toFixed(1), '다양성 H': r.shannon.toFixed(2)})))
    console.log(`평균 ${summary.mean.toFixed(2)}점. --json을 추가하면 종별·사건별 측정값을 출력합니다.`)
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2))
