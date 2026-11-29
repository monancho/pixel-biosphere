import test from 'node:test'
import assert from 'node:assert/strict'
import {advance,createWorld} from '../src/core/engine.ts'
import {DEFAULTS} from '../src/core/balance.ts'
import {decodeSettings,encodeSettings} from '../src/core/share.ts'
test('한국어 공유 문자열로 같은 행성을 만들고 날짜를 나눠 진행해도 결과가 같다',()=>{
  const settings={...DEFAULTS,width:64,height:32,seed:'서쪽🌿'}
  const a=createWorld(settings), b=createWorld(decodeSettings(encodeSettings(settings)))
  advance(a,180);advance(b,89);advance(b,91)
  assert.deepEqual(a,b)
  assert.equal(a.history.at(-1)?.tick,180)
  assert.ok(a.chronicle.length>0)
})
