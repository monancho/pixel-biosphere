import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeProgress } from './append-progress.mjs'

test('발언 접두문과 완성 원문이 반복 도착해도 해당 채팅에 완성된 한 행만 남는다', () => {
  const first = { thread: 'test-a', id: '1', text: '가', collected: '1' }
  const complete = { ...first, text: '가나다', collected: '2' }
  const other = { ...first, thread: 'test-b', text: '라' }
  assert.deepEqual(mergeProgress([first], [complete, first, complete, other]), {
    entries: [complete, other], added: 1, extended: 1,
  })
  assert.deepEqual(mergeProgress([], [first, complete]).entries, [complete])
  assert.deepEqual(mergeProgress([complete], [first, complete]), {
    entries: [complete], added: 0, extended: 0,
  })
})
