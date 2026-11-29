import assert from 'node:assert/strict'
import test from 'node:test'
import { PHYSICAL_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { abioticTerrain } from '../src/core/abiotic-terrain.ts'
import { makeAquifer,advanceGroundwater,aquiferObservation } from '../src/core/groundwater.ts'
import { lithologies,structuralFrame,structuralSection,surfaceExposure,surfaceWetness } from '../src/core/geologic-history.ts'
import { PlanetModel } from '../src/core/planet-model.ts'

const settings={...PHYSICAL_PLANET,terrainVersion:9 as const,seed:'솔바람',width:128,height:64}
test('지질 이력이 실제 높이와 배수로 전달되고 이전 판본의 원본은 보존된다',()=>{
  const prior=continentalAtlas({...settings,terrainVersion:8}),next=continentalAtlas(settings),geo=next.geology!
  assert(!('geology' in prior))
  assert.deepEqual(next.marine,prior.marine)
  let ice=0,fault=0,rerouted=0
  for(let i=0;i<next.elevation.length;i++){
    const change=(next.elevation[i]-prior.elevation[i])*(prior.elevation[i]<0?5500:4800)
    assert(Math.abs(change-(geo.faultOffsetM[i]+geo.foldReliefM[i]-geo.glacialErosionM[i]))<.001)
    assert.equal(next.elevation[i],next.steps[8].elevation[i])
    ice+=Number(geo.glacialErosionM[i]>1);fault+=Number(Math.abs(geo.faultOffsetM[i])>1)
    rerouted+=Number(next.downstream[i]!==prior.downstream[i])
  }
  assert(ice>0&&fault>0&&rerouted>0)
  const replay=continentalAtlas({...settings,terrainVersion:8})
  assert.deepEqual(replay.elevation,prior.elevation)
  assert.deepEqual(continentalAtlas(settings).geology!.lithology,geo.lithology)
})

test('층 주향은 경도 이음매에서 연속이고 등층면과 나란하다',()=>{
  const field=structuralFrame('솔바람'),lat=.4,lon=.34,step=.00001
  const left=structuralSection(field,-Math.PI+step,lat),right=structuralSection(field,Math.PI+step,lat)
  assert(Math.abs(left.strikeEast-right.strikeEast)+Math.abs(left.phase-right.phase)<1e-10)
  const q=structuralSection(field,lon,lat)
  const along=structuralSection(field,lon+step*q.strikeEast/Math.cos(lat),lat+step*q.strikeNorth)
  assert(Math.abs(along.phase-q.phase)<1e-8)
  assert(Math.abs(Math.hypot(q.strikeEast,q.strikeNorth)-1)<1e-10)
})

test('세 시드에 네 비교 암종이 생성되고 같은 암종도 균열·피복·습윤에 다르게 반응한다',()=>{
  for(const seed of ['솔바람','은모래','빙해']){
    const a=continentalAtlas({...settings,seed}),geo=a.geology!
    const found=new Set<number>()
    for(let i=0;i<a.marine.length;i++){
      if(!a.marine[i])found.add(geo.lithology[i])
      assert(geo.permeability[i]>0&&geo.permeability[i]<=1)
      assert(geo.coverDepthM[i]>0&&geo.glacialErosionM[i]>=0)
    }
    assert.equal(found.size,lithologies.length)
  }
  assert(surfaceExposure(.05)>surfaceExposure(1))
  assert(surfaceWetness(.4,12,.8)>surfaceWetness(.4,0,.8))
})

test('서로 다른 칸으로 흐른 담수와 샘의 수량을 격자별로 재구성한다',()=>{
  const a=continentalAtlas(settings),t=abioticTerrain(a),g=makeAquifer(a,t),n=t.area.length
  const source=g.receiver.findIndex((j,i)=>j>=0&&!a.marine[j]&&g.contact[j]>.5&&g.conductance[i]>.2)
  assert(source>=0);const target=g.receiver[source]
  const ground=new Float64Array(n),channel=new Float64Array(n)
  const initial=420*t.area[source];ground[source]=initial
  let seenSpring=0
  for(let day=0;day<30;day++){
    const before=ground.slice()
    g.recharge.fill(0)
    advanceGroundwater(a,t,g,ground,channel)
    for(let i=0;i<n;i++){
      assert(ground[i]>=0&&channel[i]>=0)
      assert(Math.abs(ground[i]-before[i]-g.lateralIn[i]+g.lateralOut[i]+g.spring[i])<1e-8)
    }
    assert(Math.abs(g.lateralIn.reduce((x,y)=>x+y,0)-g.lateralOut.reduce((x,y)=>x+y,0))<1e-8)
    if(day===0){assert(g.lateralIn[target]>0);assert(g.lateralOut[target]===0)}
    seenSpring+=g.spring[target]
  }
  assert(seenSpring>0)
  assert(Math.abs(ground.reduce((x,y)=>x+y,0)+channel.reduce((x,y)=>x+y,0)-initial)<1e-8)
  const snapshot=aquiferObservation(g),saved=snapshot.spring[target]
  advanceGroundwater(a,t,g,ground,channel)
  assert.equal(snapshot.spring[target],saved)
})

test('같은 경사와 담수 펄스에서 투수성을 올리면 같은 수신점으로 더 많이 전달된다',()=>{
  const a=continentalAtlas({...settings,width:64,height:32}),t=abioticTerrain(a),n=a.water.length,i=220
  const response=[.12,.65].map(k=>{
    const geology={...a.geology!,permeability:new Float32Array(n).fill(k)}
    const g=makeAquifer({...a,geology},t)
    assert(!a.marine[i]&&g.receiver[i]>=0)
    const ground=new Float64Array(n),channel=new Float64Array(n);ground[i]=100*t.area[i]
    advanceGroundwater(a,t,g,ground,channel)
    return {i,j:g.receiver[i],sent:g.lateralOut[i],spring:g.spring[g.receiver[i]]}
  })
  assert.equal(response[0].i,response[1].i);assert.equal(response[0].j,response[1].j)
  assert(response[1].sent>response[0].sent&&response[1].spring>response[0].spring)
})

test('실제 일일 관측 장부가 지하수의 전일과 당일 저장량을 잇고 PB8의 관측 구조를 보존한다',()=>{
  const cfg={...settings,width:64,height:32}
  const model=new PlanetModel(continentalAtlas(cfg))
  for(let day=0;day<3;day++){
    const start=model.state.ground.slice(),frame=model.step(true).planet!.groundwater!
    for(let i=0;i<start.length;i++){
      const end=start[i]+frame.recharge[i]+frame.lateralIn[i]-frame.lateralOut[i]-frame.spring[i]
      assert(Math.abs(model.state.ground[i]-end)<1e-9)
    }
    assert(frame.recharge.some(x=>x>0)&&frame.lateralIn.some(x=>x>0)&&frame.spring.some(x=>x>0))
  }
  const old=new PlanetModel(continentalAtlas({...cfg,terrainVersion:8}))
  assert(!('groundwater' in old.step(true).planet!))
})
