import test from 'node:test'
import assert from 'node:assert/strict'
import { ALPINE_PLANET,EARTH_PLANET } from '../src/core/balance.ts'
import { createWorld } from '../src/core/engine.ts'
import { encodeSettings,decodeSettings } from '../src/core/share.ts'
import { encodeSnapshot,decodeSnapshot } from '../src/core/snapshot.ts'
import { PlanetArchive } from '../src/core/planet-replay.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { slopeSnowCover } from '../src/ui/slope-snow.ts'
import type { ObservationRule } from '../src/core/observation-rule.ts'

test('PB10과 PB9가 각자 공유 주소와 관측일을 보존하고 같은 시각의 물길과 눈을 복원한다',()=>{
  for(const settings of [ALPINE_PLANET,EARTH_PLANET]){
    const world=createWorld({...settings,width:32,height:16})
    assert.deepEqual(decodeSettings(encodeSettings(world.settings)),world.settings)
    const packed=encodeSnapshot(world,5.375,'floodplain-v1')
    let when=0,rule:ObservationRule='pb9'
    const restored=decodeSnapshot(packed,(instant,kind)=>{when=instant;rule=kind??'pb9'})
    assert.equal(when,5.375)
    assert.equal(rule,'floodplain-v1')
    assert.deepEqual(restored.land,world.land)
    const first=new PlanetArchive(continentalAtlas(world.settings),'floodplain-v1')
    const second=new PlanetArchive(continentalAtlas(restored.settings),rule)
    for(let day=1;day<Math.floor(when);day++){first.advance();second.advance()}
    const a=first.advance(true),b=second.advance(true)
    assert.deepEqual(a.planet?.alpineSnow,b.planet?.alpineSnow)
    assert.deepEqual(a.flow,b.flow)
    assert.ok(Boolean(a.planet?.alpineSnow)===(settings.terrainVersion===10))
  }
})

test('같은 고도에서 양지와 그늘을 분리하고 반구를 건너면 극향 방위가 바뀐다',()=>{
  const frame={bandCover:Float32Array.of(0,.25,.5,.75),bandReliefM:Float32Array.of(400)}
  assert.equal(slopeSnowCover(frame,0,-400,-1,.8,8),0)
  assert.equal(slopeSnowCover(frame,0,400,1,.8,8),.75)
  assert.equal(slopeSnowCover(frame,0,400,-1,-.8,8),.75)
  assert.equal(slopeSnowCover(frame,0,0,0,.8),.375)
  assert.equal(slopeSnowCover(frame,0,-1800,1,.8),.25)
  assert.equal(slopeSnowCover(frame,0,-400,1,.8,8),.25)
  assert.equal(slopeSnowCover(frame,0,-1800,1,.8,-25),.25)
  assert(slopeSnowCover(frame,0,-1800,1,.8,1)<.05)
})
