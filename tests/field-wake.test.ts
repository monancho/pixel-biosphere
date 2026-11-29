import assert from 'node:assert/strict'
import {test} from 'node:test'
import {ALPINE_PLANET} from '../src/core/balance.ts'
import {continentalAtlas} from '../src/core/continental.ts'
import {fieldWorld,woodlandReach} from '../src/core/field-world.ts'
import {makeFieldGround} from '../src/ui/field-ground.ts'
import {groundWindowCache} from '../src/ui/field-ground-cache.ts'
import {rockWakeStrength,stampRockWake,wakeRipple,type RockWakeSource} from '../src/ui/field-wake.ts'
import type {FieldSite} from '../src/ui/field-types.ts'

const atlas=continentalAtlas({...ALPINE_PLANET,width:96,height:48})
const world=fieldWorld(atlas),home=woodlandReach(atlas)
const site=world.windowAt(home.x,home.y,96,96)
const rock:RockWakeSource={x:150,y:150,width:18,height:9,relief:.23,depth:.25,flowX:1,flowY:0,energy:.56,phase:.3}
const point=world.sample(home.x,home.y)
function channel(rock:RockWakeSource):FieldSite{
  return {...site,sample:()=>({...point,water:'stream',depth:rock.depth,flowX:rock.flowX,flowY:rock.flowY,flowEnergy:rock.energy})}
}
function raster(source:RockWakeSource,s:FieldSite){
  const map={wakeWeight:new Float32Array(96*96),wakePhase:new Float32Array(96*96)}
  stampRockWake(s,source,48,48,map,96,96)
  return map
}

test('물살은 수면에 가까운 돌의 두 어깨에서 하류로 진행하며 유속·남은 수심에 따라 사라진다',()=>{
  const right=raster(rock,channel(rock))
  const reversed={...rock,flowX:-1},left=raster(reversed,channel(reversed))
  let north=0,south=0,moved=0
  for(let y=0;y<96;y++)for(let x=0;x<96;x++){
    const i=y*96+x,w=right.wakeWeight[i]
    if(x<48)assert.equal(w,0)
    if(x>48)assert.equal(left.wakeWeight[i],0)
    if(!w)continue
    if(y<48)north++
    if(y>48)south++
    if(wakeRipple(w,right.wakePhase[i],0)!==wakeRipple(w,right.wakePhase[i],.4))moved++
  }
  assert(north>5&&south>5&&moved>20)
  const reversal=raster({...rock,flowX:0,flowY:1},channel({...rock,flowX:0,flowY:1}))
  assert(reversal.wakeWeight.some(v=>v>0));assert(reversal.wakeWeight.subarray(0,96*48).every(v=>v===0))
  const weaker=rockWakeStrength({...rock,depth:.36})
  assert(weaker>0&&weaker<rockWakeStrength(rock))
  for(const r of [{...rock,energy:0},{...rock,flowX:0},{...rock,depth:0},{...rock,depth:.8}]){
    assert.equal(rockWakeStrength(r),0)
  }
  const sea:FieldSite={...site,sample:()=>({...point,water:'sea',depth:.24})}
  assert(raster(rock,sea).wakeWeight.every(v=>v===0))
})

test('화면 밖에 중심이 있는 돌의 물살도 세계 타일·경도 이음매·재방문에서 같은 세기와 위상을 갖는다',()=>{
  const template=channel({...rock,depth:.085})
  const make=(x:number,y:number):FieldSite=>({...template,originX:x,originY:y})
  const cached=groundWindowCache()
  let wakes=0,offTile=0
  for(const x of [79,world.width-47]){
    const start=make(x,95),w=158,h=75
    const raw=makeFieldGround(start,w,h),composed=cached(start,w,h)
    const returned=cached(start,w,h)
    for(const key of ['wakeWeight','wakePhase'] as const){
      assert.deepEqual(composed[key],raw[key]);assert.deepEqual(returned[key],raw[key])
    }
    for(let i=0;i<w*h;i++)if(composed.wakeWeight[i]>0){
      assert(composed.depth[i]>0);wakes++
    }
    for(const source of raw.wakeSources.values()){
      const local=(source.x-start.originX+world.width)%world.width
      if(local>=w || source.y<start.originY || source.y>=start.originY+h)offTile++
    }
  }
  assert(wakes>0);assert(offTile>0)
})
