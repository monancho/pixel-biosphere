import test from 'node:test'
import assert from 'node:assert/strict'
import { continentalAtlas } from '../src/core/continental.ts'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { makeMarineTracers, oxygenEquilibrium, stepMarineTracers } from '../src/core/marine-tracers.ts'
import { waterHeat } from '../src/core/ocean-column.ts'

const atlas=continentalAtlas({...EARTH_PLANET,width:48,height:24})
const model=new PlanetModel(atlas)
function close(observed:number,expected:number,tolerance=1e-8){
  assert.ok(Math.abs(observed-expected)<tolerance,`${observed} / ${expected}`)
}

test('산소용해도는 GSW 표준기압 표의 여섯 결과를 재현하고 따뜻한 염수에서 줄어든다',()=>{
  const temperatures=[28.8099,28.4392,22.7862,10.2262,6.8272,4.3236]
  const salinities=[34.7118,34.8915,35.0256,34.8472,34.7366,34.7324]
  const expected=[194.682543169294,195.6135062814438,214.6559360234014,273.5652832698713,295.1580761415903,312.9598716631408]
  for(let i=0;i<expected.length;i++)close(oxygenEquilibrium(temperatures[i],salinities[i])/.0319988,expected[i])
  assert.ok(oxygenEquilibrium(4,0)>oxygenEquilibrium(4,35))
  assert.ok(oxygenEquilibrium(4,35)>oxygenEquilibrium(22,35))
})

// 적도의 이웃 수주 둘만 남긴 제어 실험. 표층 1 m와 10 m, 하층은 각각 2 m와 20 m.
function setup() {
  const sea=new Uint8Array(atlas.water.length)
  const shelf=Math.floor(atlas.height/2)*atlas.width+2, basin=shelf+1
  sea[shelf]=sea[basin]=1
  const world={...atlas,marine:sea}
  const cellTerrain={...model.terrain,seaVolume:model.terrain.seaVolume.slice(),depth:model.terrain.depth.slice()}
  cellTerrain.depth[shelf]=10;cellTerrain.depth[basin]=2000
  const state=makeMarineTracers(world,cellTerrain),driver=new PlanetModel(atlas),f=driver.step(false),water=driver.state
  assert.ok(water.thermal&&water.ocean)
  water.thermal.coast.marine.set(sea)
  f.east.fill(0);f.north.fill(0);f.flow.fill(0);f.ice.fill(0)
  const p=f.planet!;p.currentEast.fill(0);p.currentNorth.fill(0)
  for(const [i,depth] of [[shelf,1],[basin,10]]){
    const u=depth*1000*cellTerrain.area[i],d=2*u
    water.channel[i]=u;water.salt[i]=35*u;water.sst[i]=12
    water.ocean.deepWater[i]=d;water.ocean.deepHeat[i]=12*waterHeat*d;water.ocean.deepSalt[i]=35*d
    state.surfaceWater[i]=u;state.deepWater[i]=d
    state.surfaceOxygen[i]=state.deepOxygen[i]=4
  }
  state.budget.oxygenMg=4*(water.channel[shelf]+water.channel[basin]+water.ocean.deepWater[shelf]+water.ocean.deepWater[basin])
  const advance=()=>{f.day=state.day+1;return stepMarineTracers(state,world,cellTerrain,f,water)}
  return {world,state,f,shelf,basin,water,advance}
}

test('같은 바람에서 얕은 연안의 공기 교환이 빠르고 해빙은 차단하며 과포화 해수는 산소를 내놓는다',()=>{
  const {state,f,shelf,basin,advance}=setup()
  f.east[shelf]=f.east[basin]=6
  advance()
  assert.ok(state.surfaceOxygen[shelf]>state.surfaceOxygen[basin]&&state.surfaceOxygen[basin]>4)
  assert.ok(state.budget.airOxygenMg>0)
  close(state.budget.oxygenResidualMg,0,1e-7)
  const sealed=setup()
  sealed.f.east.fill(8);sealed.f.ice.fill(1);sealed.advance()
  close(sealed.state.budget.airOxygenMg,0)
  close(sealed.state.surfaceOxygen[sealed.shelf],4)
  const supersat=setup()
  supersat.state.surfaceOxygen[supersat.shelf]=18
  supersat.f.east.fill(6);supersat.f.ice[supersat.basin]=1;supersat.advance()
  assert.ok(supersat.state.budget.airOxygenMg<0)
})

test('하천 질산염이 해류 방향으로 옮겨가고, 유입·경계·두 층 재고를 3년간 보존한다',()=>{
  const {state,f,shelf,basin,advance,water}=setup()
  const dry=setup()
  f.flow[shelf]=8;dry.f.flow[dry.shelf]=8
  f.planet!.currentEast[shelf]=.3
  advance();dry.advance()
  assert.ok(state.surfaceNitrate[basin]>0&&state.deepNitrate[shelf]>0)
  close(dry.state.surfaceNitrate[dry.basin],0)
  close(state.budget.riverNitrateUmol,120)
  close(state.budget.nitrateResidualUmol,0)
  for(let day=2;day<=1080;day++){
    f.east[shelf]=4+3*Math.sin(day/25);f.flow[shelf]=1+Math.sin(day/17)
    water.sst[shelf]=11+8*Math.cos(day/57);advance()
    for(const i of [shelf,basin]){
      assert.ok(state.surfaceNitrate[i]>=0&&state.deepNitrate[i]>=0)
      assert.ok(state.surfaceOxygen[i]>=0&&state.deepOxygen[i]>=0)
    }
    close(state.budget.nitrateResidualUmol,0,1e-7)
    close(state.budget.oxygenResidualMg,0,1e-7)
  }
  water.thermal!.coast.marine[shelf]=0
  advance()
  assert.ok(Number.isNaN(state.surfaceNitrate[shelf])&&Number.isNaN(state.deepOxygen[shelf]))
  assert.ok(state.budget.boundaryNitrateUmol<0)
  close(state.budget.nitrateResidualUmol,0,1e-7)
  water.thermal!.coast.marine[shelf]=1
  water.ocean!.deepWater[shelf]=0
  f.flow[shelf]=0;advance()
  assert.ok(Number.isFinite(state.surfaceOxygen[shelf]))
  assert.equal(state.surfaceNitrate[shelf],0)
  assert.ok(Number.isNaN(state.deepNitrate[shelf]))
  water.ocean!.deepWater[shelf]=water.channel[shelf]/2
  water.ocean!.deepHeat[shelf]=13*waterHeat*water.ocean!.deepWater[shelf]
  water.ocean!.deepSalt[shelf]=35*water.ocean!.deepWater[shelf]
  advance()
  assert.ok(Number.isFinite(state.deepOxygen[shelf])&&Number.isFinite(state.deepNitrate[shelf]))
  close(state.budget.nitrateResidualUmol,0,1e-7)
  close(state.budget.oxygenResidualMg,0,1e-7)
})

test('실제 PB9 수온·염분·하천 유입을 쓰며 관측 생략에도 기본 물리 재생을 보존한다',()=>{
  const run=new PlanetModel(atlas),control=new PlanetModel(atlas),state=makeMarineTracers(atlas,run.terrain)
  for(let k=1;k<=3;k++){
    const f=run.step(false)
    assert.throws(()=>stepMarineTracers(state,atlas,run.terrain,f),/물기둥/)
    stepMarineTracers(state,atlas,run.terrain,f,run.state)
    assert.throws(()=>stepMarineTracers(state,atlas,run.terrain,f,run.state),/순차/)
    assert.ok(state.budget.riverNitrateUmol>0)
    close(state.budget.oxygenResidualMg,0,state.budget.oxygenMg*1e-12)
    close(state.budget.nitrateResidualUmol,0,state.budget.nitrateUmol*1e-10)
    control.step(false)
  }
  assert.deepEqual(run.state,control.state)
  const detailed=new PlanetModel(atlas),seen=makeMarineTracers(atlas,detailed.terrain)
  stepMarineTracers(seen,atlas,detailed.terrain,detailed.step(true))
  assert.ok(Number.isFinite(seen.budget.oxygenMg)&&seen.budget.riverNitrateUmol>0)
})
