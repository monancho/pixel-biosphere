import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { AnnualRegimes } from '../src/core/annual-regimes.ts'
import { EnvironmentRegimes } from '../src/core/environment-regimes.ts'

const atlas=()=>continentalAtlas({...EARTH_PLANET,width:32,height:16})
test('사면 통과 유출과 조석 침수 구분 및 하루 여덟 관측',()=>{
  const a=atlas(),m=new PlanetModel(a),r=new AnnualRegimes(a.water.length),s=m.state
  const i=a.water.findIndex((v,j)=>v===0&&!a.rivers.active[j])
  assert.ok(i>=0)
  s.channel[i]=20000*m.terrain.area[i];r.observeInterval(m)
  assert.equal(r.wetHours[i],0)
  s.tidalStore[i]=20*m.terrain.area[i];r.observeInterval(m)
  assert.equal(r.wetHours[i],3)
  const hours:number[]=[]
  m.step(false,undefined,undefined,h=>hours.push(h))
  assert.deepEqual(hours,[3,6,9,12,15,18,21,24])
})
test('연도 경계에서는 기간을 새로 세고 기온 전환은 전날부터 추적',()=>{
  const m=new PlanetModel(atlas()),f=m.step(false),r=new AnnualRegimes(m.atlas.water.length)
  const i=0
  f.rain[i]=f.snowfall[i]=0;f.temperature[i]=3;r.closeDay(f,m.atlas.marine)
  r.startYear();f.temperature[i]=-2;r.closeDay(f,m.atlas.marine)
  assert.equal(r.longestDryDays[i],1);assert.equal(r.freezeDay[i],1)
  f.temperature[i]=1;r.closeDay(f,m.atlas.marine)
  assert.equal(r.thawDay[i],2)
})
test('관측 계산이 본 행성의 물·온도·염분 상태를 변경하지 않으며 수역을 구분',()=>{
  const a=atlas(),study=new EnvironmentRegimes(a),reference=new PlanetModel(a)
  for(let d=0;d<4;d++){study.step();reference.step()}
  for(const k of ['channel','temp','salt','soil','ground','snow'] as const)assert.deepEqual(study.model.state[k],reference.state[k])
  const r=study.snapshot(),land=a.water.findIndex(v=>v===0),sea=a.marine.findIndex(v=>!!v)
  assert.equal(r.days,4);assert.equal(r.year,1)
  assert.ok(Number.isNaN(r.fields.upperWater[sea]));assert.ok(Number.isNaN(r.fields.surfaceOxygen[land]))
  assert.ok(r.fields.wetHours.every(v=>v>=0&&v<=96&&v%3===0));assert.ok(r.budgets.soilMm<1e-8)
})
test('월말 토층·해양 값은 유효 지점에서만 기록하고 월별 침수 시간은 연간 누적과 맞는다',()=>{
  const a=atlas(),study=new EnvironmentRegimes(a)
  for(let day=0;day<60;day++)study.step()
  const span=study.snapshot()
  for(const cell of new Set(Object.values(span.sites))){
    const months=span.months[cell]
    assert.deepEqual(months.map(x=>x.month),[1,2])
    assert.equal(months[0].wetHours+months[1].wetHours,span.fields.wetHours[cell])
    assert.equal(months[1].thawM,study.soil.active[cell]?study.soil.thawedDepthM[cell]:null)
    assert.equal(months[1].oxygen,Number.isFinite(study.ocean.surfaceOxygen[cell])?study.ocean.surfaceOxygen[cell]:null)
  }
})

test('해안선이 실제 전환되는 날의 눈·해빙 관측은 마감 직전의 해륙 구분에 속한다',()=>{
  for (const wasSea of [false, true]) {
    const a=atlas(), study=new EnvironmentRegimes(a), {state,terrain}=study.model
    const coast=state.thermal!.coast, grains=state.grains!
    const i=coast.marine.findIndex((v,j)=>Boolean(v)===wasSea
      && [terrain.east[j],terrain.west[j],terrain.north[j],terrain.south[j]].some(k=>Boolean(coast.marine[k])!==wasSea))
    assert.ok(i>=0)
    // 14일간 지속된 조석 경계 초과를 준비한다. 다음 실제 마감 과정에서 해륙이 뒤집힌다.
    coast.days[i]=14
    grains.rock[i]+=(wasSea?8:-8)-terrain.elevation[i]
    if (wasSea) {
      state.iceWater[i]=terrain.area[i]*130
      state.ice[i]=1
      state.sst[i]=-1.8
    } else state.snow[i]=terrain.area[i]*300
    study.step()
    assert.equal(Boolean(coast.marine[i]),!wasSea)
    assert.equal(study.annual.seaDays[i],Number(wasSea))
    assert.equal(study.annual.seaIceDays[i],Number(wasSea))
    assert.equal(study.annual.snowDays[i],Number(!wasSea))
    study.step()
    assert.equal(study.annual.seaDays[i],1)
  }
})
