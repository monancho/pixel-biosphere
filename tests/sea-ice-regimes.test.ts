import assert from 'node:assert/strict'
import test from 'node:test'
import { AnnualRegimes } from '../src/core/annual-regimes.ts'
import { frameBuffers } from '../src/core/abiotic.ts'

test('같은 해빙 피복이 해를 넘어가면 전환일은 비워 두고 실제 첫 결빙·해빙만 기록한다',()=>{
  const stats=new AnnualRegimes(6)
  const frame={...frameBuffers(6),day:0,budget:{waterIn:0,waterOut:0,saltIn:0,saltOut:0,waterResidual:0,saltResidual:0}}
  frame.temperature.fill(10)
  const marine=Uint8Array.from([1,1,1,0,1,0])
  stats.startYear()
  for(let day=1;day<=360;day++){
    frame.day=day;frame.ice.set([1,1,0,0,0,0])
    if(day===360)marine[4]=0
    stats.closeDay(frame,marine)
  }
  assert.deepEqual([...stats.seaIceDays],[360,360,0,0,0,0])
  assert.deepEqual([...stats.seaIceOn],[0,0,0,0,0,0])
  stats.startYear();marine.set([1,1,1,1,1,0])
  frame.day++;frame.ice.set([1,.149,.15,1,1,0])
  stats.closeDay(frame,marine)
  assert.deepEqual([...stats.seaDays],[1,1,1,1,1,0])
  assert.deepEqual([...stats.seaIceDays],[1,0,1,1,1,0])
  assert.deepEqual([...stats.seaIceOn],[0,0,1,0,0,0])
  assert.deepEqual([...stats.seaIceOff],[0,1,0,0,0,0])
  frame.day++;frame.ice[2]=.149
  stats.closeDay(frame,marine)
  assert.equal(stats.seaIceOff[2],2)
  assert.ok(stats.freezeDay.every(v=>!v)&&stats.thawDay.every(v=>!v))
})
