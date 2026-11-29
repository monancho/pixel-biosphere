import test from 'node:test'
import assert from 'node:assert/strict'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { convergentBelts,mountainDetailM } from '../src/core/mountain-ranges.ts'
import { cellAngles,direction,gridNeighbors,TAU,type Vec3 } from '../src/core/sphere.ts'

test('상대 운동이 없는 판은 조산대를 만들지 않고 수렴하는 판의 실제 공통 경계에 산줄기가 생긴다',()=>{
  const positions:Vec3[]=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]
  const plates=positions.map(pos=>({pos,axis:[0,0,1] as Vec3,speed:.04}))
  assert.equal(convergentBelts(plates,'조산 시험').length,0)
  plates[0].speed=.10
  const ranges=convergentBelts(plates,'조산 시험')
  const belt=ranges.find(b=>b.normal[1]>.7&&b.normal[0]<-.7)!
  assert.ok(belt)
  assert.ok(belt.length>7000&&belt.length<8100)
  assert(belt.summits.length>5&&belt.summits.some(s=>s.spurSide<0)&&belt.summits.some(s=>s.spurSide>0))
  for(const s of belt.summits)assert(s.spurLength>s.width*.85)
})

test('세 시드에서 주·곁능선이 바뀐 지형으로 물길과 분수계가 갱신되고 물은 바다나 닫힌 분지까지 이어진다',()=>{
  for(const seed of ['솔바람','은모래','빙해']){
    const cfg={...EARTH_PLANET,seed,width:128,height:64}
    const old=continentalAtlas({...cfg,terrainVersion:9}),a=continentalAtlas({...cfg,terrainVersion:10})
    assert.equal(old.mountainRanges,undefined)
    const ranges=a.mountainRanges!
    const cloned=structuredClone(a).mountainRanges!
    let raised=0,rerouted=0,changedOutlet=0,divides=0,subgrid=0
    for(let i=0;i<a.water.length;i++){
      const relief=ranges.reliefM[i]
      assert(Number.isFinite(relief)&&relief<1900)
      if(a.marine[i])assert.equal(relief,0)
      if(relief<=100)continue
      raised++
      if(old.downstream[i]!==a.downstream[i])rerouted++
      if(old.outlet[i]!==a.outlet[i])changedOutlet++
      const terminal=a.outlet[i]
      assert(a.marine[terminal]||a.closed[terminal])
      const outlets=new Set<number>()
      gridNeighbors(i,a.width,a.height,j=>{if(a.elevation[j]<a.elevation[i])outlets.add(a.outlet[j])},true)
      if(outlets.size>1)divides++
      const {lon,lat}=cellAngles(i,a.width,a.height)
      assert(Math.abs(mountainDetailM(ranges,i,direction(lon,lat)))<1e-8)
      const probe=direction(lon+.005,lat+.005)
      const valley=mountainDetailM(ranges,i,probe)
      assert.equal(mountainDetailM(cloned,i,probe),valley)
      if(Math.abs(valley)>2)subgrid++
      assert(Math.abs(mountainDetailM(ranges,i,direction(lon+TAU+.005,lat+.005))-valley)<1e-7)
    }
    assert(raised>25&&rerouted>3&&changedOutlet>3&&divides>12&&subgrid>10,seed)
    const refreshed=continentalAtlas({...cfg,terrainVersion:9})
    assert.deepEqual(refreshed.elevation,old.elevation)
    assert.deepEqual(refreshed.downstream,old.downstream)
  }
})
