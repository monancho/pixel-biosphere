import test from 'node:test'
import assert from 'node:assert/strict'
import { continentalAtlas } from '../src/core/continental.ts'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { exchangeExperiment } from '../src/core/exchange-experiment.ts'

test('두 번의 강우를 같은 단면으로 보내고 움직이는 하상과 고정 하상에서 측방 교환을 구분한다',()=>{
  const a=continentalAtlas({...EARTH_PLANET,width:64,height:32,seed:'돌여울'})
  const study=exchangeExperiment(a)
  let p=study.next(),steps=0
  while(!p.done){assert.equal(p.value.step,++steps);p=study.next()}
  const r=p.value
  assert.ok(r.site)
  assert.equal(r.site.receiver,a.downstream[r.site.source])
  assert.equal(steps,r.days*4)
  for(const fixed of [true,false]){
    const [off,on]=r.runs.filter(q=>q.fixed===fixed)
    assert.equal(off.coupled,false);assert.equal(on.coupled,true)
    for(const q of [off,on]){
      assert.equal(q.samples.length,r.days*8)
      assert.ok(Math.max(q.maxWaterRelative,q.maxSaltRelative,q.maxSolidRelative)<1e-10)
      let water=0
      q.samples.forEach((v,n)=>{
        assert.equal(v.hour,3*(n+1))
        for(const x of [v.sourceM3s,v.receiverM3s,v.sourceStageM,v.enteredM3,v.returnedM3,v.storedM3,v.pondM3,v.saltKg,...v.grainsKg])assert.ok(Number.isFinite(x)&&x>=-1e-8)
        assert.ok(v.pondM3<=v.storedM3+1e-6)
        water+=v.enteredM3-v.returnedM3
        assert.ok(Math.abs(water-v.storedM3)<1e-5+1e-11*Math.max(water,v.storedM3))
        if(fixed){assert.equal(v.hydraulicBedChangeM,0);assert.equal(v.downstreamCell,r.site!.receiver)}
        if(!q.coupled){assert.equal(v.storedM3,0);assert.equal(v.enteredM3,0);assert.equal(v.returnedM3,0)}
      })
    }
    assert.ok(on.samples.some(v=>v.enteredM3>0))
    assert.ok(on.samples.some(v=>v.returnedM3>0))
    assert.ok(on.samples.some((v,i)=>Math.abs(v.receiverM3s-off.samples[i].receiverM3s)>.00001))
  }
})
test('측정할 하천이 없는 행성은 지점을 만들어 넣지 않고 건너뛴 사유를 반환한다',()=>{
  const a=continentalAtlas({...EARTH_PLANET,width:32,height:16})
  a.rivers.active.fill(0)
  const p=exchangeExperiment(a).next()
  assert.ok(p.done)
  assert.equal(p.value.site,null)
  assert.equal(p.value.runs.length,0)
  assert.match(p.value.reason,/내륙/)
})
