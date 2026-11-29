import test from 'node:test'
import assert from 'node:assert/strict'
import { continentalAtlas } from '../src/core/continental.ts'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { frameBuffers } from '../src/core/abiotic.ts'
import { riparianSource,riparianSpread } from '../src/core/riparian-dispersal.ts'

test('같은 거리의 하류와 분수계, 정착 전 통과, 바다 건너 고립지, 경도 이음매를 구분한다',()=>{
  const a=structuredClone(continentalAtlas({...EARTH_PLANET,width:64,height:32}))
  const n=a.water.length,row=16*a.width,source=row,down=row+63,delta=row+62,divide=row+1,island=row+4
  a.marine.fill(1);a.water.fill(1);a.rivers.active.fill(0);a.downstream.fill(-1)
  a.rivers.rank.fill(0);a.elevation.fill(.02);a.outlet.fill(delta)
  for(const i of [source,down,delta,divide,island]){a.marine[i]=0;a.water[i]=0}
  a.elevation[divide]=.33;a.outlet[divide]=divide
  a.rivers.active[source]=a.rivers.active[down]=1;a.downstream[source]=down;a.downstream[down]=delta
  const f={...frameBuffers(n),day:1,budget:{waterIn:0,waterOut:0,saltIn:0,saltOut:0,waterResidual:0,saltResidual:0}}
  f.soil.fill(70);f.temperature.fill(19);f.temperature[down]=-10;f.flow.fill(1)
  assert.equal(riparianSource(a,f),source)
  const r=riparianSpread(a,f,source)
  assert.equal(r.established[source],0)
  assert(r.arrival[down]>0&&r.arrival[divide]>r.arrival[down])
  assert.equal(r.established[down],-1)
  assert.equal(r.predecessor[delta],down);assert.equal(r.established[delta],r.arrival[delta]+1)
  assert.equal(r.arrival[island],-1)
  assert.deepEqual(r,riparianSpread(a,f,source))
  assert.equal(riparianSpread(a,f,down).source,-1)
})
