import test from 'node:test'
import assert from 'node:assert/strict'
import { EARTH_PLANET,NEW_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { AbioticModel,environmentAt,waterSalt,type EnvironmentFrame } from '../src/core/abiotic.ts'
import { dailySun } from '../src/core/abiotic.ts'
import { abioticTerrain,transect } from '../src/core/abiotic-terrain.ts'
import { EnvironmentArchive } from '../src/core/abiotic-replay.ts'
import { regionCell } from '../src/core/region.ts'
import { createWorld } from '../src/core/engine.ts'
import { decodeSnapshot,encodeSnapshot } from '../src/core/snapshot.ts'

const small={...NEW_PLANET,width:64,height:32}
test('같은 바다에서 얕은 연안과 깊은 외해를 찾아 양쪽 해안 거리를 읽는다',()=>{
  for(const seed of ['솔바람','은모래']){
    const a=continentalAtlas({...EARTH_PLANET,seed,width:128,height:64}),t=abioticTerrain(a),sites=transect(a,t)
    const shelf=sites['얕은 연안'],open=sites['깊은 외해']
    assert(t.coastKm[open]>0&&t.coastKm[shelf]>0)
    assert(t.depth[open]>=1000&&t.depth[shelf]<=200)
    const connected=new Set([shelf])
    for(const i of connected)for(const j of [t.east[i],t.west[i],t.north[i],t.south[i]])if(a.marine[j])connected.add(j)
    assert(connected.has(open))
    assert([t.east[open],t.west[open],t.north[open],t.south[open]].every(j=>a.marine[j]))
  }
})
test('관측일을 파일로 옮겨도 생태 시계와 이전 파일의 재현 바이트가 보존된다',()=>{
  const world=createWorld(small),original=encodeSnapshot(world)
  let day=0
  const restored=decodeSnapshot(encodeSnapshot(world,270),d=>{day=d})
  assert.equal(day,270);assert.equal(encodeSnapshot(restored),original)
  assert.equal(restored.tick,world.tick);decodeSnapshot(original,()=>assert.fail('이전 파일에 환경 날짜가 추가됐습니다.'))
  assert.throws(()=>decodeSnapshot(original.replace('"format":','"observationDay":-1,"format":')))
})
test('복수 시드의 일년간 대기·지표·지하·호수·혼합층 물과 염분 수지가 닫힌다',()=>{
  for(const cfg of [small,{...small,seed:'빙해',baseTemp:-12,seaRatio:.90,width:63},{...small,seed:'붉은 분지',baseTemp:34,seaRatio:.10}]){
    const a=continentalAtlas(cfg),m=new AbioticModel(a),initial=waterSalt(m.state)
    let f:EnvironmentFrame|undefined,waterBalance=0,saltBalance=0
    for(let d=1;d<=360;d++){
      f=m.step(f);waterBalance+=f.budget.waterIn-f.budget.waterOut;saltBalance+=f.budget.saltIn-f.budget.saltOut
      assert(Math.abs(f.budget.waterResidual)<initial.water*1e-11)
      assert(Math.abs(f.budget.saltResidual)<initial.salt*1e-11)
      if(d%45===0){
        for(const field of [m.state.snow,m.state.air,m.state.soil,m.state.ground,m.state.channel,m.state.salt,m.state.suspended])assert(field.every(v=>Number.isFinite(v)&&v>=-1e-8))
        assert(f.humidity.every(v=>v>=0&&v<=100));assert(f.ice.every(v=>v>=0&&v<=1))
        for(let i=0;i<a.water.length;i++)if(a.closed[i])assert.equal(f.flow[i],0)
      }
    }
    const end=waterSalt(m.state)
    assert(Math.abs(end.water-initial.water-waterBalance)<initial.water*1e-10)
    assert(Math.abs(end.salt-initial.salt-saltBalance)<initial.salt*1e-10)
  }
})
test('날짜 탐색·저장 상태 재개·극점과 경도 경계를 거쳐도 같은 지점의 환경을 얻는다',()=>{
  const a=continentalAtlas({...small,width:65}),archive=new EnvironmentArchive(a)
  const go=(day:number)=>{let f=archive.start(day);while(!f||f.day!==day)f=archive.advance();return structuredClone(f)}
  const captured=go(136),state=structuredClone(archive.model.state),next=go(137)
  go(285);go(14);assert.deepEqual(go(136),captured)
  const restored=new AbioticModel(a);restored.state=state;assert.deepEqual(restored.step(),next)
  const w=a.width,h=a.height
  for(const [x,y] of [[-1,4],[w,6],[0,-1],[1,h],[7,2*h+3]]){
    const i=regionCell(a,x,y),wrapped=regionCell(a,x+w,y)
    assert.deepEqual(environmentAt(next,i),environmentAt(next,wrapped))
    assert(Number.isFinite(next.temperature[i]+next.east[i]+next.salinity[i]))
  }
  assert.equal(dailySun(1,0,-.409),0);assert(dailySun(1,0,.409)>.39)
  assert.throws(()=>archive.start(0))
})
test('같은 산의 바람을 반대로 불면 사면의 상승과 강수량 차이가 뒤집힌다',()=>{
  const a=continentalAtlas(small),east=new AbioticModel(a),west=new AbioticModel(a)
  for(const m of [east,west]){
    // 같은 포화 상태에서 지형 상승에 의한 응결만 비교할 수 있도록 초기 조건을 고정한다.
    m.state.temp.fill(10)
    for(let i=0;i<a.water.length;i++)m.state.air[i]=7.3*m.terrain.area[i]
  }
  const e=east.step(undefined,{wind:{east:7,north:0}}),w=west.step(undefined,{wind:{east:-7,north:0}})
  let windward=0,lee=0
  for(let i=0;i<a.water.length;i++)if(!a.marine[i]){
    if(e.lift[i]>.5&&w.lift[i]<-.5&&e.rain[i]>w.rain[i]+.1)windward++
    if(w.lift[i]>.5&&e.lift[i]<-.5&&w.rain[i]>e.rain[i]+.1)lee++
  }
  assert(windward>0&&lee>0)
})
test('상류 한 칸의 강우 펄스가 지류·본류를 지나 하구를 희석하고 외해로 퍼진다',()=>{
  const a=continentalAtlas(small),control=new AbioticModel(a),rain=new AbioticModel(a)
  const places=transect(a,rain.terrain),mouth=places['하구']
  // 하구 위 연속된 육상 하천 구간에서 물의 도달 시차를 비교한다.
  let source=a.rivers.primary[mouth],steps=1
  while(steps<5&&a.rivers.primary[source]>=0&&a.water[a.rivers.primary[source]]!==2){source=a.rivers.primary[source];steps++}
  assert(steps>=2&&a.outlet[source]===mouth)
  assert.equal(a.outlet[places['상류 산지']],mouth)
  let rainFrame:EnvironmentFrame|undefined,baseFrame:EnvironmentFrame|undefined,first=-1,dilution=0,offshore=0
  for(let d=1;d<=steps+25;d++){
    baseFrame=control.step(baseFrame)
    rainFrame=rain.step(rainFrame,d===1?{rain:{cell:source,mm:100}}:undefined)
    if(d===1){assert(rainFrame.rain[source]>=100);assert(rainFrame.flow[source]>baseFrame.flow[source]);assert(Math.abs(rainFrame.budget.waterResidual)<.0001)}
    if(first<0&&rainFrame.flow[mouth]>baseFrame.flow[mouth]+.001)first=d
    dilution=Math.max(dilution,baseFrame.salinity[mouth]-rainFrame.salinity[mouth])
    for(let i=0;i<a.water.length;i++)if(i!==mouth&&a.marine[i])offshore=Math.max(offshore,baseFrame.salinity[i]-rainFrame.salinity[i])
  }
  assert.equal(first,steps);assert(dilution>.001);assert(offshore>0)
})

