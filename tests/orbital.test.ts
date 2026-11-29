import test from 'node:test'
import assert from 'node:assert/strict'
import { ORBITAL_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { skyAt,equilibriumTide } from '../src/core/planet-clock.ts'
import { PlanetModel,hourValue } from '../src/core/planet-model.ts'
import { PlanetArchive } from '../src/core/planet-replay.ts'
import { createWorld } from '../src/core/engine.ts'
import { encodeSnapshot,decodeSnapshot } from '../src/core/snapshot.ts'
import { regionCell } from '../src/core/region.ts'
import { cellAngles,direction,dot } from '../src/core/sphere.ts'

const cfg={...ORBITAL_PLANET,width:64,height:32}
test('자전·공전과 달의 위치가 낮밤, 극지의 계절, 대조와 소조를 정한다',()=>{
  const d=skyAt(1,0),night=skyAt(1,11.25),noon=skyAt(1,22.5)
  assert(dot(d.sun,night.sun)<-.999&&dot(d.sun,noon.sun)>.999)
  assert(skyAt(91,0).sun[1]>.39&&skyAt(271,0).sun[1]<-.39)
  const amplitude=(day:number,h:number)=>{const {sun,moon}=skyAt(day,h);let hi=-Infinity,lo=Infinity
    for(let k=0;k<360;k++){const a=k*Math.PI/180,t=equilibriumTide(Math.cos(a),0,Math.sin(a),sun,moon);hi=Math.max(hi,t);lo=Math.min(lo,t)}return hi-lo}
  assert(amplitude(1,0)>1.5*amplitude(8,9));assert(skyAt(15,18).illuminated>.98)
})
test('구름의 차광, 대기층의 수분 교환 및 반대편 사면의 지형성 강수가 관측된다',()=>{
  const a=continentalAtlas({...cfg,seaRatio:.82}),m=new PlanetModel(a),w=new PlanetModel(a)
  const e=m.step(true,{wind:{east:9,north:0}}),b=w.step(true,{wind:{east:-9,north:0}})
  let obs=0,plus=0,minus=0,trop=0,sub=0,nT=0,nS=0
  for(let i=0;i<a.water.length;i++){
    const pos=cellAngles(i,a.width,a.height),point=direction(pos.lon,pos.lat)
    const t=m.terrain
    if(a.marine[i]&&[t.east[i],t.west[i],t.north[i],t.south[i]].every(j=>a.marine[j]))assert.equal(Math.abs(e.lift[i]),0)
    const solar=Math.max(0,dot(skyAt(1,6).sun,point)),cloud=e.planet!.hours[2].cloud[i]
    if(cloud>.1&&solar>.2){assert(Math.abs(solar*(1-.77*cloud)-e.planet!.hours[2].sunlight[i])<1e-5);obs++}
    if(!a.marine[i]&&e.lift[i]>.2&&e.rain[i]>b.rain[i]+.02)plus++
    if(!a.marine[i]&&b.lift[i]>.2&&b.rain[i]>e.rain[i]+.02)minus++
    if(a.marine[i]&&Math.abs(pos.lat)<.13){trop+=e.buoyancy[i];nT++}
    if(a.marine[i]&&Math.abs(Math.abs(pos.lat)-.52)<.09){sub+=e.buoyancy[i];nS++}
  }
  assert(obs>20&&plus>0&&minus>0);assert(trop/nT>sub/nS+.15)
  assert(e.planet!.hours[0].cloud.some((v,i)=>Math.abs(v-e.planet!.hours[8].cloud[i])>.1))
})
test('시간대별 해양, 얼음 및 퇴적물은 재생하고 복원해도 보존된다',()=>{
  const a=continentalAtlas({...cfg,width:65}),arc=new PlanetArchive(a),initial=arc.model.inventory()
  const go=(d:number)=>{let f=arc.start(d);while(!f||f.day!==d)f=arc.advance(arc.model.state.day+1===d);return structuredClone(f)}
  const f=go(361),p=f.planet!
  assert.equal(p.routeEpoch,1);assert.equal(p.hours.length,9)
  let coast=0
  for(let i=0;i<a.water.length;i++){
    if(!a.marine[i]&&a.coast[i]>1)assert.equal(hourValue(p.hours,'tide',i,7),0)
    if(a.marine[i]&&Math.abs(p.hours[2].tide[i]-p.hours[5].tide[i])>.1)coast++
    assert.equal(regionCell(a,i%a.width+a.width,Math.floor(i/a.width)),i)
  }
  assert(coast>10);assert(p.bedChange.some(x=>Math.abs(x)>.001))
  assert(Math.abs(f.budget.waterResidual)<initial.water*1e-9&&Math.abs(f.budget.saltResidual)<initial.salt*1e-9&&Math.abs(p.sedimentResidual)<initial.sediment*1e-9)
  go(14);assert.deepEqual(go(361),f)
  const world=createWorld(cfg),instant=361+33729/86400
  const restored=decodeSnapshot(encodeSnapshot(world,instant),value=>assert.equal(value,instant))
  assert.equal(restored.settings.terrainVersion,5)
  const code=encodeSettings(restored.settings);assert(code.startsWith('PB5.'));assert.deepEqual(decodeSettings(code),restored.settings)
})

test('낮은 해안에서도 분수계로 막힌 함몰지는 담수를 유지하고 열린 조간대만 침수된다',()=>{
  const a=continentalAtlas(ORBITAL_PLANET),m=new PlanetModel(a),t=m.terrain
  let isolated=0,tideland=0
  const observed=new Set<number>()
  for(let d=0;d<3;d++){
    const f=m.step(true)
    for(let i=0;i<a.water.length;i++){
      if(a.marine[i]||![t.east[i],t.west[i],t.north[i],t.south[i]].some(j=>a.marine[j]))continue
      if(a.closed[a.outlet[i]]&&t.elevation[i]<1){
        observed.add(i)
        assert(f.planet!.hours.every(h=>h.tide[i]===0))
        assert.equal(m.state.tidalSalt[i],0);isolated++
      }else if(f.planet!.hours.some(h=>h.tide[i]>.02))tideland++
    }
  }
  assert(observed.size>1&&isolated>0&&tideland>0)
})

import { encodeSettings,decodeSettings } from '../src/core/share.ts'
