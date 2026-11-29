import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {FloraSite} from '../src/core/potential-flora.ts'
import {fieldEcotone,mangroveEstablishment} from '../src/ui/field-ecotone.ts'
import {continentalAtlas} from '../src/core/continental.ts'
import {ALPINE_PLANET} from '../src/core/balance.ts'
import {fieldWorld} from '../src/core/field-world.ts'
import {equilibriumTide,lowestEquilibriumTideM,tidalGain} from '../src/core/planet-clock.ts'

const world={seed:2187,worldWidth:262144}
const site:FloraSite={warmC:10,coldC:-4,annualC:3,elevationM:1480,wind:.45,exposure:.42,coverM:.25,
  snow:0,aspectWarmth:.1,moisture:.54,domain:0,fresh:0,coast:0,sand:.23,rockBed:.24,slope:.16,
  ponding:0,tide:0,salineBasin:0,drainage:.24,fracture:.1,carbonate:0,lava:0,glacial:0,rain:.66,
  gravel:.2,depthM:0,rockName:'편마암'}
const marsh={...site,elevationM:1,coldC:17,warmC:26,coast:.9,tide:.52,ponding:.4,fresh:.62,slope:.04}
function at(s:FloraSite,x=176,y=83){return fieldEcotone(world,{site:s},x,y)}

test('산지의 수목 무리와 빈터는 같은 토심·기온에서도 이어지고 수고 추정은 독립적이다',()=>{
  const samples=Array.from({length:1180},(_,i)=>at(site,i,142)!)
  assert(samples.every(m=>m.kind==='alpine'&&m.weight>.9))
  assert(Math.max(...samples.map(s=>s.woodland))-Math.min(...samples.map(s=>s.woodland))>.68)
  assert.equal(new Set(samples.map(s=>s.height)).size,1)
  assert(samples.every((m,i)=>i===0||Math.abs(m.woodland-samples[i-1].woodland)<.09))
  assert(at({...site,wind:.87,coverM:.11})!.height<at(site)!.height)
  assert.equal(at({...site,coverM:.009}),undefined)
  assert.equal(at({...site,elevationM:220}),undefined)
  assert(at({...site,lava:.5})!.weight<at(site)!.weight)
  assert.equal(at({...site,lava:.85}),undefined)
})

test('담수성 물가와 조석 지면은 장기 조건으로 갈리며 일시적인 침수·광량이 뿌리 환경을 바꾸지 않는다',()=>{
  const woody=at({...marsh,tide:.94})!,herbs=at({...marsh,tide:.02})!
  assert(woody.kind==='tidal'&&woody.woodland>.85&&herbs.woodland<.10)
  assert(at({...marsh,fresh:.95})!.woodland<at({...marsh,fresh:.35})!.woodland)
  assert.deepEqual(at({...marsh,domain:2,depthM:.91}),at({...marsh,domain:0,depthM:0}))
  for(const s of [{...marsh,coast:0},{...marsh,coldC:-7},{...marsh,elevationM:52},{...marsh,salineBasin:.92}]){
    assert.equal(at(s),undefined)
  }
  for(const s of [site,marsh])for(const x of [-5,0,101]){
    assert.deepEqual(at(s,x),at(s,x+world.worldWidth))
    assert.deepEqual(at(s,x),at(s,x-world.worldWidth))
  }
})

test('은모래 하구의 영구 수몰 지점은 맹그로브 정착지에서 빠지고 이웃의 간출대는 남는다',()=>{
  const a=continentalAtlas({...ALPINE_PLANET,seed:'은모래'}),w=fieldWorld(a)
  const deep=w.sample(197133,73352),edge=w.sample(197141,73424),shallow=w.sample(197157,73528)
  assert.equal(deep.water,'sea')
  assert(deep.tidalBedM!<deep.tidalLowM!)
  assert(Math.abs(deep.site.depthM+deep.tidalBedM!)<1e-6)
  assert.equal(mangroveEstablishment(deep),0)
  const margin=mangroveEstablishment(edge)
  assert(edge.water==='sea'&&margin>0&&margin<.2)
  assert.equal(shallow.water,'sea');assert.equal(mangroveEstablishment(shallow),1)
  assert.equal(mangroveEstablishment(w.sample(197185,73532)),1)
  assert(mangroveEstablishment(w.sample(197232,73417))>.9)
  assert.equal(mangroveEstablishment(w.sample(197151,73441)),0)
  for(const [depth,inlet] of [[12,.75],[25,0],[400,.25]]){
    const gain=tidalGain(depth,inlet)
    assert.equal(lowestEquilibriumTideM(gain),equilibriumTide(0,1,0,[1,0,0],[-1,0,0])*gain)
  }
  assert(lowestEquilibriumTideM(tidalGain(12,.75))<lowestEquilibriumTideM(tidalGain(400,.25)))
})
