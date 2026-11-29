import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULTS } from '../src/core/balance.ts'
import { advance, createWorld } from '../src/core/engine.ts'
import { ReplayArchive } from '../src/core/replay.ts'
import { decodeSnapshot, encodeSnapshot, MAX_SNAPSHOT_BYTES, readSnapshotFile } from '../src/core/snapshot.ts'

const cfg = { ...DEFAULTS, width: 33, height: 17 }

test('홀수 크기 지도, 난수, 동물, 원인 기록과 연대기를 파일로 왕복한다', async () => {
  const w = createWorld(cfg)
  advance(w, 11)
  const id = w.nextId++
  w.animals.push({ id, species: 2, cell: 8, energy: 0.346, age: 23, sick: 2, cooldown: 12, facing: -1, action: 'eat' })
  w.ledger.deaths['질병'] = 2
  w.ledger.vegetation['화재'] = 0.003456789
  w.ledger.details.push({ kind: 'fire', species: -1, amount: 1, cell: 3, cause: '번개' })
  w.chronicle.push({ tick: w.tick, cell: 3, title: '산불', text: '번개로 마른 초지에 불이 붙었다.', kind: 'fire', era: w.era })
  w.carcasses[6] = 1.23456789
  const json = encodeSnapshot(w)
  const restored = await readSnapshotFile(new Blob([json]))
  assert.deepEqual(restored, w)
  assert.equal(encodeSnapshot(restored), json)
  advance(w, 80)
  advance(restored, 80)
  assert.deepEqual(restored, w)
})

test('깨진 버전, 격자, 위치, 집계, 원인 키와 너무 큰 파일을 거부한다', async () => {
  const w = createWorld(cfg)
  const valid = encodeSnapshot(w)
  const edited = (fn: (file: ReturnType<typeof JSON.parse>) => void) => {
    const data = JSON.parse(valid)
    fn(data)
    return JSON.stringify(data)
  }
  for (const invalid of [
    edited(f => { f.version = 999 }),
    edited(f => { f.tiles = 'bad' }),
    edited(f => { f.check = '00000000' }),
    edited(f => { f.state.climate.eventCell = cfg.width * cfg.height }),
    edited(f => { f.state.ledger.births = [-1, 0, 0, 0, 0, 0] }),
    edited(f => { f.state.ledger.deaths = JSON.parse('{"__proto__":{"x":42}}') }),
    edited(f => { f.state.rngState = null }),
    edited(f => { f.state.history = Array(4097).fill(0) }),
  ]) assert.throws(() => decodeSnapshot(invalid))
  w.land.grass[2] = NaN
  assert.throws(() => encodeSnapshot(w))
  await assert.rejects(() => readSnapshotFile(new Blob([new Uint8Array(MAX_SNAPSHOT_BYTES + 1)])))
})

test('보관 한도 밖은 시드에서 재현하고 읽기·분기·다시 재생이 미래를 섞지 않는다', () => {
  const w = createWorld(cfg)
  const archive = new ReplayArchive(w, { maxCount: 2, interval: 10 })
  for (let i = 0; i < 40; i++) { advance(w); archive.capture(w) }
  const original = encodeSnapshot(w)
  assert.deepEqual(archive.ticks, [30, 40])
  const old = archive.at(7)
  assert.equal(old.tick, 7)
  old.land.soil[0] = 0.9375
  assert.equal(encodeSnapshot(archive.at(40)), original)
  const early = archive.at(15)
  archive.fork(15)
  assert.deepEqual(archive.ticks, [])
  advance(early, 25)
  assert.equal(encodeSnapshot(early), original)
  archive.capture(early)
  assert.deepEqual(archive.ticks, [40])
})

test('바이트 한도로 가장 오래된 스냅샷을 비우고 파일에서 연 세계의 원점을 지킨다', () => {
  const w = createWorld(cfg)
  advance(w, 18)
  const first = new ReplayArchive(w, { origin: 'import' })
  const budget = Math.ceil(first.bytes * 2.8)
  const ring = new ReplayArchive(w, { origin: 'import', maxCount: 40, maxBytes: budget, interval: 5 })
  const initial = encodeSnapshot(w)
  for (let i = 0; i < 40; i++) { advance(w); ring.capture(w) }
  assert.ok(ring.bytes <= budget)
  assert.equal(ring.ticks[0], 18)
  assert.ok(ring.ticks.length <= 2)
  assert.equal(ring.oldestTick, 18)
  assert.throws(() => ring.at(17))
  assert.equal(encodeSnapshot(ring.at(18)), initial)
  assert.throws(() => new ReplayArchive(w, { origin: 'import', maxBytes: 10 }))
})
