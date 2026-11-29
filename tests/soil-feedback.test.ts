import assert from 'node:assert/strict'
import test from 'node:test'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import type { EnvironmentFrame } from '../src/core/abiotic.ts'

const atlas=continentalAtlas({...EARTH_PLANET,width:64,height:32,seed:'솔바람'})
const connected=()=>new PlanetModel(atlas,{soilFeedback:true})
function close(actual:number,expected:number,tolerance=1e-9){
  assert.ok(Math.abs(actual-expected)<tolerance,`기댓값 ${expected}, 관측값 ${actual}`)
}
function budgets(model:PlanetModel,frame:EnvironmentFrame){
  const inventory=model.inventory(),p=model.soilFeedback!
  close(frame.budget.waterResidual/inventory.water,0,1e-11)
  close(frame.budget.saltResidual/inventory.salt,0,1e-11)
  close(frame.planet!.sedimentResidual/inventory.sediment,0,1e-11)
  assert.ok(p.maxResidualMm<1e-10)
  assert.ok(model.state.aquifer!.maxLocalResidual<1e-10)
}
function catchmentCell(model:PlanetModel){
  const index=atlas.water.findIndex((_,i)=>!!model.soilFeedback!.active[i]&&!!atlas.rivers.active[i]&&atlas.temperature[i]>8
    &&model.soilFeedback!.depthM[i]>.5&&atlas.downstream[i]>=0&&!atlas.marine[atlas.downstream[i]]&&atlas.water[atlas.downstream[i]]!==2)
  assert.ok(index>=0)
  return index
}

test('토층 결합 선택을 끄면 기존 PB9 경로를 사용하고, 상세 관측·초기화가 토층 결합 계산을 바꾸지 않는다',()=>{
  const legacy=new PlanetModel(atlas),off=new PlanetModel(atlas,{soilFeedback:false})
  assert.equal(off.soilFeedback,undefined)
  assert.deepEqual(legacy.step(false),off.step(false))
  const fast=connected(),detail=connected(),initial=fast.inventory()
  close(initial.water/new PlanetModel(atlas).inventory().water,1,1e-12)
  const startingProfile=structuredClone(fast.soilFeedback!)
  for(let n=0;n<4;n++){
    const f=fast.step(false),d=detail.step(true)
    budgets(fast,f)
    assert.deepEqual(f.flow,d.flow)
    assert.deepEqual(f.budget,d.budget)
    assert.deepEqual(fast.soilFeedback,detail.soilFeedback)
    for(const field of ['soil','channel','ground','air'] as const)assert.deepEqual(fast.state[field],detail.state[field])
  }
  fast.reset()
  assert.deepEqual(fast.inventory(),initial)
  assert.deepEqual(fast.soilFeedback,startingProfile)
  assert.deepEqual(fast.step(false),connected().step(false))
})

test('같은 유역의 120 mm 강우에 바뀐 표면 유출이 하류 유량까지 전달된다',()=>{
  const cell=catchmentCell(connected()),receiver=atlas.downstream[cell],responses:number[][]=[]
  for(const coupled of [false,true]){
    const wet=new PlanetModel(atlas,{soilFeedback:coupled}),dry=new PlanetModel(atlas,{soilFeedback:coupled})
    const deltas:number[]=[]
    for(let day=0;day<2;day++){
      const w=wet.step(true,day?{precipitationScale:0}:{rain:{cell,mm:120},precipitationScale:0})
      const d=dry.step(false,{precipitationScale:0})
      if(coupled){
        budgets(wet,w)
        if(!day){
          const p=wet.soilFeedback!
          close(p.inputMm[cell],120)
          close(p.runoffMm[cell],120-p.rateMm[cell]/8)
          assert.ok(p.evaporationMm[cell]>0)
        }
      }
      assert.ok(w.flow[cell]>d.flow[cell])
      deltas.push(w.flow[receiver]-d.flow[receiver])
    }
    responses.push(deltas)
  }
  assert.ok(responses[0][0]>0)
  assert.ok(responses[1][0]>responses[0][0]*1.3)
  assert.ok(responses[1][1]>responses[0][1]*1.3)
})

test('동토와 융설 입력이 실제 침투를 제한하고 모세관 급수 및 함양이 실제 대수층과 맞는다',()=>{
  const thawed=connected(),frozen=connected(),cell=catchmentCell(thawed)
  for(const model of [thawed,frozen]){
    const p=model.soilFeedback!,s=model.state,area=model.terrain.area[cell]
    const cold=model===frozen,temp=cold?-22:15
    s.temp[cell]=p.upperTempC[cell]=p.lowerTempC[cell]=temp
    s.snow[cell]=20*area
    s.thermal!.skin[cell]=cold?-15:18
    s.ground[cell]=cold?0:2000*area
    const initialGround=s.ground.slice()
    const f=model.step(true,{rain:{cell,mm:60},precipitationScale:0})
    budgets(model,f)
    close(p.inputMm[cell],f.rain[cell]+f.melt[cell],1e-4)
    if(!cold){
      assert.ok(f.melt[cell]>0)
      assert.ok(p.capillaryMm[cell]>0)
    }
    const g=s.aquifer!
    for(let i=0;i<s.soil.length;i++){
      close(s.soil[i],(p.upperMm[i]+p.lowerMm[i])*model.terrain.area[i])
      close(g.recharge[i],(p.rechargeMm[i]-p.capillaryMm[i])*model.terrain.area[i])
      close(s.ground[i],initialGround[i]+g.recharge[i]+g.lateralIn[i]-g.lateralOut[i]-g.spring[i])
    }
    assert.ok(p.rechargeMm.some(x=>x>0))
  }
  const ice=frozen.soilFeedback!,warm=thawed.soilFeedback!
  assert.ok(ice.frostDepthM[cell]>0)
  assert.ok((ice.inputMm[cell]-ice.runoffMm[cell])<(warm.inputMm[cell]-warm.runoffMm[cell])*.2)
})

test('배수 재구성으로 호수가 된 칸은 토층 저장수를 실제 수체에 한 번 넘긴다',()=>{
  const model=connected(),p=model.soilFeedback!,cell=catchmentCell(model),s=model.state
  const stored=p.upperMm[cell]+p.lowerMm[cell]
  s.route={...s.route,water:s.route.water.slice()};s.route.water[cell]=2
  if(s.grains)s.grains.fixed=true
  budgets(model,model.step(false))
  close(p.shoreExportMm[cell],stored);assert.equal(s.soil[cell],0)
  budgets(model,model.step(false));assert.equal(p.shoreExportMm[cell],0)
})
