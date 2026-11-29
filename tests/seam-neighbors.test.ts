import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { DEFAULTS } from '../src/core/balance.ts'
import { advance, createWorld } from '../src/core/engine.ts'
import { stepFauna } from '../src/core/fauna.ts'
import { ReplayArchive } from '../src/core/replay.ts'
import { decodeSettings, encodeSettings } from '../src/core/share.ts'
import { decodeSnapshot, encodeSnapshot } from '../src/core/snapshot.ts'
import { individual, meadow } from './ecology.fixture.ts'

test('좁은 끝 구역 건너편의 위협을 양방향과 양극에서 감지하고, 온전한 구역의 행동 순서는 보존한다', () => {
  function escape(width: number, x: number, fox: number, row: number, neighborRule: 1 | 2) {
    const world = meadow(width, 16)
    world.settings.neighborRule = neighborRule
    const hare = individual(world, 0, row * width + x)
    individual(world, 3, row * width + fox, {energy:95})
    stepFauna(world, () => 0)
    return hare.cell % width
  }
  for (const row of [0, 8, 15]) {
    for (const [width, right] of [[32, 27], [36, 34], [256, 251]]) {
      assert.equal(escape(width, 0, right, row, 1), 0)
      assert.equal(escape(width, right, 0, row, 1), right)
      assert.equal(escape(width, 0, right, row, 2), 1)
      assert.equal(escape(width, right, 0, row, 2), right - 1)
    }
    for (const rule of [1, 2] as const) {
      assert.equal(escape(35, 0, 30, row, rule), 1)
      assert.equal(escape(35, 30, 0, row, rule), 29)
      assert.equal(escape(32, 0, 26, row, rule), 0)
    }
  }
})

test('거리 7의 동종 감염원은 밀집에 포함하고 거리 8은 제외한다', () => {
  for (const rule of [1,2] as const) for (const x of [24,25,31]) {
    const w = meadow(32,16)
    w.settings.neighborRule = rule
    const rabbit = individual(w,0,256)
    for (let i=0;i<6;i++) individual(w,0,256)
    individual(w,0,256+x,{sick:10})
    stepFauna(w,()=>0.01)
    assert.equal(rabbit.sick,x===31 || (x===25 && rule===2) ? 14 : 0)
  }
})

// ed3f3cf의 64×32 솔바람 공유 문자열. 해시는 식사 기록 전후의 원본 코어에서 각각 측정했다.
const oldCode = 'PB1.eyJzZWVkIjoi7IaU67CU656MIiwid2lkdGgiOjY0LCJoZWlnaHQiOjMyLCJzZWFSYXRpbyI6MC40OCwiYmFzZVRlbXAiOjE0LCJzcGVjaWVzIjpbdHJ1ZSx0cnVlLHRydWUsdHJ1ZSx0cnVlLHRydWVdfQ'
const old120 = '0c76fad44b7de630416864bbd5db8d549cb6b6a46c302a76b7cf2a83e7f9552a'
const old180 = 'aa9473be4735dadc5c9f48c6b45db2876dc03000c7665962ce914047977dde03'
const digest = (text: string) => createHash('sha256').update(text).digest('hex')

test('이전 공유·파일과 새로운 공유·파일이 각자의 시드 원점, 되감기와 분기 후 행동을 재현한다', () => {
  const settings = {...DEFAULTS,width:64,height:32}
  const populations = []
  for (const rule of [1, 2] as const) {
    const code = rule === 1 ? oldCode : encodeSettings(settings)
    assert.ok(code.startsWith('PB' + rule + '.'))
    const world = createWorld(decodeSettings(code))
    assert.equal(encodeSettings(world.settings),code)
    advance(world,120)
    const at120 = encodeSnapshot(world)
    advance(world,60)
    const at180 = encodeSnapshot(world)
    populations.push(world.animals)
    assert.equal(JSON.parse(at180).version,rule)
    if (rule === 1) {
      assert.equal(digest(at120),'79264d21381b3ee130300f31e41ea4b5abc9f925e32e98e05559378bdef4bf23')
      assert.equal(digest(at180),'8a3a135c10262c03a7f35fdd15d6b9db3d5e3ba56283d66c7dd3bdf23ee8d26e')
      for (const [day,sha] of [[120,old120],[180,old180]] as const) {
        const unseen = createWorld(world.settings,0,0,day)
        advance(unseen,day)
        const oldFile = encodeSnapshot(unseen)
        assert.equal(digest(oldFile),sha)
        const reopened = decodeSnapshot(oldFile)
        assert.deepEqual(reopened.meals,[])
        assert.equal(encodeSnapshot(reopened),oldFile)
      }
    }
    const opened = decodeSnapshot(at180)
    assert.equal(encodeSettings(opened.settings),code)
    assert.equal(encodeSnapshot(opened),at180)
    const archive = new ReplayArchive(opened,{origin:'import'})
    const before = archive.fromSeed()
    advance(before,120)
    assert.equal(encodeSnapshot(before),at120)
    const proof = structuredClone(before)
    advance(proof,60)
    assert.equal(encodeSnapshot(proof),at180)
    const branch = new ReplayArchive(before)
    before.singleExtinctionThrough = branch.fork(before.tick)
    advance(before,60)
    assert.equal(encodeSnapshot(before),at180)
  }
  assert.notDeepEqual(populations[0],populations[1])
})

test('알 수 없는 규칙이나 파일·공유 머리글과 모순되는 규칙을 거부한다', () => {
  const data = JSON.parse(encodeSnapshot(createWorld({...DEFAULTS,width:32,height:16})))
  for (const invalid of [0, 3, null, '2', 1]) {
    data.state.settings.neighborRule = invalid
    assert.throws(() => decodeSnapshot(JSON.stringify(data)),/이웃 탐색 규칙/)
    const payload = Buffer.from(JSON.stringify(data.state.settings)).toString('base64url')
    assert.throws(() => decodeSettings('PB2.' + payload),/이웃 탐색 규칙/)
  }
  assert.throws(() => decodeSettings('PB11.' + oldCode.slice(4)),/공유 문자열/)
})
