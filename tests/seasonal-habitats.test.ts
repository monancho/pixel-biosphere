import test from 'node:test'
import assert from 'node:assert/strict'
import { ALPINE_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { volumeAt } from '../src/core/channel-storage.ts'
import { surfaceCover } from '../src/core/habitat-surface.ts'
import { PlanetModel } from '../src/core/planet-model.ts'
import { PlanetArchive } from '../src/core/planet-replay.ts'
import { beginHabitatDay,observeHabitatHistory,recordCoastalInterval,recordHabitatDay,seasonalHabitatAt,type HabitatHistory } from '../src/core/seasonal-habitats.ts'

const settings={...ALPINE_PLANET,width:32,height:16,seed:'솔바람'}

test('염수의 3시간 표본은 둑을 넘을 때 집계하고, 노출된 시간에는 염분 분모를 늘리지 않는다',()=>{
  const a=continentalAtlas({...settings,width:48,height:24}),model=new PlanetModel(a),frame=model.step(true),s=model.state,g=s.grains!
  const medium=surfaceCover(a).representative
  const i=a.water.findIndex((kind,i)=>medium[i]===0&&kind!==2&&a.rivers.active[i]===1&&g.curves!.slots[i]>=0)
  assert(i>=0)
  const window:HabitatHistory=[],day=beginHabitatDay(window,a.water.length,1)
  g.tidalCells=Int32Array.of(i);g.parent[i]=a.downstream[i]
  s.channel[i]=0;s.salt[i]=0;s.tidalStore[i]=volumeAt(g.curves,g.area[i],i,g.bank[i]-.02);s.tidalSalt[i]=35*s.tidalStore[i]
  recordCoastalInterval(day,a,g,s)
  assert.equal(day.wetIntervals[i],0)
  s.tidalStore[i]=volumeAt(g.curves,g.area[i],i,g.bank[i]+.02)
  for(const salinity of [10,30]){s.tidalSalt[i]=salinity*s.tidalStore[i];recordCoastalInterval(day,a,g,s)}
  s.tidalStore[i]=s.tidalSalt[i]=0
  for(let k=0;k<5;k++)recordCoastalInterval(day,a,g,s)
  recordHabitatDay(day,a,model.terrain,g,s.alpine!,i,20,8)
  frame.planet!.seasonalHabitats=observeHabitatHistory(window)
  const {coast}=seasonalHabitatAt(a,frame,i)!
  assert.equal(coast!.samples,8);assert.equal(coast!.wetHours,6);assert.equal(coast!.wetSalinity,20)
  assert(coast!.marsh!>0)
  day.wetIntervals[i]=0;day.salinitySum[i]=0
  frame.planet!.seasonalHabitats=observeHabitatHistory(window)
  const dry=seasonalHabitatAt(a,frame,i)!.coast!
  assert.equal(dry.wetSalinity,null);assert.equal(dry.marsh,0);assert.equal(dry.samples,8)
  frame.planet!.grains!.thickness.fill(0,i*3,i*3+3)
  const bare=seasonalHabitatAt(a,frame,i)!.coast!
  assert.equal(bare.marsh,null);assert.equal(bare.dune,null)
})

test('고지의 두 사면에서 무설일과 온난 무설일을 구분하고 오래된 계절을 관측창에서 제외한다',()=>{
  const a=continentalAtlas(settings),model=new PlanetModel(a),frame=model.step(true),s=model.state
  const i=a.water.findIndex((_,i)=>surfaceCover(a).representative[i]===0&&model.terrain.elevation[i]>=1300&&s.alpine!.offsetM[i]>0)
  assert(i>=0)
  const window:HabitatHistory=[],snow=s.alpine!,k=4*i+2
  for(let d=1;d<=361;d++){
    const day=beginHabitatDay(window,a.water.length,d)
    snow.mass[k]=d>90?0:5;snow.mass[k+1]=d>270?0:5
    snow.temperatureOffset[k]=0;snow.temperatureOffset[k+1]=-4
    recordHabitatDay(day,a,model.terrain,s.grains!,snow,i,40,7)
  }
  frame.planet!.seasonalHabitats=observeHabitatHistory(window)
  const result=seasonalHabitatAt(a,frame,i)!
  assert.deepEqual([result.startDay,result.endDay,result.days],[91,361,271])
  assert.deepEqual(result.alpine,{samples:271,equatorFreeDays:271,poleFreeDays:91,equator:1,pole:0})
  const sea=a.marine.indexOf(1)
  assert.equal(seasonalHabitatAt(a,frame,sea)!.alpine,null)
  assert.equal(seasonalHabitatAt(a,frame,sea)!.coast,null)
  const shore=a.water.findIndex((v,j)=>v!==2&&surfaceCover(a).representative[j]===1)
  assert(shore>=0)
  frame.planet!.seasonalHabitats.alpineDays[shore]=1
  frame.planet!.seasonalHabitats.coastDays[shore]=1
  assert.equal(seasonalHabitatAt(a,frame,shore)!.alpine,null)
  assert.equal(seasonalHabitatAt(a,frame,shore)!.coast,null)
})

test('저장시점 전후 같은 날짜의 계절 적합도를 재생하고 이전 행성과 미기록 프레임은 결측으로 둔다',()=>{
  const a=continentalAtlas(settings),archive=new PlanetArchive(a)
  const through=(day:number)=>{
    let frame=archive.start(day)
    while(!frame||frame.day!==day)frame=archive.advance(archive.model.state.day+1===day)
    return frame
  }
  const first=through(47),saved=structuredClone(first.planet!.seasonalHabitats)
  through(49)
  assert.deepEqual(first.planet!.seasonalHabitats,saved)
  assert.deepEqual(through(47).planet!.seasonalHabitats,saved)
  assert.equal(seasonalHabitatAt(a,archive.advance(false),0),null)
  const prev=continentalAtlas({...settings,terrainVersion:9})
  assert.equal(seasonalHabitatAt(prev,new PlanetModel(prev).step(true),0),null)
})
