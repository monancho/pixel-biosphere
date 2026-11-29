import test from 'node:test'
import assert from 'node:assert/strict'
import { seedFauna, stepFauna } from '../src/core/fauna.ts'
import { individual, meadow, stream } from './ecology.fixture.ts'

test('초기 무리는 같은 시드에서 일치하고, 비활성 종과 수역을 건너뛴다', () => {
  const w = meadow()
  w.settings.species[3] = false
  w.land.water.fill(1, 0, 40)
  const other = structuredClone(w)
  seedFauna(w, stream(42))
  seedFauna(other, stream(42))
  assert.deepEqual(w.animals, other.animals)
  assert.equal(new Set(w.animals.map(a => a.species)).size, 5)
  assert.ok(w.animals.every(a => a.cell >= 40))
})

test('번식은 개체와 출생 집계에 같은 새끼를 추가한다', () => {
  const w = meadow()
  individual(w, 0, 13, {energy: 110, cooldown: 0})
  stepFauna(w, () => 0)
  assert.equal(w.animals.length, 2)
  assert.equal(w.animals[1].age, 0)
  assert.equal(w.ledger.births[0], 1)
  assert.equal(w.ledger.details.find(s => s.kind === 'birth')?.amount, 1)
})

test('사냥 한 번은 피식자의 사망 한 건으로 귀결된다', () => {
  const w = meadow()
  const wolf = individual(w, 4, 16)
  individual(w, 1, 16)
  stepFauna(w, () => 0)
  assert.deepEqual(w.animals.map(a => a.id), [wolf.id])
  assert.equal(w.ledger.deaths['1:포식'], 1)
  assert.equal(w.ledger.details.find(e => e.kind === 'hunt')?.cause, '순록')
  assert.ok(wolf.energy > 60)
})

test('과방목은 먹은 양만큼 식생을 낮추고 회복 지연을 남긴다', () => {
  const w = meadow()
  w.land.grass.fill(0.007)
  w.land.shrub.fill(0.002)
  const a = individual(w, 1, 15)
  const before = w.land.grass[15] + w.land.shrub[15]
  stepFauna(w, () => 0)
  const cell = a.cell
  const lost = before - w.land.grass[cell] - w.land.shrub[cell]
  assert.ok(Math.abs(lost - w.ledger.vegetation['방목']) < 0.000001)
  assert.equal(w.ledger.grazed, w.ledger.vegetation['방목'])
  assert.ok(w.land.loss[cell] > 0 && w.land.soil[cell] < 0.6)
})

test('높은 밀도와 감염원이 있는 무리에서만 접촉 감염이 생긴다', () => {
  const w = meadow()
  for (let i = 0; i < 9; i++) individual(w, 0, 25, {sick: i === 0 ? 2 : 0})
  stepFauna(w, () => 0.012)
  assert.ok(w.animals.filter(a => a.sick > 0).length > 1)
  const alone = meadow()
  individual(alone, 0, 25)
  stepFauna(alone, () => 0)
  assert.equal(alone.animals[0].sick, 0)
})

test('사체 섭식과 분해가 같은 셀 물질량을 낮춘다', () => {
  const w = meadow()
  const cell = 32
  w.carcasses[cell] = 8
  const crow = individual(w, 5, cell)
  stepFauna(w, () => 0)
  assert.ok(crow.energy > 60)
  assert.ok(w.carcasses[cell] > 0 && w.carcasses[cell] < 8)
  assert.ok(w.land.soil[cell] > 0.6)
})

test('하루씩 이어 실행한 개체 상태와 원인 장부는 중간 복원 후에도 같다', () => {
  const w = meadow()
  seedFauna(w, stream(14))
  for (let d = 0; d < 24; d++) { w.tick++; stepFauna(w, stream(d)) }
  const clone = structuredClone(w)
  for (let d = 24; d < 60; d++) {
    w.tick++; clone.tick++
    stepFauna(w, stream(d))
    stepFauna(clone, stream(d))
  }
  assert.deepEqual(w, clone)
})

test('각 사망 사건은 실제로 에너지가 바닥난 단계 또는 치명적 손상을 기록한다', () => {
  for (const [cause, energy, temperature, sick, age, fire] of [
    ['굶주림', 0.1, 14, 0, 100, 0], ['추위', 1.5, -35, 0, 100, 0], ['질병', 1, 14, 3, 100, 0],
    ['화재', 80, 14, 0, 100, 1], ['노화', 80, 14, 0, 9999, 0],
  ] as const) {
    const w = meadow()
    w.land.temperature.fill(temperature)
    w.land.fire.fill(fire)
    individual(w, 0, 18, {energy, age, sick})
    stepFauna(w, () => 0)
    assert.equal(w.animals.length, 0, cause)
    assert.deepEqual(w.ledger.deaths, {['0:' + cause]: 1})
  }
})

test('먹이가 드문 구역의 늑대는 실제 사체 냄새를 따라가 먹는다', () => {
  const w = meadow()
  const origin = 5 * w.settings.width + 6, food = origin + 6
  const wolf = individual(w, 4, origin, {energy: 50})
  w.carcasses[food] = 20
  w.tick = 1; stepFauna(w, () => 0.14)
  assert.equal(wolf.cell, origin + 2)
  for (let day = 2; day <= 4; day++) { w.tick = day; stepFauna(w, () => 0.14) }
  const massBefore = w.carcasses[food], energyBefore = wolf.energy
  w.tick = 5; stepFauna(w, () => 0.14)
  assert.equal(wolf.cell, food)
  assert.ok(w.carcasses[food] < massBefore && wolf.energy > energyBefore)
  assert.equal(w.ledger.details.filter(s => s.kind === 'hunt').length, 0)
})
