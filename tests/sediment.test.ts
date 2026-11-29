import test from 'node:test'
import assert from 'node:assert/strict'
import { continentalAtlas } from '../src/core/continental.ts'
import { EARTH_PLANET,SEDIMENT_PLANET } from '../src/core/balance.ts'
import { abioticTerrain,transect } from '../src/core/abiotic-terrain.ts'
import { PlanetArchive } from '../src/core/planet-replay.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { floodExperiment } from '../src/core/flood-experiment.ts'
import { driftSnow } from '../src/core/sediment.ts'
import { regionCell } from '../src/core/region.ts'
import { createWorld } from '../src/core/engine.ts'
import { encodeSnapshot,decodeSnapshot } from '../src/core/snapshot.ts'
import { encodeSettings,decodeSettings } from '../src/core/share.ts'

const cfg={...SEDIMENT_PLANET,width:64,height:32}
test('첫 홍수의 입도별 출처가 보존되며 그 퇴적으로 다음 홍수의 유출량이 달라진다',()=>{
  const a=continentalAtlas(cfg),steps=floodExperiment(a)
  let p=steps.next();while(!p.done)p=steps.next()
  const r=p.value
  for(let c=0;c<3;c++)assert(Math.abs(r.ledger.released[c]-r.ledger.rows.reduce((sum,row)=>sum+row[c],0))<1e-9)
  assert(r.taggedThickness>0&&r.ledger.rows[2].some(mass=>mass>0))
  assert(r.series.some(p=>Math.abs(p.live-p.local)>1e-5));assert(r.barDifference>1e-5)
  assert.equal(r.sites.path.at(-1),r.mouthTide?.cell)
  assert.deepEqual(r.tide!.samples.map(s=>s.hour),[0,3,6,9,12,15,18,21,24])
  for(const [i,s] of r.after.entries()){assert.equal(r.before[i].rock,s.rock);assert(Math.abs(s.rock+s.grains.reduce((a,b)=>a+b,0)-s.bed)<1e-8)}
})
test('산지 폭우 실험은 관측소의 경로를 따라 지점별 일유출량과 첫 폭우 단면을 보존한다',()=>{
  const a=continentalAtlas({...EARTH_PLANET,width:32,height:16,seed:'은모래'})
  const observed=transect(a,abioticTerrain(a)),run=floodExperiment(a,'course')
  let step=run.next();while(!step.done)step=run.next()
  const r=step.value
  assert.equal(r.sites.source,observed['상류 산지']);assert.equal(r.sites.mouth,observed['하구'])
  const c=r.course!
  for(const [j,i] of r.sites.path.entries()){
    assert.equal(c.stormDay[j].cell,i);assert.equal(c.stormDay[j].day,r.first)
    if(j>0)assert.equal(a.downstream[r.sites.path[j-1]],i)
  }
  for(const v of c.contrasts){
    assert(r.sites.path.includes(v.cell)&&v.day>=r.second)
    assert(Number.isFinite(v.fixed)&&Number.isFinite(v.live)&&Number.isFinite(v.local))
  }
  const mouth=c.contrasts.find(x=>x.cell===r.sites.mouth)!
  const max=r.series.reduce((b,p)=>Math.abs(p.mouth-p.fixedMouth)>Math.abs(b.mouth-b.fixedMouth)?p:b)
  assert.equal(mouth.day,max.day);assert.equal(mouth.live,max.mouth);assert.equal(mouth.fixed,max.fixedMouth)
})
test('구면 경계와 조간대 물질은 관측 순서와 저장 후 재생에 무관하다',()=>{
  const a=continentalAtlas({...cfg,width:65}),arc=new PlanetArchive(a)
  function at(day:number){let f=arc.start(day);while(!f||f.day!==day)f=arc.advance(arc.model.state.day+1===day);return structuredClone(f)}
  const first=at(93);at(14);assert.deepEqual(at(93),first)
  const s=arc.model.state,g=s.grains!,t=arc.model.terrain
  for(let i=0;i<a.water.length;i++){
    const x=i%a.width,y=Math.floor(i/a.width)
    assert.equal(t.east[i],regionCell(a,x+1,y));assert.equal(t.north[i],regionCell(a,x,y-1));assert.equal(t.south[i],regionCell(a,x,y+1))
    if(g.parent[i]<0&&!a.marine[i])assert(first.planet!.hours.every(h=>h.tide[i]===0))
    if(s.route.closed[s.route.outlet[i]]){assert.equal(s.tidalStore[i],0);assert.equal(s.tidalSalt[i],0)}
  }
  const world=createWorld(cfg),instant=19+68721/86400,file=encodeSnapshot(world,instant)
  const copy=decodeSnapshot(file,v=>assert.equal(v,instant));assert.equal(copy.settings.terrainVersion,6)
  assert.deepEqual(decodeSettings(encodeSettings(copy.settings)),copy.settings);assert.equal(JSON.parse(file).observationSecond,68721)
})
test('가뭄에는 비가 멎고 눈의 바람 이동은 보존되며 따뜻한 육상 적설은 융설수를 낸다',()=>{
  const a=continentalAtlas(cfg),m=new PlanetModel(a),t=m.terrain
  const dry=m.step(true,{precipitationScale:0})
  assert(dry.rain.every(v=>v===0)&&dry.snowfall.every(v=>v===0))
  const wet=new PlanetModel(a).step();assert(wet.rain.some(v=>v>0))
  const i=a.marine.findIndex((v,k)=>!v&&!a.marine[t.east[k]]&&!a.marine[t.west[k]]&&m.state.temp[k]>6)
  assert(i>=0)
  const count=a.water.length,tmp=new Float64Array(count).fill(-6)
  for(const wind of [-9,9]){
    const snow=new Float64Array(count),water=new Float64Array(count);snow[i]=10
    driftSnow(a,t,snow,water,new Float32Array(count).fill(wind),new Float32Array(count),tmp,new Float64Array(count))
    assert(snow[wind>0?t.east[i]:t.west[i]]>0);assert.equal(snow[i]+snow[wind>0?t.east[i]:t.west[i]],10)
  }
  m.state.snow[i]=100*t.area[i];assert(m.step(false,{precipitationScale:0,wind:{east:0,north:0}}).melt[i]>0)
})
test('배수망을 다시 만들 때 이미 담긴 물과 염분, 입자는 제자리에 남는다',()=>{
  const a=continentalAtlas({...cfg,width:96,height:48}),m=new PlanetModel(a)
  for(let d=0;d<40;d++)m.step()
  const s=m.state,g=s.grains!,n=a.water.length,water=Float64Array.from(s.channel,(v,i)=>v+s.tidalStore[i])
  const salt=Float64Array.from(s.salt,(v,i)=>v+s.tidalSalt[i])
  const grains=Float64Array.from(g.minerals.bed,(v,k)=>v+g.minerals.mobile[k]+g.minerals.tidal[k])
  m.rebuildDrainage()
  for(let i=0;i<n;i++){
    assert.equal(s.channel[i]+s.tidalStore[i],water[i]);assert.equal(s.salt[i]+s.tidalSalt[i],salt[i])
    for(let c=0;c<3;c++){const k=i*3+c;assert(Math.abs(g.minerals.bed[k]+g.minerals.mobile[k]+g.minerals.tidal[k]-grains[k])<1e-9)}
  }
})
test('풍향 반전은 같은 외해 표지 입자의 이동 방향을 뒤집는다',()=>{
  const a=continentalAtlas(cfg),m=new PlanetModel(a),t=m.terrain
  const i=a.marine.findIndex((v,k)=>!!v&&a.marine[t.east[k]]>0&&a.marine[t.west[k]]>0&&Math.abs(t.latSin[k])<.3)
  assert(i>=0)
  for(const sign of [-1,1]){
    const model=new PlanetModel(a),s=model.state,g=s.grains!,src=i*3+2
    g.trace={source:i,day:-1,released:Float64Array.of(0,0,1),stores:structuredClone(g.minerals)}
    const tag=g.trace.stores;tag.bed.fill(0);tag.mobile.fill(0);tag.mobile[src]=1
    g.minerals.mobile[src]+=1;s.suspended[i]+=1
    const f=model.step(true,{wind:{east:sign*10,north:0}})
    assert(f.planet!.currentEast[i]*sign>0)
    const mass=(j:number)=>tag.mobile[3*j+2]+tag.bed[3*j+2]
    assert(mass(sign>0?t.east[i]:t.west[i])>mass(sign>0?t.west[i]:t.east[i]))
  }
})
