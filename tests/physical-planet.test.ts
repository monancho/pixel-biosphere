import assert from 'node:assert/strict'
import test from 'node:test'
import { PHYSICAL_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { PlanetArchive } from '../src/core/planet-replay.ts'
import { reachBed,reachValue,sideShare,bankSpan,bankCount,wetSpans } from '../src/core/bank-profile.ts'
import { reachSpeed,routedFraction } from '../src/core/reach-transport.ts'
import { coastDecision,crossedTidalBand } from '../src/core/coast-history.ts'
import { createWorld } from '../src/core/engine.ts'
import { encodeSettings,decodeSettings } from '../src/core/share.ts'
import { encodeSnapshot,decodeSnapshot } from '../src/core/snapshot.ts'

const small={...PHYSICAL_PLANET,width:64,height:32}
test('기록 여부가 계산을 바꾸지 않고 각 지점의 열량과 염분 변화가 독립 저장량과 맞는다',()=>{
  const a=continentalAtlas(small),plain=new PlanetModel(a),seen=new PlanetModel(a)
  const v=Float64Array.from(seen.state.channel,(q,i)=>q?seen.state.salt[i]/q:0)
  const f=seen.step(true),p=f.planet!,salt=p.saltConcentration!,book=p.saltLedger!
  plain.step()
  assert.deepEqual(plain.state,seen.state)
  assert(p.energy!.localResidual<1e-7)
  for(let i=0;i<v.length;i++){
    assert(Math.abs(book.residual[i])<1e-7)
    const volume=seen.state.channel[i]+seen.state.tidalStore[i]
    if(volume<=1e-9)continue
    const end=(seen.state.salt[i]+seen.state.tidalSalt[i])/volume
    const reconstructed=v[i]+salt.river[i]+salt.current[i]+salt.tide[i]+salt.external[i]+salt.local[i]
    assert(Math.abs(end-reconstructed)<2e-5)
  }
})
test('강우의 질량과 평균 통과 시간은 같은 320 km 하도를 8개와 16개로 나눠도 같다',()=>{
  for(const count of [8,16]){
    const length=320000/count,velocity=reachSpeed(1.4,.0005*length,length,.036)
    const fraction=routedFraction(velocity,length,10800),water=new Float64Array(count);water[0]=180
    let sum=0,moment=0
    for(let hour=3;hour<1500;hour+=3){
      const take=water[count-1]*fraction;sum+=take;moment+=take*hour
      for(let i=count-1;i>=0;i--)water[i]=water[i]*(1-fraction)+(i?water[i-1]*fraction:0)
    }
    assert(Math.abs(sum-180)<1e-9)
    assert(Math.abs(moment/sum-320000/velocity/3600)<1e-6)
  }
})
test('샛물골의 젖은 바닥을 따라 양끝의 본물골로 이동하고 사주 윗면은 드러난다',()=>{
  const a=continentalAtlas(PHYSICAL_PLANET),stage=.14
  let count=0
  for(let i=0;i<a.water.length;i++){
    if(a.marine[i]||a.water[i]===2||!a.rivers.active[i]||a.downstream[i]<0)continue
    const bed=reachBed(a,i),j=bed.middle.sideChannel
    if(!j||wetSpans(bed.middle,stage).length!==2)continue
    assert.equal(wetSpans(bed.start,stage).length,1)
    assert.equal(wetSpans(bed.end,stage).length,1)
    const share=sideShare(bed.middle,stage);assert(share>0&&share<1)
    for(let h=0;h<=40;h++){
      const t=h/40,y=j*(2*bankSpan/(bankCount-1))*2*Math.min(t,1-t)
      assert(reachValue(bed,t,y,'access')<stage)
      assert(reachValue(bed,t,0,'access')<stage)
    }
    count++
  }
  assert(count>0)
})
test('순간 노출이 끝나면 해안의 연속 일수를 초기화하고 15일째 양방향으로 전환한다',()=>{
  assert.equal(crossedTidalBand(false,-440,-440.05,-.8,1),false)
  assert.equal(crossedTidalBand(false,.1,-1.3,-.8,1),true)
  assert.equal(crossedTidalBand(true,-3,2,-.8,1),true)
  assert.equal(crossedTidalBand(false,2,-3,-.8,1),true)
  for(const sea of [true,false]){
    let days=0
    for(let d=1;d<=15;d++){
      const v=coastDecision(sea,sea?2:-2,-.7,.8,days)
      assert.equal(v.change,d===15);days=v.count
    }
    assert.equal(coastDecision(sea,.2,-.7,.8,8).count,0)
  }
})
test('PB8 관측 날짜·시각과 공유 시드를 저장하고 이전 규칙을 보존한다',()=>{
  for(const version of [3,4,5,6,7,8] as const){
    const w=createWorld({...small,terrainVersion:version})
    assert.equal(decodeSettings(encodeSettings(w.settings)).terrainVersion,version)
    let read=0
    const stamp=version===4?17:17.375,snapshot=encodeSnapshot(w,stamp)
    const restored=decodeSnapshot(snapshot,day=>{read=day})
    assert.equal(restored.settings.terrainVersion,version)
    if(version>=4)assert.equal(read,stamp)
    assert.equal(encodeSnapshot(restored,stamp),snapshot)
  }
  const archive=new PlanetArchive(continentalAtlas(small))
  function view(day:number){let pending=archive.start(day);while(!pending||pending.day!==day)pending=archive.advance(archive.model.state.day+1===day);return pending.planet!.energy!.hours.map(h=>h.skin.slice())}
  const first=view(48);view(8);assert.deepEqual(view(48),first)
})


test('물이 마른 고립 혼합층은 외해 교환량이 0이어도 염분 장부를 보존한다',()=>{
  const a=continentalAtlas(small),m=new PlanetModel(a),s=m.state
  const i=a.marine.findIndex(Boolean)
  s.channel[i]=0;s.salt[i]=12;s.iceWater[i]=0;s.ice[i]=0;s.thermal!.open[i]=0
  const f=m.step(true,{wind:{east:0,north:0},precipitationScale:0})
  assert(Number.isFinite(s.salt[i]))
  assert(Math.abs(f.budget.saltResidual)<1e-5)
  assert(Math.abs(f.planet!.saltLedger!.residual[i])<1e-7)
})
