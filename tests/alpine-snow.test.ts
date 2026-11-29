import test from 'node:test'
import assert from 'node:assert/strict'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { PlanetArchive } from '../src/core/planet-replay.ts'
import { addAlpinePrecipitation,depositWindSnow,finishAlpineYear,meltAlpineSnow,observeAlpineSnow,removeWindSnow,resetAlpineCell } from '../src/core/alpine-snow.ts'

const settings={...EARTH_PLANET,terrainVersion:10 as const,width:32,height:16,seed:'솔바람'}
const near=(x:number,y:number,tolerance=1e-9)=>assert(Math.abs(x-y)<tolerance,`${x} / ${y}`)

test('한 칸의 눈과 비가 고도별로 갈리고 직사광은 적도향 사면의 눈을 더 녹인다',()=>{
  const atlas=continentalAtlas(settings),model=new PlanetModel(atlas),snow=model.state.alpine!
  const cell=snow.offsetM.indexOf(Math.max(...snow.offsetM)),k=4*cell
  assert(snow.offsetM[cell]>400)
  resetAlpineCell(snow,cell,0)
  near(addAlpinePrecipitation(snow,cell,10,1),5)
  assert.deepEqual(snow.mass.slice(k,k+4),Float64Array.of(0,0,10,10))
  const before=snow.mass.slice(k,k+4)
  const melted=meltAlpineSnow(snow,cell,2,1.5,700)
  assert(melted>0)
  near(snow.mass.slice(k,k+4).reduce((s,x,b)=>s+before[b]-x,0)/4,melted)
  assert(snow.mass[k+2]<snow.mass[k+3])
  near(snow.temperatureOffset.slice(k,k+4).reduce((s,x)=>s+x,0),0)
})

test('다년설은 각 반구의 온난기를 지나 이전 해의 눈이 실제로 남은 구획에만 기록한다',()=>{
  const atlas=continentalAtlas(settings),model=new PlanetModel(atlas),snow=model.state.alpine!
  const cell=atlas.water.findIndex((v,i)=>!atlas.marine[i]&&v!==2),k=4*cell
  for(const sign of [1,-1]){
    resetAlpineCell(snow,cell,0)
    const first=sign>0?180:360
    addAlpinePrecipitation(snow,cell,20,-15)
    finishAlpineYear(snow,cell,first,sign,20)
    assert.equal(snow.years[k],0)
    for(let year=1;year<=3;year++){
      finishAlpineYear(snow,cell,first+360*year-180,sign,20+3*(year-1))
      near(snow.years[k],year-1)
      addAlpinePrecipitation(snow,cell,3,-15)
      finishAlpineYear(snow,cell,first+360*year,sign,20+3*year)
      assert.equal(snow.years[k],year)
      assert.equal(snow.lastMinimumDay[cell],first+360*year-180)
      assert.equal(snow.lastMaximumDay[cell],first+360*year)
    }
    const observed=observeAlpineSnow(snow,atlas.marine,atlas.water)
    assert.equal(observed.years[cell],3);near(observed.oldMm[cell],26)
    near(removeWindSnow(snow,cell,1),0)
    addAlpinePrecipitation(snow,cell,3,-15)
    near(removeWindSnow(snow,cell,1),3)
    depositWindSnow(snow,cell,3,8)
    const afterDrift=snow.mass.slice(k,k+4)
    near(afterDrift.reduce((s,x)=>s+x,0)/4,32)
    assert(afterDrift[1]>=afterDrift[0])
    meltAlpineSnow(snow,cell,30,1.5,0)
    assert.equal(snow.years[k],0);near(snow.old[k],0)
    addAlpinePrecipitation(snow,cell,50,-10)
    finishAlpineYear(snow,cell,first+360*4,sign,50)
    assert.equal(snow.years[k],0)
  }
})

test('되먹임을 켠 PB10 강설과 융설의 물·열 수지와 45일 재생 시점의 구획별 이력',()=>{
  const atlas=continentalAtlas(settings),archive=new PlanetArchive(atlas,'floodplain-v1')
  const through=(day:number)=>{
    let frame=archive.start(day)
    while(!frame||frame.day!==day){
      frame=archive.advance(archive.model.state.day+1===day)
      assert(Math.abs(frame.budget.waterResidual)<1e-6)
      assert(frame.planet!.energy!.localResidual<1e-7)
      const model=archive.model,s=model.state.alpine!
      for(let i=0;i<atlas.water.length;i++){
        let mean=0
        for(let b=0;b<4;b++){
          const k=4*i+b
          mean+=.25*s.mass[k]
          assert(s.old[k]<=s.previous[k]+1e-9&&s.previous[k]<=s.mass[k]+1e-9)
        }
        near(mean,model.state.snow[i]/model.terrain.area[i],1e-7)
      }
    }
    return structuredClone({snow:frame.planet!.alpineSnow,flow:frame.flow,melt:frame.melt})
  }
  const first=through(47);through(50);assert.deepEqual(through(47),first)
  const previous=new PlanetModel(continentalAtlas({...settings,terrainVersion:9})).step(true)
  assert.equal(previous.planet!.alpineSnow,undefined)
})
