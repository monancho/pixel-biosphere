import test from 'node:test'
import assert from 'node:assert/strict'
import { seedHash, randomSource } from '../src/core/random.ts'
test('고정 시드와 난수 상태의 이어달리기', () => {
  const state = {rngState:seedHash('솔바람')}
  const next = randomSource(state)
  next()
  const restored = randomSource({...state})
  assert.deepEqual([next(),next(),next()], [restored(),restored(),restored()])
})
