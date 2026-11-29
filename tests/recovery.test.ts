import assert from 'node:assert/strict'
import test from 'node:test'
import { trackRecovery } from '../scripts/eval.ts'
import { meadow } from './ecology.fixture.ts'

function observations(method: 1 | 2) {
  const w = meadow(1, 1)
  w.land.grass[0] = 0.875
  w.land.shrub[0] = w.land.forest[0] = 0
  const tracker = trackRecovery(w, [0], method)
  function day(event: string, grass: number) {
    w.tick++
    w.climate.event = event
    w.climate.eventCell = event ? 0 : -1
    w.land.grass[0] = grass
    tracker.observe()
  }
  return { day, episodes: tracker.episodes }
}

test('일별 측정은 사건 직전일과 활성 기간 최저, 종료 이후 첫 회복일을 구분한다', () => {
  for (const method of [1, 2] as const) {
    const { day, episodes } = observations(method)
    for (let d = 1; d <= 30; d++) {
      const event = d >= 10 && d < 15 ? '한파' : ''
      let grass = 0.75
      if (event) grass = d === 11 ? 0.25 : 0.625
      if (d === 15) grass = 0.125
      if (d === 16) grass = 0.375
      if (d >= 17) grass = 0.5
      day(event, grass)
    }
    const e = episodes[0]
    assert.deepEqual([e.start, e.end, e.status], [10, 15, '회복'])
    assert.deepEqual([e.baselineDay, e.baseline, e.minimumDay, e.minimum, e.recoveredDay],
      method === 2 ? [9, 0.75, 11, 0.25, 17] : [0, 0.875, 15, 0.125, 30])
  }
})

test('회복 120일째를 포함하고 새 사건 또는 관찰 종료로 짧아진 창은 중단 처리한다', () => {
  for (const ending of ['회복', '미회복', '새 사건', '관찰 종료']) {
    const { day, episodes } = observations(2)
    day('가뭄', 0.25)
    for (let d = 2; d < 122; d++) day('', 0.25)
    assert.equal(episodes[0].status, '관측 중단')
    if (ending !== '관찰 종료') day(ending === '새 사건' ? '한파' : '', ending === '미회복' ? 0.25 : 0.875)
    if (ending === '미회복') day('', 0.875)
    assert.equal(episodes[0].status, ending === '회복' || ending === '미회복' ? ending : '관측 중단')
    assert.equal(episodes[0].recoveredDay, ending === '회복' ? 122 : null)
    if (ending === '새 사건') assert.equal(episodes[1].status, '사건 진행 중')
  }
})

test('피해가 없는 사건과 관찰 종료 시점에도 진행 중인 사건은 회복 분모에서 빠진다', () => {
  const { day, episodes } = observations(2)
  day('한파', 0.875)
  day('', 0.875)
  day('온난기', 0.25)
  assert.deepEqual(episodes.map(e => [e.status, e.recoveredDay]), [['피해 미검출', null], ['사건 진행 중', null]])
})
