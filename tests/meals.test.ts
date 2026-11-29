import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULTS } from '../src/core/balance.ts'
import { advance, createWorld } from '../src/core/engine.ts'
import { stepFauna } from '../src/core/fauna.ts'
import { ReplayArchive } from '../src/core/replay.ts'
import { decodeSnapshot, encodeSnapshot } from '../src/core/snapshot.ts'
import { framePublisher, restoreFrame } from '../src/frame.ts'
import { individual, meadow } from './ecology.fixture.ts'

test('이음새 건너 먹이를 잡고 제자리 사체도 먹은 개체는 두 장소를 구분하며 다음 날 기록을 비운다',()=>{
  const w=meadow(32,16),here=256,prey=286
  w.tick=1;w.land.water.fill(1);w.land.water[here]=0;w.land.water[prey]=0
  const fox=individual(w,3,here,{energy:30})
  individual(w,0,prey)
  w.carcasses[here]=6
  stepFauna(w,()=>0)
  assert.equal(fox.cell,here)
  assert.deepEqual(w.meals,[{id:fox.id,hunt:[0,prey],carrion:true}])
  w.carcasses.fill(0);w.tick++
  stepFauna(w,()=>0)
  assert.deepEqual(w.meals,[])
})

test('관측 시작 뒤 실제 얻은 양이 양수일 때만 사체 섭취를 기록한다',()=>{
  const w=meadow(32,16),here=256
  w.mealsAfter=1;w.land.water.fill(1);w.land.water[here]=0;w.carcasses[here]=12
  const wolf=individual(w,4,here)
  w.tick=1;stepFauna(w,()=>0);assert.deepEqual(w.meals,[])
  w.tick=2;stepFauna(w,()=>0);assert.deepEqual(w.meals,[{id:wolf.id,carrion:true}])
  w.tick=3;wolf.energy=120;stepFauna(w,()=>0);assert.deepEqual(w.meals,[])
  w.tick=4;wolf.energy=60;w.carcasses[here]=0;stepFauna(w,()=>0);assert.deepEqual(w.meals,[])
  w.tick=5;w.carcasses[here]=2**-90;stepFauna(w,()=>0);assert.deepEqual(w.meals,[])
})

test('식사 증거의 종·먹이·위치·거리·날짜와 관측 경계를 검증한다',()=>{
  const w=createWorld({...DEFAULTS,width:32,height:16}),cell=256
  w.tick=2;w.animals=[]
  const fox=individual(w,3,cell,{action:'sleep'})
  individual(w,5,cell)
  const meal={id:fox.id,hunt:[0,286] as [number,number],carrion:true as const}
  w.meals.push(meal)
  const file=JSON.parse(encodeSnapshot(w))
  const load=()=>decodeSnapshot(JSON.stringify(file))
  const a=file.state.animals[0]
  assert.deepEqual(load().meals,[meal])
  for(const invalid of [{},{carrion:false},{carrion:1},{hunt:[0]},{hunt:[0,286,1]},{hunt:[1,286]},{hunt:[0,-1]},{hunt:[0,259]},{hunt:[0,512]},{hunt:[0,cell],carrion:true},{unknown:true},{id:-1,carrion:true}]){
    file.state.meals=[{id:fox.id,...invalid}];assert.throws(load)
  }
  for(const value of [null,[null],[meal,meal]]){file.state.meals=value;assert.throws(load)}
  file.state.meals=[meal];a.species=2;assert.throws(load);a.species=4
  a.action='walk';assert.throws(load);a.action='eat'
  a.age=0;assert.throws(load);a.age=1;a.energy=0;assert.throws(load);a.energy=60
  for(const boundary of [null,-1,1.5,2,9]){file.state.mealsAfter=boundary;assert.throws(load)}
  delete file.state.mealsAfter;assert.throws(load)
  delete file.state.meals;assert.equal(load().mealsAfter,2)
})

test('이전 파일의 원점·과거 조회·분기 직후 같은 날 프레임과 분기 파일 재현을 구분한다',()=>{
  const w=createWorld({...DEFAULTS,width:64,height:32},0,0,60);advance(w,60)
  const old=encodeSnapshot(w);assert.ok(!Object.hasOwn(JSON.parse(old).state,'mealsAfter'))
  const original=decodeSnapshot(old),archive=new ReplayArchive(original,{origin:'import'})
  const past=archive.fromSeed();advance(past,45)
  assert.deepEqual(past.meals,[])
  const proof=structuredClone(past);advance(proof,15);assert.equal(encodeSnapshot(proof),old)
  const pastFile=encodeSnapshot(past),restored=decodeSnapshot(pastFile)
  assert.equal(restored.mealsAfter,60)
  const branch=new ReplayArchive(restored,{origin:'import'})
  const make=framePublisher(),frame={world:restored,paused:true,speed:1,oldestTick:0,latestTick:45,timelapse:false,restoring:false}
  const preview=restoreFrame(null,structuredClone(make(frame)))
  restored.singleExtinctionThrough=branch.fork(45);restored.mealsAfter=branch.mealsAfter
  const fresh=restoreFrame(preview,structuredClone(make({...frame,paused:false})))
  assert.equal(fresh.world.mealsAfter,45);assert.equal(preview.world.mealsAfter,60)
  assert.equal(branch.baseAt(45).mealsAfter,45)
  advance(restored,15)
  const branchFile=encodeSnapshot(restored)
  const replay=new ReplayArchive(decodeSnapshot(branchFile),{origin:'import'}).fromSeed()
  advance(replay,60);assert.equal(encodeSnapshot(replay),branchFile)
})
