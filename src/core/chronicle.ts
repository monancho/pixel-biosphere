import type { Entry, Sample, Signal, World } from './types.ts'
import { FAUNA, STORY as B, WEATHER } from './ecology-balance.ts'
import { finishRouteSeason } from './routes.ts'
import { plantCover } from './flora.ts'

function signalTick(signal: Signal, fallback: number) {
  return (signal as Signal & { tick?: number }).tick ?? fallback
}

function observe(w: World): Sample {
  const { land, climate } = w
  const pop = Array<number>(FAUNA.names.length).fill(0)
  const biomes = Array<number>(9).fill(0)
  let count = 0, temp = 0, rain = 0, forest = 0, green = 0
  for (const a of w.animals) pop[a.species]++
  for (let i = 0; i < land.water.length; i++) {
    biomes[land.biome[i]]++
    if (land.water[i] === 1 || land.water[i] === 2) continue
    count++
    temp += land.temperature[i] + climate.tempDelta
    rain += Math.max(0, Math.min(1, land.rain[i] * climate.rainFactor))
    forest += land.forest[i]
    green += plantCover(land,i)
  }
  const n = Math.max(1, count)
  return { tick: w.tick, pop, biomes, temp: temp / n, rain: rain / n, forest: forest / n, green: green / n, era: w.era }
}

function representative(w: World) {
  if (w.animals.length) return w.animals[0].cell
  return Math.max(0, w.land.water.findIndex(v => v === 0 || v === 3))
}

function append(w: World, entry: Entry) {
  w.chronicle.push(entry)
  if (w.chronicle.length > B.maxEntries) w.chronicle.splice(0, w.chronicle.length - B.maxEntries)
}
function enter(w: World, kind: string, cell: number, title: string, text: string, tick = w.tick) {
  append(w, { tick, cell, kind, title, text, era: w.era })
}

function recent(w: World, kind: string, days: number) {
  for (let i = w.chronicle.length - 1; i >= 0; i--) {
    const entry = w.chronicle[i]
    if (entry.tick < w.tick - days) break
    if (entry.kind === kind) return true
  }
  return false
}

const weatherPhrases: Record<string, string> = {
  '가뭄': '평년보다 적은 비가 내리기 시작했다.',
  '홍수': '빗물이 불어 저지대 풀밭이 잠기기 시작했다.',
  '한파': '한기가 내려와 평년보다 기온이 낮아지기 시작했다.',
  '화산': '분화구 주변의 식생이 타고 화산재가 땅에 쌓였다.',
  '빙하기': '한 해를 넘기는 추위가 시작됐다.',
  '온난기': '한 해를 넘기는 더운 시기가 시작됐다.',
}

function weatherEntries(w: World) {
  for (const s of w.ledger.details) {
    if (s.kind === 'fire' && signalTick(s, w.tick) === w.tick && !recent(w, 'fire', B.sampleDays)) {
      enter(w, 'fire', s.cell, '산불 발화', s.cause + '로 이곳의 식생에 불이 붙었다.')
    }
    if ((s.kind !== 'climate' && s.kind !== 'recovery') || signalTick(s, w.tick) !== w.tick) continue
    if (w.chronicle.some(e => e.tick === w.tick && e.kind === s.kind && e.cell === s.cell)) continue
    if (s.kind === 'climate') enter(w, 'climate', s.cell, s.cause + ' 시작', weatherPhrases[s.cause] ?? '기후 변화가 관측됐다.')
    else enter(w, 'recovery', s.cell, s.cause + ' 종료', s.cause + ' 기간이 끝나 기온과 강수가 그 계절의 평년값으로 돌아왔다.')
  }
}

function population(w: World, before: Sample, after: Sample) {
  if (w.tick > w.singleExtinctionThrough) {
    let recorded = false
    for (let s = 0; s < after.pop.length; s++) {
      if (before.pop[s] > 0 && after.pop[s] === 0) {
        reportPopulation(w, before, after, s)
        recorded = true
      }
    }
    if (recorded) return true
  }
  let species = -1, best = 0
  for (let s = 0; s < after.pop.length; s++) {
    const delta = Math.abs(after.pop[s] - before.pop[s])
    const relative = delta / Math.max(1, before.pop[s])
    const extinct = before.pop[s] > 0 && after.pop[s] === 0
    if (!extinct && (delta < B.minAnimals || relative < B.popDelta || recent(w, 'population', B.reportInterval))) continue
    const weight = delta * relative + (extinct ? 10000 : 0)
    if (weight > best) { best = weight; species = s }
  }
  if (species < 0) return false
  reportPopulation(w, before, after, species)
  return true
}

function reportPopulation(w: World, before: Sample, after: Sample, species: number) {
  const name = FAUNA.names[species]
  const older = before.pop[species], newer = after.pop[species]
  const deaths = Object.entries(w.ledger.deaths).filter(([key, n]) => key.startsWith(species + ':') && n > 0)
    .sort((a, b) => b[1] - a[1]).map(([key, n]) => ({ cause: key.slice(key.indexOf(':') + 1), n }))
  const births = w.ledger.births[species] ?? 0
  const deathText = deaths.map(d => d.cause + ' ' + d.n + '마리').join(', ')
  const direction = newer > older ? '증가' : newer ? '감소' : '멸종'
  const witness = w.ledger.details.find(s => s.species === species && (newer > older ? s.kind === 'birth' : s.kind === 'death' && s.cause === deaths[0]?.cause))
  let details = `${B.sampleDays}일 동안 ${older}마리에서 ${newer}마리로 변했다. 출생은 ${births}마리였다.`
  if (deathText) details += ` 사망 원인별 기록은 ${deathText}였다.`
  details += witness ? ' 지도는 이 기간 해당 사건이 처음 기록된 지점을 표시한다.' : ' 지도는 행성의 대표 관측점을 표시한다.'
  enter(w, 'population', witness?.cell ?? representative(w), name + ' 개체 수 ' + direction, details)
}

function vegetation(w: World, before: Sample, after: Sample) {
  if (recent(w, 'flora', B.reportInterval)) return false
  const dryChange = after.biomes[5] - before.biomes[5]
  const forestChange = after.forest - before.forest
  const greenChange = after.green - before.green
  let title = '', text = ''
  if (Math.abs(dryChange) > Math.max(2, w.land.water.length * B.desertDelta)) {
    title = dryChange > 0 ? '사막 경계 확장' : '사막 경계 후퇴'
    text = `사막이 차지하는 면적이 ${before.biomes[5]}셀에서 ${after.biomes[5]}셀로 변했다.`
  } else if (Math.abs(forestChange) > B.forestDelta) {
    title = forestChange > 0 ? '수관 확장' : '수관 감소'
    text = `육지 평균 수관 밀도가 ${(before.forest * 100).toFixed(1)}%에서 ${(after.forest * 100).toFixed(1)}%로 변했다.`
  } else if (Math.abs(greenChange) > B.greenDelta) {
    title = greenChange > 0 ? '식생 회복' : '식생 후퇴'
    text = `육지의 평균 식생 피복이 ${(before.green * 100).toFixed(1)}%에서 ${(after.green * 100).toFixed(1)}%로 변했다.`
  } else return false
  const cause = Object.entries(w.ledger.vegetation).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0]
  const transition = title.startsWith('사막') ? (dryChange > 0 ? '사막 확대' : '사막 후퇴') : title.startsWith('수관') ? (forestChange > 0 ? '숲 확대' : '숲 후퇴') : ''
  const witness = w.ledger.details.find(s => s.kind === 'transition' && s.cause === transition)
  let cell = witness?.cell ?? representative(w)
  if (cause) {
    text += ` 같은 기간 전체 식생에서 가장 많이 기록된 손실은 ${cause[0]}(${cause[1].toFixed(1)}셀 밀도 합계)였다.`
    if (!witness) cell = w.ledger.details.find(s => s.cause === cause[0])?.cell ?? cell
  }
  text += witness ? ' 지도는 실제 바이옴 경계가 이동한 지점을 표시한다.' : ' 지도는 이 기간의 대표 관측점을 표시한다.'
  enter(w, 'flora', cell, title, text)
  return true
}

function migration(w: World) {
  if (w.ledger.migrations < B.migrations || recent(w, 'migration', B.migrationInterval)) return
  const moves = w.ledger.details.filter(s => s.kind === 'migration')
  const first = [...moves].sort((a, b) => b.amount - a.amount)[0]
  if (!first) return
  const counts = moves.map(s => `${s.cause} ${Math.round(s.amount)}회`).join(', ')
  enter(w, 'migration', first.cell, '순록 무리의 계절 이동', `계절 서식 위도에 가까워진 순록의 이동을 ${w.ledger.migrations}회 기록했다. 방향별로는 ${counts}였다.`)
}

function era(w: World, sample: Sample) {
  if (w.tick < B.eraDays || recent(w, 'era', B.eraDays)) return
  const baseline = w.history.at(-B.eraSamples)
  if (!baseline) return
  let name = '', text = ''
  if (w.climate.event === '빙하기' || w.climate.event === '온난기') {
    name = w.climate.event === '빙하기' ? '긴 서리의 시대' : '긴 온기의 시대'
    text = `${w.climate.event}의 영향 아래 이번 육지 평균 기온은 ${sample.temp.toFixed(1)}°C였다.`
  } else {
    const interval = w.tick - baseline.tick
    const forest = sample.forest - baseline.forest
    const green = sample.green - baseline.green
    if (Math.abs(forest) >= B.eraForestDelta) {
      name = forest > 0 ? '숲의 확장기' : '성긴 숲의 시대'
      text = `${interval}일 동안 육지 평균 수관 밀도가 ${(Math.abs(forest) * 100).toFixed(1)}%p ${forest > 0 ? '높아졌다' : '낮아졌다'}.`
    } else if (Math.abs(green) >= B.eraGreenDelta) {
      name = green > 0 ? '푸른 회복기' : '풀밭의 후퇴기'
      text = `${interval}일 동안 식생 피복이 ${(Math.abs(green) * 100).toFixed(1)}%p ${green > 0 ? '늘었다' : '줄었다'}.`
    }
  }
  if (!name || name === w.era) return
  w.era = sample.era = name
  enter(w, 'era', w.climate.eventCell >= 0 ? w.climate.eventCell : representative(w), name, text)
}

/** 일일 코어 단계가 모두 적용된 뒤 호출한다. 기간 집계는 표본으로 확정한 뒤 비운다. */
export function recordHistory(w: World) {
  weatherEntries(w)
  if (w.tick % WEATHER.seasonLength === WEATHER.seasonLength - 1) {
    for (const entry of finishRouteSeason(w)) append(w, entry)
  }
  if (w.tick % B.sampleDays || w.history.at(-1)?.tick === w.tick) return
  const sample = observe(w)
  const prev = w.history.at(-1)
  if (prev) {
    era(w, sample)
    if (!population(w, prev, sample) && !vegetation(w, prev, sample)) migration(w)
  } else {
    enter(w, 'origin', representative(w), '첫 관측', `육지 평균 기온 ${sample.temp.toFixed(1)}°C, 동물 ${w.animals.length}마리에서 관측을 시작했다.`)
  }
  w.history.push(sample)
  if (w.history.length > B.maxHistory) w.history.shift()
  w.ledger = { vegetation: {}, deaths: {}, births: Array(FAUNA.names.length).fill(0), grazed: 0, migrations: 0, details: [] }
}
