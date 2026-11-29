import test from 'node:test'
import assert from 'node:assert/strict'
import { stepWeather } from '../src/core/weather.ts'
import { calendarWave } from '../src/core/calendar.ts'
import { WEATHER } from '../src/core/ecology-balance.ts'
import { meadow } from './ecology.fixture.ts'

test('기온·강수·바람·이주 달력은 같은 날짜의 위상과 진폭을 매 주기 그대로 재현한다', () => {
  for (const [period, phase] of [[360, -0.125], [130, 0], [360, 0.12], [360, -0.12]]) {
    const wave = calendarWave(period, phase)
    for (let day = 0; day < period; day++) {
      assert.ok(Math.abs(wave(day) - Math.sin(2 * Math.PI * (day / period + phase))) < 2e-15)
      assert.equal(wave(day), wave(day + 9 * period))
    }
  }
})

test('네 계절, 두 풍향, 낮과 밤이 한 해 안에 돌아온다', () => {
  const w = meadow()
  const seasons = new Set<number>(), nights = new Set<boolean>(), winds = new Set<number>()
  for (let i = 0; i < WEATHER.year; i++) {
    w.tick = i; stepWeather(w, () => 0.99)
    seasons.add(w.climate.season); nights.add(w.climate.night); winds.add(w.climate.wind)
  }
  assert.deepEqual([...seasons], [0, 1, 2, 3])
  assert.equal(nights.size, 2); assert.equal(winds.size, 2)
})

test('가뭄 기간에 실제 강수 배수가 낮아지고 끝난 날 평년으로 복귀한다', () => {
  const normal = meadow()
  normal.tick = 73
  const dry = structuredClone(normal)
  dry.climate.event = '가뭄'
  dry.climate.eventCell = 4
  dry.climate.eventUntil = 120
  stepWeather(normal, () => 1); stepWeather(dry, () => 1)
  assert.ok(dry.climate.rainFactor < normal.climate.rainFactor / 2)
  dry.tick = normal.tick = 120
  stepWeather(normal, () => 1); stepWeather(dry, () => 1)
  assert.equal(dry.climate.rainFactor, normal.climate.rainFactor)
  assert.equal(dry.ledger.details.find(e => e.kind === 'recovery')?.cause, '가뭄')
})

test('범람 범위의 저지대만 잠기며 식생 손실량과 장부가 일치한다', () => {
  const w = meadow()
  w.tick = 30
  const cell = 100
  w.climate.event = '홍수'; w.climate.eventCell = cell; w.climate.eventUntil = 50
  w.land.elevation[cell + 1] = 0.95
  const biomass = () => [w.land.grass, w.land.shrub, w.land.forest].reduce((sum, field) => sum + field.reduce((a, b) => a + b, 0), 0)
  const before = biomass(), untouched = w.land.grass[cell + 1]
  stepWeather(w, () => 1)
  assert.ok(w.land.grass[cell] < untouched)
  assert.equal(w.land.grass[cell + 1], untouched)
  assert.ok(Math.abs(before - biomass() - w.ledger.vegetation['홍수']) < 0.0001)
})

test('분화는 발화지와 화산재가 쌓인 비옥한 토양을 남긴다', () => {
  const w = meadow()
  w.tick = 35
  const rolls = [0, 0.78]
  stepWeather(w, () => rolls.shift() ?? 0.5)
  assert.equal(w.climate.event, '화산')
  const c = w.climate.eventCell
  assert.ok(w.land.fire[c] > 0.5 && w.land.soil[c] > 0.6)
  assert.ok(w.ledger.vegetation['화산'] > 0)
})

test('온난기와 빙하기는 한 해 넘게 이어지며 평균 온도를 반대 방향으로 바꾼다', () => {
  for (const [name, direction] of [['빙하기', -1], ['온난기', 1]] as const) {
    const w = meadow()
    const event = WEATHER.events.find(e => e.name === name)!
    assert.ok(event.days > WEATHER.year)
    const reference = structuredClone(w)
    w.tick = reference.tick = 150
    w.climate.event = name; w.climate.eventCell = 0; w.climate.eventUntil = event.days
    stepWeather(w, () => 1); stepWeather(reference, () => 1)
    assert.ok((w.climate.tempDelta - reference.climate.tempDelta) * direction > 4)
  }
})
