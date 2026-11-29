import test from 'node:test'
import assert from 'node:assert/strict'
import { recordHistory } from '../src/core/chronicle.ts'
import { addEcologySignal } from '../src/core/fauna.ts'
import { STORY } from '../src/core/ecology-balance.ts'
import { meadow, individual } from './ecology.fixture.ts'

test('첫 표본의 기온과 강수는 육지만 평균낸다', () => {
  const w = meadow(2, 1)
  w.land.water[1] = 1; w.land.biome[1] = 0; w.land.temperature[1] = -50
  w.climate.tempDelta = 4; w.climate.rainFactor = 0.5
  individual(w, 4, 0)
  recordHistory(w)
  assert.equal(w.history[0].temp, 18)
  assert.ok(Math.abs(w.history[0].rain - 0.325) < 1e-6)
  assert.deepEqual(w.history[0].pop, [0, 0, 0, 0, 1, 0])
  assert.equal(w.history[0].biomes[0], 1)
  recordHistory(w)
  assert.equal(w.history.length, 1)
})

test('급감 문장이 실제 출생·사망 장부의 종·원인·수·대표 위치와 일치한다', () => {
  const w = meadow()
  for (let i = 0; i < 12; i++) individual(w, 0, 4 + i)
  recordHistory(w)
  w.tick = 8
  w.animals.splice(2, 6)
  addEcologySignal(w, 'death', 9, 0, 4, '포식')
  addEcologySignal(w, 'death', 12, 0, 2, '굶주림')
  w.ledger.deaths = {'0:포식': 4, '0:굶주림': 2}
  w.tick = STORY.sampleDays; recordHistory(w)
  const e = w.chronicle.at(-1)!
  assert.equal(e.cell, 9)
  assert.equal(e.title, '산토끼 개체 수 감소')
  assert.match(e.text, /12마리에서 6마리/)
  assert.match(e.text, /출생은 0마리/)
  assert.match(e.text, /포식 4마리, 굶주림 2마리/)
  assert.doesNotMatch(e.text, /질병/)
  assert.deepEqual(w.ledger.deaths, {})
})

test('기후 시작과 종료는 표본 사이의 실제 발생일과 지점에 기록한다', () => {
  const w = meadow(); recordHistory(w)
  w.tick = 3
  addEcologySignal(w, 'climate', 13, -1, 1, '한파')
  recordHistory(w); w.tick++; recordHistory(w); recordHistory(w)
  w.tick = 9; addEcologySignal(w, 'recovery', 13, -1, 1, '한파'); recordHistory(w)
  assert.deepEqual(w.chronicle.map(e => [e.tick, e.cell, e.title]), [[0, 0, '첫 관측'], [3, 13, '한파 시작'], [9, 13, '한파 종료']])
})

test('식생 총손실과 수관 변화는 각 측정 범위를 명시한다', () => {
  const w = meadow(); recordHistory(w)
  w.land.forest.fill(0.02); w.tick = STORY.sampleDays
  w.ledger.vegetation = {'가뭄': 4.3, '방목': 1}
  recordHistory(w)
  const e = w.chronicle.at(-1)!
  assert.equal(e.title, '수관 감소')
  assert.match(e.text, /12.0%에서 2.0%/)
  assert.match(e.text, /전체 식생.*가뭄\(4.3셀/)
})

test('바이옴 경계 표본을 실제 변화 지점과 연결한다', () => {
  const w = meadow(); recordHistory(w)
  w.tick = STORY.sampleDays; w.land.biome.fill(5, 0, 8)
  addEcologySignal(w, 'transition', 5, -1, 8, '사막 확대')
  recordHistory(w)
  const e = w.chronicle.at(-1)!
  assert.equal(e.cell, 5)
  assert.equal(e.title, '사막 경계 확장')
  assert.match(e.text, /0셀에서 8셀/)
})

test('세대 흐름이 바뀌면 장기 표본의 관측값으로 시대를 나눈다', () => {
  const w = meadow()
  for (let step = 0; step <= STORY.eraSamples; step++) {
    w.tick = step * STORY.sampleDays
    w.land.forest.fill(0.1 + step * 0.012)
    recordHistory(w)
  }
  assert.equal(w.era, '숲의 확장기')
  const entry = w.chronicle.find(e => e.kind === 'era')!
  assert.equal(entry.tick, 120); assert.match(entry.text, /9.6%p/)
})

test('이주 회수는 이동한 마릿수로 바꾸지 않는다', () => {
  const w = meadow(); recordHistory(w)
  w.tick = STORY.sampleDays; w.ledger.migrations = 35
  addEcologySignal(w, 'migration', 2, 1, 30, '북쪽 이동')
  addEcologySignal(w, 'migration', 12, 1, 5, '남쪽 이동')
  recordHistory(w)
  assert.match(w.chronicle.at(-1)!.text, /35회.*북쪽 이동 30회, 남쪽 이동 5회/)
})

test('긴 적분에서도 표본·연대기 배열은 상한을 유지한다', () => {
  const w = meadow(4, 4)
  for (let i = 0; i <= STORY.maxHistory + 25; i++) {
    w.tick = i * STORY.sampleDays
    w.land.forest.fill(i % 2 ? 0.4 : 0.1)
    addEcologySignal(w, 'climate', 2, -1, 1, '가뭄')
    recordHistory(w)
  }
  assert.equal(w.history.length, STORY.maxHistory)
  assert.equal(w.chronicle.length, STORY.maxEntries)
})
