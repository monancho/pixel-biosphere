import assert from 'node:assert/strict'
import test from 'node:test'
import { cycles, peaks } from '../scripts/eval.ts'

const dates = (length: number) => Array.from({length}, (_, i) => 360 + 15 * i)

test('이동평균의 돌출량이 정확히 1마리이거나 봉우리 높이의 5%이면 포함한다', () => {
  const ticks = dates(7)
  // 첫 예는 중심 49/3, 양쪽 최저 46/3이다. 두 번째는 중심 140/3, 양쪽 최저 133/3이다.
  for (const counts of [[16,14,16,17,16,14,16], [44,45,46,48,46,45,44]]) {
    assert.deepEqual(peaks(counts, ticks), [405])
  }
  // 각각 1마리 미달, 5% 미달, 한쪽만 미달, 최저점 대비 5%지만 봉우리 대비 미달이다.
  for (const counts of [[16,15,16,17,16,15,16], [45,44,46,48,46,44,45], [16,14,16,17,16,15,16], [100,100,105,105,105,100,100]]) {
    assert.deepEqual(peaks(counts, ticks), [])
  }
})

test('문턱과 정확히 같은 봉우리가 두 차례 올 때만 반복 순환으로 판정한다', () => {
  const ticks = dates(37)
  function series(centers: number[]) {
    const values = Array<number>(ticks.length).fill(16)
    for (const i of centers) values.splice(i - 3, 7, 16,14,16,17,16,14,16)
    return values
  }
  const prey = series([8,20])
  function match(centers: number[]) {
    const predator = series(centers)
    return cycles(ticks.map((tick,i) => ({tick,pop:[prey[i],0,0,predator[i],0,0]})), [0], 3)
  }
  const both = match([9,28])
  assert.deepEqual(both.matches, [{preyDay:480,predatorDay:495},{preyDay:660,predatorDay:780}])
  assert.equal(both.observed,true)
  const one = match([9])
  assert.equal(one.matches.length,1)
  assert.equal(one.observed,false)
  assert.equal(match([8,29]).matches.length,0)
})
