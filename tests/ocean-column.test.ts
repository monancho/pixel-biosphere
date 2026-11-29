import assert from 'node:assert/strict'
import test from 'node:test'
import { continentalAtlas } from '../src/core/continental.ts'
import { PHYSICAL_PLANET } from '../src/core/balance.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { advanceSwell,breakingFraction,exposeColumn,floodColumn,oceanHour,oceanIceAt,oceanLedger,readOceanHour,verticalExchange,waterHeat,waveBuffers } from '../src/core/ocean-column.ts'

const settings={...PHYSICAL_PLANET,terrainVersion:9 as const,width:64,height:32}
const atlas=continentalAtlas(settings)
function near(a:number,b:number,tolerance=1e-8){
  assert.ok(Math.abs(a-b)<=tolerance,`${a} / ${b}`)
}
test('같은 하구 단면에서 담수 표층이 하층보다 묽게 남고 교환한 염·물·현열은 보존된다',()=>{
  const m=new PlanetModel(atlas),s=m.state,o=s.ocean!,thermal=s.thermal!
  const i=atlas.marine.findIndex(v=>!!v),water=s.channel[i],area=m.terrain.area[i],capacity=thermal.capacity[i]*area
  s.salt[i]=10*water;o.deepSalt[i]=35*o.deepWater[i]
  s.sst[i]=18;o.deepHeat[i]=9*waterHeat*o.deepWater[i]
  const lower=o.deepWater[i],book=oceanLedger(),saltBefore=s.salt[i]+o.deepSalt[i],heatBefore=capacity*s.sst[i]+o.deepHeat[i]
  const flux=verticalExchange(o,i,water,s.salt,s.sst,capacity,5,.4,book)
  assert.ok(flux>0&&book.mixedWater>0);assert.ok(s.salt[i]/water>10&&s.salt[i]/water<o.deepSalt[i]/lower)
  near(water+lower,s.channel[i]+o.deepWater[i]);near(s.salt[i]+o.deepSalt[i],saltBefore)
  near(capacity*s.sst[i]+o.deepHeat[i],heatBefore)
  assert.ok(s.sst[i]<18&&o.deepHeat[i]/(lower*waterHeat)>9)
  assert.equal(verticalExchange(o,i,0,s.salt,s.sst,capacity,10,1,book),0)
})
test('PB9 하층을 드러내고 다시 침수시켜도 물·염·열의 재고를 보존한다',()=>{
  const m=new PlanetModel(atlas),s=m.state,o=s.ocean!,thermal=s.thermal!,t=m.terrain
  const i=atlas.marine.findIndex(v=>!!v),area=t.area[i],nominal=thermal.coast.volume
  const inventory=()=>[s.channel[i]+o.deepWater[i],s.salt[i]+o.deepSalt[i],s.sst[i]*thermal.capacity[i]*area+o.deepHeat[i]]
  const before=inventory()
  exposeColumn(o,i,area,s.channel,s.salt,s.sst,nominal,thermal.capacity)
  assert.equal(o.deepWater[i],0);inventory().forEach((n,k)=>near(n,before[k]))
  floodColumn(o,i,area,s.channel,s.salt,s.sst[i],nominal,thermal.capacity)
  assert.ok(o.deepWater[i]>0);inventory().forEach((n,k)=>near(n,before[k]))
})
test('무풍에서 원격 너울이 경도 이음새를 통과하고 감쇠하며 육지 장벽에서 소멸한다',()=>{
  const m=new PlanetModel(atlas),t=m.terrain,water=atlas.marine.slice().fill(1),o=m.state.ocean!,n=water.length
  const winds=new Float32Array(n),ice=new Float64Array(n),scratch=waveBuffers(n)
  const i=Math.floor(atlas.height/2)*atlas.width+atlas.width-1,j=t.east[i],next=t.east[j]
  o.wave[i*4]=4;o.periodMoment[i*4]=4*12
  water[next]=0
  advanceSwell(o,t,water,winds,winds,ice,atlas.width,atlas.height,scratch)
  assert.ok(j%atlas.width===0&&o.wave[4*j]>0&&o.wave[4*i]<4)
  near(o.periodMoment[4*j]/o.wave[4*j],12,1e-5)
  const ob=oceanHour(n);readOceanHour(ob,j,o,t.area[j],100,25,0,.1)
  assert.equal(ob.swellEast[j],1);assert.equal(ob.swellNorth[j],0)
  assert.ok(ob.driftEast[j]<.05&&ob.driftNorth[j]>.09)
  advanceSwell(o,t,water,winds,winds,ice,atlas.width,atlas.height,scratch)
  assert.equal(o.wave[4*next],0)
  assert.ok(breakingFraction(1,.8)>breakingFraction(1,5));assert.equal(breakingFraction(1,0),0)
})
test('PB9 대기·해양·지하수의 관측 저장과 생략이 같은 상태를 만들고 PB8은 기존 대기를 유지한다',()=>{
  const seen=new PlanetModel(atlas),quiet=new PlanetModel(atlas)
  const before=seen.inventory(),f=seen.step(true),p=f.planet!
  quiet.step(false);assert.deepEqual(seen.state,quiet.state)
  assert.equal(p.oceanHours?.length,9);assert.equal(p.atmosphereHours?.length,9);assert.ok(p.groundwater)
  assert.ok(p.energy!.localResidual<1e-7&&Math.abs(f.budget.saltResidual)/before.salt<1e-10&&Math.abs(f.budget.waterResidual)/before.water<1e-10)
  assert.ok(Math.max(...p.oceanHours![8].swellHeight)>0)
  const legacy=new PlanetModel(continentalAtlas({...settings,terrainVersion:8})).step(true)
  assert.equal(legacy.planet?.oceanHours,undefined);assert.equal(legacy.planet?.atmosphereHours,undefined)
  assert.ok(legacy.planet!.hours[0].liquid)
})

test('구면에서 고위도로 가는 파군은 면적 적분량을 운반하고 결빙 경계에서는 개수면만 통과한다',()=>{
  const m=new PlanetModel(atlas),t=m.terrain,o=m.state.ocean!,n=atlas.marine.length
  const marine=new Uint8Array(n).fill(1),wind=new Float32Array(n),ice=new Float64Array(n),scratch=waveBuffers(n)
  function pulse(i:number,cover:number){
    const j=t.north[i],target=4*j+(Math.floor(i/atlas.width)===Math.floor(j/atlas.width)?3:2)
    o.wave.fill(0);o.periodMoment.fill(0);ice.fill(0)
    o.wave[4*i+2]=4;o.periodMoment[4*i+2]=48;ice[j]=cover
    advanceSwell(o,t,marine,wind,wind,ice,atlas.width,atlas.height,scratch)
    const integral=o.wave.reduce((sum,h,k)=>sum+h*t.area[k>>2],0)
    if(o.wave[target]>0)near(o.periodMoment[target]/o.wave[target],12,2e-6)
    return {received:o.wave[target],fraction:integral/(4*t.area[i])}
  }
  const start=atlas.width+2,open=pulse(start,0)
  near(open.fraction,.96,1e-6)
  near(pulse(start,.5).received,open.received*.5,1e-6)
  assert.equal(pulse(start,1).received,0)
  const polar=pulse(2,0);near(polar.fraction,.96,1e-6);assert(polar.received>0)
})

test('해빙은 관측일 처음·끝과 중간 시각에서 해당 해양 기록을 읽는다',()=>{
  const m=new PlanetModel(atlas),source=m.state.ice.slice(),f=m.step(true),hours=f.planet!.oceanHours!
  const i=atlas.marine.findIndex((v,k)=>v===1&&Math.abs(source[k]-f.ice[k])>.001)
  assert(i>=0)
  near(oceanIceAt(hours,0,f.ice)[i],source[i],1e-6)
  near(oceanIceAt(hours,24,f.ice)[i],f.ice[i],1e-6)
  near(oceanIceAt(hours,1.5,f.ice)[i],(hours[0].iceCover[i]+hours[1].iceCover[i])/2,1e-6)
  assert.equal(oceanIceAt(undefined,7,f.ice),f.ice)
  assert.equal(oceanIceAt(hours,-1,f.ice),hours[0].iceCover)
  assert.equal(oceanIceAt(hours,25,f.ice),hours[8].iceCover)
})
