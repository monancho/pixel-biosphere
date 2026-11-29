import { BIOMES, FAUNA, SPECIES, STORY, WEATHER, lastStorySample, validateSettings, isPlanetVersion, type PlanetVersion } from './balance.ts'
import { cellDistance } from './fauna.ts'
import { emptyRoutes, passageGate, routeGates, routeLines } from './routes.ts'
import type { Land, World } from './types.ts'
import type { ObservationReader,ObservationRule } from './observation-rule.ts'

const FORMAT = 'pixel-biosphere'
export const SNAPSHOT_VERSION = 10
export const MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024
const floats = ['elevation', 'temperature', 'rain', 'soil', 'grass', 'shrub', 'forest', 'loss', 'fire'] as const
const littleEndian = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1
const maxInteger = Number.MAX_SAFE_INTEGER
type State = Omit<World, 'land' | 'carcasses'>
type Dict = Record<string, unknown>
type Plane = Float32Array | Uint8Array | Int32Array

function check(ok: unknown, name: string): asserts ok {
  if (!ok) throw Error('행성 기록에서 ' + name + ' 값을 확인하세요.')
}

function record(x: unknown, name: string): Dict {
  check(x !== null && typeof x === 'object' && !Array.isArray(x), name)
  const object = x as Dict
  check(!Object.hasOwn(object, '__proto__') && !Object.hasOwn(object, 'prototype') && !Object.hasOwn(object, 'constructor'), name)
  return object
}

function number(x: unknown, min: number, max: number, key: string): number {
  check(typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max, key)
  return x
}
function integer(x: unknown, min: number, max: number, key: string): number {
  check(Number.isSafeInteger(x), key)
  return number(x, min, max, key)
}
function string(x: unknown, key: string, max = 256): void {
  check(typeof x === 'string' && x.length <= max, key)
}
function list(x: unknown, limit: number, key: string): unknown[] {
  check(Array.isArray(x) && x.length <= limit, key)
  return x
}
function counts(x: unknown, size: number, key: string): void {
  const xs = list(x, size, key)
  check(xs.length === size, key)
  for (const value of xs) integer(value, 0, maxInteger, key)
}
function lastRouteClose(tick: number) {
  const offset = tick % WEATHER.seasonLength
  return offset === WEATHER.seasonLength - 1 ? tick : tick - offset - 1
}
function validateRoutes(value: unknown, tick: number, width: number, height: number, nextId: number) {
  const r = record(value, '이주 통로'), days = WEATHER.seasonLength
  const start = integer(r.start, 0, maxInteger, '통로 관측 시작일')
  check(start % days === 0, '통로 관측 시작 계절')
  const current = list(r.current, routeGates, '이번 계절 통로')
  const offset = tick % days, quarter = Math.floor(tick / days)
  // 0일은 생성 시점이다. 그다음 계절부터는 첫날(오프셋 0)에도 실제 이동이 있다.
  const firstOffset = quarter === 0 ? 1 : 0
  check(!current.length || (tick > 0 && tick >= start && offset < days - 1), '이번 계절 통로 관측 기간')
  const maxPassages = days * 8192
  for (const [i, item] of current.entries()) {
    if (item === null) continue
    const p = record(item, '통과 기록')
    const count = integer(p.count, 1, (offset - firstOffset + 1) * 8192, '통과 횟수')
    const cell = integer(p.cell, 0, width * height - 1, '첫 통과 지점')
    const line = Math.floor(i / STORY.routeColumns)
    const fromY = Math.floor(cell / width) + (line % 2 ? -1 : 1)
    check(passageGate(width, height, fromY, cell) === i, '통과 구간')
    const dates = list(p.dates, STORY.routeWitnesses, '통과 날짜'), ids = list(p.ids, STORY.routeWitnesses, '통과 개체')
    check(Math.min(dates.length, ids.length) >= 1 && Math.max(dates.length, ids.length) <= count, '통과 표본')
    let last = firstOffset - 1
    for (const date of dates) last = integer(date, last + 1, offset, '통과 날짜')
    for (const id of ids) integer(id, 1, nextId - 1, '통과 개체')
    check(new Set(ids).size === ids.length, '중복 통과 개체')
  }
  const previous = list(r.previous, 4, '지난 계절')
  check(previous.length === 4, '지난 계절 수')
  const firstQuarter = start / days
  const lastDay = lastRouteClose(tick), lastFinished = Math.floor(lastDay / days)
  if (r.closedAt !== undefined) check(lastDay >= start && r.closedAt === lastDay, '마지막 통로 마감일')
  for (const [season, slots] of previous.entries()) {
    const summaries = list(slots, routeLines, '지난 계절 위도선')
    const firstMatching = firstQuarter + (season - firstQuarter % 4 + 4) % 4
    check(!summaries.length || firstMatching <= lastFinished, '완료되지 않은 지난 계절')
    for (const item of summaries) {
      if (item === null) continue
      const group = record(item, '통과 분포'), leader = integer(group.leader, 0, STORY.routeColumns - 1, '우세 통로')
      const values = list(group.counts, STORY.routeColumns, '경도별 통과 횟수').map(n => integer(n, 0, maxPassages, '통과 횟수'))
      const highest = Math.max(...values), total = values.reduce((a,b)=>a+b,0)
      check(values.length === STORY.routeColumns && total >= STORY.routePassages && total <= maxPassages &&
        highest >= STORY.routeWitnesses && values.indexOf(highest) === leader && values.lastIndexOf(highest) === leader, '통과 분포')
    }
  }
  return start
}
function amountMap(x: unknown, key: string) {
  const entries = Object.entries(record(x, key))
  check(entries.length <= 128, key)
  for (const [cause, amount] of entries) {
    string(cause, key, 96)
    number(amount, 0, maxInteger, key)
  }
}

/** 향후 추가되는 선택 필드도 유한한 숫자와 크기가 제한된 JSON 값만 보존한다. */
function boundedTree(x: unknown, depth = 0): void {
  check(depth <= 10, '중첩 깊이')
  if (x === null || typeof x === 'boolean') return
  if (typeof x === 'number') { check(Number.isFinite(x), '유한한 숫자'); return }
  if (typeof x === 'string') { string(x, '문자열', 2048); return }
  if (Array.isArray(x)) {
    check(x.length <= 8192, '배열 길이')
    for (const child of x) boundedTree(child, depth + 1)
  } else {
    const entries = Object.entries(record(x, '객체'))
    check(entries.length <= 128, '객체 크기')
    for (const [key, child] of entries) {
      string(key, '키 길이', 96)
      boundedTree(child, depth + 1)
    }
  }
}

function validateState(value: unknown, formatRule?: PlanetVersion): State {
  const s = record(value, '상태')
  boundedTree(s)
  const cfg = validateSettings(s.settings, formatRule), n = cfg.width * cfg.height
  const tick = integer(s.tick, 0, maxInteger, '시점')
  const mealsAfter = s.mealsAfter === undefined ? tick : integer(s.mealsAfter, 0, maxInteger, '식사 관측 경계')
  const through = s.singleExtinctionThrough === undefined ? lastStorySample(tick) :
    integer(s.singleExtinctionThrough, 0, maxInteger, '이전 멸종 기록의 마지막 표본')
  check(through === lastStorySample(through), '이전 멸종 기록의 표본 간격')
  integer(s.rngState, 0, 0xffffffff, '난수')
  const next = integer(s.nextId, 1, maxInteger, '다음 개체 번호')
  const routeStart = s.routes === undefined ? undefined : validateRoutes(s.routes, tick, cfg.width, cfg.height, next)
  string(s.era, '시대')
  const animals = new Map<number,Dict>()
  for (const item of list(s.animals, 8192, '개체 목록')) {
    const a = record(item, '개체')
    const id = integer(a.id, 1, next - 1, '개체 번호')
    check(!animals.has(id), '중복 개체 번호')
    animals.set(id,a)
    integer(a.cell, 0, n - 1, '개체 위치')
    integer(a.species, 0, SPECIES.length - 1, '종 번호')
    for (const k of ['age', 'sick', 'cooldown']) integer(a[k], 0, maxInteger, k)
    number(a.energy, 0, 1e7, '에너지')
    check(a.facing === 1 || a.facing === -1, '개체 방향')
    string(a.action, '행동', 96)
  }
  const meals = s.meals === undefined ? [] : list(s.meals, animals.size, '당일 식사 목록')
  const diners = new Set<number>()
  for (const item of meals) {
    const m = record(item, '당일 식사'), id = integer(m.id, 1, next - 1, '섭식 개체 번호')
    const a = animals.get(id), species = a?.species
    check(a && !diners.has(id) && tick > mealsAfter && (species === 3 || species === 4) &&
      Number(a.age) > 0 && Number(a.energy) > 0 && (a.action === 'eat' || a.action === 'sleep'), '식사 관측 대상과 날짜')
    diners.add(id)
    check((m.carrion === true || m.hunt !== undefined) && (m.carrion === undefined || m.carrion === true) &&
      Object.keys(m).every(k => k === 'id' || k === 'carrion' || k === 'hunt'), '당일 식사 종류')
    if (m.hunt !== undefined) {
      const hunt = list(m.hunt, 2, '사냥 증거')
      const prey = integer(hunt[0], 0, SPECIES.length - 1, '사냥한 먹이 종')
      const site = integer(hunt[1], 0, n - 1, '사냥 지점')
      const diet: readonly number[] = FAUNA.prey[species]
      check(diet.includes(prey) && cellDistance(cfg.width, Number(a.cell), site) <= FAUNA.huntRadius[species], '사냥 대상과 거리')
      // 같은 셀에서 사냥하면 사체가 바닥나거나 이미 배가 차서 두 번째 몫은 없다.
      check(!m.carrion || site !== a.cell, '같은 지점의 중복 식사')
    }
  }
  const c = record(s.climate, '기후')
  number(c.tempDelta, -300, 300, '기온 편차')
  number(c.rainFactor, 0, 100, '강수 배수')
  number(c.wind, -1, 1, '풍향')
  integer(c.season, 0, 3, '계절')
  check(typeof c.night === 'boolean', '밤낮')
  string(c.event, '기후 사건')
  integer(c.eventCell, -1, n - 1, '사건 위치')
  integer(c.eventUntil, 0, maxInteger, '사건 종료일')
  const ledger = record(s.ledger, '원인 집계')
  amountMap(ledger.vegetation, '식생 손실')
  amountMap(ledger.deaths, '사망 원인')
  counts(ledger.births, SPECIES.length, '출생 수')
  number(ledger.grazed, 0, maxInteger, '방목량')
  number(ledger.migrations, 0, maxInteger, '이동')
  for (const item of list(ledger.details, 4096, '관찰 신호')) {
    const d = record(item, '신호')
    integer(d.cell, -1, n - 1, '신호 위치')
    integer(d.species, -1, SPECIES.length - 1, '신호 종')
    number(d.amount, 0, maxInteger, '신호량')
    string(d.kind, '신호 종류')
    string(d.cause, '신호 원인')
    if (d.tick !== undefined) integer(d.tick, 0, tick, '신호 시점')
  }
  let previous = 0
  for (const item of list(s.history, 4096, '그래프 표본')) {
    const sample = record(item, '표본')
    previous = integer(sample.tick, previous, tick, '그래프 시점')
    counts(sample.pop, SPECIES.length, '종별 개체 수')
    counts(sample.biomes, BIOMES.length, '바이옴 면적')
    for (const k of ['temp', 'rain', 'green', 'forest']) number(sample[k], -maxInteger, maxInteger, k)
    string(sample.era, '표본 시대')
  }
  for (const item of list(s.chronicle, 4096, '연대기')) {
    const e = record(item, '연대기 항목')
    const recorded = integer(e.tick, 0, tick, '사건 시점')
    const cell = integer(e.cell, e.kind === 'migration-route' ? 0 : -1, n - 1, '사건 위치')
    if (e.kind === 'migration-route') {
      check(recorded % WEATHER.seasonLength === WEATHER.seasonLength - 1, '통로 판정일')
      const onset = recorded - WEATHER.seasonLength + 1
      check(routeStart !== undefined && onset - WEATHER.year >= routeStart, '통로 전년도 관측 기간')
      integer(e.witnessTick, onset, recorded, '첫 통과일')
      const y = Math.floor(cell / cfg.width)
      check(passageGate(cfg.width, cfg.height, y - 1, cell) >= 0 ||
        passageGate(cfg.width, cfg.height, y + 1, cell) >= 0, '첫 통과 경계')
    } else {
      check(e.witnessTick === undefined, '통과일의 사건 종류')
    }
    for (const k of ['title', 'kind', 'era']) string(e[k], k)
    string(e.text, '연대기 문장', 2048)
  }
  return { ...s, settings: cfg, singleExtinctionThrough: through, mealsAfter, meals } as State
}

function reverseWords(bytes: Uint8Array, width: number) {
  if (littleEndian || width === 1) return
  for (let i = 0; i < bytes.length; i += width) {
    for (let j = 0; j < width / 2; j++) {
      const a = i + j, b = i + width - 1 - j
      const first = bytes[a]
      bytes[a] = bytes[b]
      bytes[b] = first
    }
  }
}

function validPlane(a: Plane, n: number, low: number, high: number, key: string) {
  check(a.length === n, key)
  for (let i = 0; i < n; i++) check(a[i] >= low && a[i] <= high, key)
}
function checkWorldPlanes(land: Land, carcasses: Float32Array, n: number, version: number) {
  for (const key of floats) {
    check(land[key] instanceof Float32Array, key)
    const min = key === 'temperature' ? -300 : key === 'elevation' ? (version===10?-1.06:-1) : 0
    // 조산 융기와 해저 협곡이 초기 정규화 범위를 넘을 수 있다.
    const max = key === 'temperature' ? 300 : key === 'elevation' && version === 10 ? 1.5 : key === 'elevation' && version === 9 ? 1.035 : 1
    validPlane(land[key], n, min, max, key)
  }
  check(land.water instanceof Uint8Array && land.biome instanceof Uint8Array, '지형 분류')
  check(land.downstream instanceof Int32Array && carcasses instanceof Float32Array, '배수·사체')
  validPlane(land.water, n, 0, 3, '수면')
  validPlane(land.biome, n, 0, BIOMES.length - 1, '바이옴')
  validPlane(land.downstream, n, -1, n - 1, '하류')
  validPlane(carcasses, n, 0, 1e9, '사체')
}

function toBase64(bytes: Uint8Array) {
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 16384) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)))
  return btoa(chunks.join(''))
}
function fromBase64(text: string) {
  let binary: string
  try { binary = atob(text) } catch { throw Error('지도 격자 인코딩이 손상됐습니다.') }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

const bytesPerCell = floats.length * 4 + 2 + 4 + 4
function checksum(bytes: Uint8Array) {
  let value = 2166136261
  for (let i = 0; i < bytes.length; i++) value = Math.imul(value ^ bytes[i], 16777619)
  return (value >>> 0).toString(16).padStart(8, '0')
}
function checkSize(text: string) {
  check(typeof text === 'string' && text.length <= MAX_SNAPSHOT_BYTES, '파일 크기')
  if (text.length * 3 > MAX_SNAPSHOT_BYTES) check(new TextEncoder().encode(text).length <= MAX_SNAPSHOT_BYTES, '파일 크기')
}

function packPlanes(land: Land, carcasses: Float32Array, n: number) {
  const bytes = new Uint8Array(n * bytesPerCell)
  let offset = 0
  for (const plane of [...floats.map(key => land[key]), land.water, land.biome, land.downstream, carcasses]) {
    const slice = bytes.subarray(offset, offset + plane.byteLength)
    slice.set(new Uint8Array(plane.buffer, plane.byteOffset, plane.byteLength))
    reverseWords(slice, plane.BYTES_PER_ELEMENT)
    offset += plane.byteLength
  }
  return bytes
}

function unpackPlanes(bytes: Uint8Array, n: number) {
  let at = 0
  function take(width: number) {
    const view = bytes.slice(at, at + width * n)
    reverseWords(view, width)
    at += view.byteLength
    return view.buffer
  }
  const land = {} as Land
  for (const key of floats) land[key] = new Float32Array(take(4))
  land.water = new Uint8Array(take(1))
  land.biome = new Uint8Array(take(1))
  land.downstream = new Int32Array(take(4))
  const carcasses = new Float32Array(take(4))
  return { land, carcasses }
}

export function encodeSnapshot(world: World,observationDay?:number,rule:ObservationRule='pb9'): string {
  check(rule==='pb9'||((world.settings.terrainVersion??0)>=9&&rule==='floodplain-v1'&&observationDay!==undefined),'관측 규칙과 날짜')
  const { land, carcasses, ...state } = world
  const {singleExtinctionThrough, mealsAfter, meals, ...meta} = validateState(state)
  const { neighborRule = 2, terrainVersion, ...settings } = meta.settings
  meta.settings = settings
  const n = meta.settings.width * meta.settings.height
  checkWorldPlanes(land, carcasses, n, terrainVersion??neighborRule)
  const bytes = packPlanes(land, carcasses, n)
  // 저장일에 끝나는 이전 관측 경계는 필드를 생략해 기존 파일 표현을 보존한다.
  const stored = {...meta,
    ...(singleExtinctionThrough === lastStorySample(meta.tick) ? {} : {singleExtinctionThrough}),
    ...(mealsAfter === meta.tick ? {} : {mealsAfter}), ...(meals.length ? {meals} : {})}
  const text = JSON.stringify({ format: FORMAT, version: terrainVersion??neighborRule, state: stored,
    tiles: toBase64(bytes), check: checksum(bytes),
    ...(rule==='floodplain-v1'?{observationRule:rule}:{}),
    ...(((terrainVersion??0)>=5)&&observationDay!==undefined?{observationDay:integer(Math.floor(observationDay),1,maxInteger,'환경 관측일'),observationSecond:integer(Math.round((observationDay%1)*86400),0,86399,'환경 관측 시각')} : {}),
    ...(terrainVersion===4&&observationDay!==undefined?{observationDay:integer(observationDay,1,maxInteger,'환경 관측일')}:{}) })
  checkSize(text)
  return text
}

export function decodeSnapshot(text: string,onObservation?:ObservationReader): World {
  checkSize(text)
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw Error('행성 파일의 JSON을 읽을 수 없습니다.') }
  const file = record(parsed, '파일')
  check(file.format === FORMAT && isPlanetVersion(file.version), '파일 형식·버전')
  check(file.observationRule===undefined||(file.version>=9&&file.observationRule==='floodplain-v1'&&file.observationDay!==undefined),'관측 규칙과 날짜')
  const state = validateState(file.state, file.version)
  // 이전 파일에서 관측하지 않은 계절은 비워 두고, 다음 온전한 계절부터 비교한다.
  state.routes ??= emptyRoutes(state.tick ? (Math.floor(state.tick / WEATHER.seasonLength) + 1) * WEATHER.seasonLength : 0)
  // 마감일을 저장하지 않던 통로 파일도 완료일까지의 관측 상태를 그대로 이어 간다.
  const lastClosed = lastRouteClose(state.tick)
  if (lastClosed >= state.routes.start) state.routes.closedAt ??= lastClosed
  const n = state.settings.width * state.settings.height
  const length = n * bytesPerCell
  check(typeof file.tiles === 'string' && file.tiles.length === 4 * Math.ceil(length / 3), '지도 격자 길이')
  const bytes = fromBase64(file.tiles)
  check(bytes.length === length && checksum(bytes) === file.check, '지도 검사값')
  const { land, carcasses } = unpackPlanes(bytes, n)
  checkWorldPlanes(land, carcasses, n, file.version)
  if((file.version>=4)&&file.observationDay!==undefined){
    const day=integer(file.observationDay,1,maxInteger,'환경 관측일')
    onObservation?.(day+(file.version>=5?integer(file.observationSecond??0,0,86399,'환경 관측 시각')/86400:0),file.observationRule??'pb9')
  }
  return { ...state, land, carcasses }
}

export async function readSnapshotFile(file: Blob,onObservation?:ObservationReader): Promise<World> {
  check(file.size <= MAX_SNAPSHOT_BYTES, '파일 크기')
  return decodeSnapshot(await file.text(),onObservation)
}


/** 실행 중인 코어가 만든 기록은 원시 바이트로 보관한다. 파일용 문자열 변환은 내보낼 때만 한다. */
export interface Checkpoint { meta: Uint8Array; tiles: Uint8Array }

export function captureCheckpoint(world: World): Checkpoint {
  const { land, carcasses, ...state } = world
  return { meta: new TextEncoder().encode(JSON.stringify(state)),
    tiles: packPlanes(land, carcasses, state.settings.width * state.settings.height) }
}

export function restoreCheckpoint(point: Checkpoint): World {
  const state: State = JSON.parse(new TextDecoder().decode(point.meta))
  return { ...state, ...unpackPlanes(point.tiles, state.settings.width * state.settings.height) }
}
