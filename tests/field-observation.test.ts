import assert from 'node:assert/strict'
import {test} from 'node:test'
import {ALPINE_PLANET} from '../src/core/balance.ts'
import {continentalAtlas} from '../src/core/continental.ts'
import {fieldWorld} from '../src/core/field-world.ts'
import {fieldRiverBank} from '../src/core/field-bank.ts'
import {atTidalStage,observationWorld} from '../src/core/field-observation.ts'
import type {FieldBiome} from '../src/ui/field-types.ts'

const atlas=continentalAtlas({...ALPINE_PLANET,width:96,height:48})
const base=fieldWorld(atlas).sample(0,0)
function coast(overrides:Partial<FieldBiome>):FieldBiome{
  return {...base,water:'dry',riverBank:undefined,tidalBedM:.3,referenceDepth:undefined,depth:0,...overrides}
}

test('해안 수위가 바닥을 넘어야 잠기고 외해와 연결되지 않은 호수·내륙은 그대로다',()=>{
  for(const p of [coast({water:'shore'}),coast({tidalBedM:undefined})])assert.equal(atTidalStage(p,1),p)
  const strand=coast({})
  assert.equal(atTidalStage(strand,.29),strand)
  const high=atTidalStage(strand,.5)
  assert.equal(high.water,'sea');assert.equal(high.site.depthM,.2);assert.equal(high.referenceDepth,0)
  assert.equal(strand.depth,0)
})

test('조간대의 광학 깊이는 기준 수위 양쪽에서 이어지고, 노출된 바닥의 원래 깊이를 유지한다',()=>{
  const flat=coast({tidalBedM:-.4,water:'sea',depth:.17})
  assert.equal(atTidalStage(flat,0),flat)
  const low=atTidalStage(flat,-.41)
  assert.equal(low.water,'dry');assert.equal(low.depth,0);assert.equal(low.referenceDepth,.17)
  const sequence=[-.399,-.01,-.00001,0,.00001,.01,.399].map(v=>atTidalStage(flat,v).depth)
  assert.deepEqual(sequence,[...sequence].sort((a,b)=>a-b))
  assert(Math.abs(sequence[4]-sequence[2])<.00002)
})

test('하구의 담수와 장애 지형은 밀물의 높이와 연결 문턱을 함께 적용한다',()=>{
  const bank=fieldRiverBank(.10,.31,0,.22,0,0,.4,.4)
  const land=coast({riverBank:bank})
  assert.equal(atTidalStage(land,.3),land)
  assert.equal(atTidalStage(land,.5).water,'sea')
  const stream=coast({water:'stream',depth:.2,riverBank:fieldRiverBank(.1,.12,0,.22,0,0,.4,.4)})
  assert.equal(atTidalStage(stream,-.85),stream)
  assert(atTidalStage(stream,.6).depth>stream.depth)
  const pair=observationWorld(atlas,{kind:'tide',offsetM:0})
  assert.equal(pair.normal,pair.observed)
})
