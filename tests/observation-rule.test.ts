import test from 'node:test'
import assert from 'node:assert/strict'
import { EARTH_PLANET,PHYSICAL_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { createWorld } from '../src/core/engine.ts'
import { PlanetArchive } from '../src/core/planet-replay.ts'
import { decodeSnapshot,encodeSnapshot } from '../src/core/snapshot.ts'

test('날짜가 있는 PB9 기록에만 범람원 규칙을 저장하고 기존 파일 형식을 보존한다',()=>{
  const w=createWorld({...EARTH_PLANET,width:32,height:16}),instant=46.375
  for(const rule of ['pb9','floodplain-v1'] as const){
    const text=encodeSnapshot(w,instant,rule),raw=JSON.parse(text)
    assert.equal(raw.observationRule,rule==='pb9'?undefined:rule)
    let calls=0
    const restored=decodeSnapshot(text,(value,r)=>{calls++;assert.equal(value,instant);assert.equal(r,rule)})
    assert.equal(calls,1);assert.equal(encodeSnapshot(restored,instant,rule),text)
  }
  assert.equal(encodeSnapshot(w,instant,'pb9'),encodeSnapshot(w,instant))
  const dated=JSON.parse(encodeSnapshot(w,instant,'floodplain-v1'))
  assert.throws(()=>decodeSnapshot(JSON.stringify({...dated,observationRule:'missing'})),/관측 규칙/)
  delete dated.observationDay
  assert.throws(()=>decodeSnapshot(JSON.stringify(dated)),/관측 규칙/)
  assert.throws(()=>encodeSnapshot(w,undefined,'floodplain-v1'),/관측 규칙/)
  const old=createWorld({...PHYSICAL_PLANET,width:32,height:16})
  assert.throws(()=>encodeSnapshot(old,instant,'floodplain-v1'),/관측 규칙/)
  assert.throws(()=>decodeSnapshot(JSON.stringify({...JSON.parse(encodeSnapshot(old,instant)),observationRule:'floodplain-v1'})),/관측 규칙/)
})

test('45일 체크포인트를 넘겨 되감으면 토양·바람 모래·범람원·하류 유량이 같은 값으로 돌아온다',()=>{
  const atlas=continentalAtlas({...EARTH_PLANET,width:32,height:16,seed:'돌여울'})
  const archive=new PlanetArchive(atlas,'floodplain-v1')
  function observe(day:number){
    let frame=archive.start(day)
    while(!frame||frame.day!==day)frame=archive.advance(archive.model.state.day+1===day)
    const m=archive.model
    return structuredClone([m.soilFeedback!.upperMm,m.sandFeedback!.windBedChangeM,
      m.floodplainFeedback!.water,m.floodplainFeedback!.mobile,m.state.channel,frame.flow])
  }
  const before=observe(47)
  observe(53);assert.deepEqual(observe(47),before)
  observe(12);assert.deepEqual(observe(47),before)
})
