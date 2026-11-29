import test from 'node:test'
import assert from 'node:assert/strict'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { regionPatch } from '../src/core/region.ts'
import { surfaceExposure } from '../src/core/geologic-history.ts'
import { materialGrain } from '../src/ui/material-grain.ts'
import { contactFraction,rockTile,surfaceCover } from '../src/ui/rock-surface.ts'
import { facetLight } from '../src/ui/land-water-light.ts'

test('같은 암석도 표토가 두꺼우면 덮이고 기슭에는 암설이 남으며 급한 면에서 더 드러난다',()=>{
  const thin=surfaceExposure(.04)
  const steep=surfaceCover(thin,.75,0,.45,.53),flat=surfaceCover(thin,.05,0,.45,.53)
  const foot=surfaceCover(thin,.05,.9,.45,.53),deep=surfaceCover(surfaceExposure(.9),.75,0,.45,.53)
  assert(steep.rock>flat.rock&&flat.rock>foot.rock&&steep.rock>deep.rock)
  assert(foot.debris>flat.debris&&flat.debris===0)
  for(const i of [steep,flat,foot,deep])assert(i.rock>=0&&i.debris>=0&&i.rock+i.debris<=1)
})

test('확대한 암상 경계는 좁아지고 격자 중심과 양옆 암체의 순서는 보존된다',()=>{
  for(const bend of [-.8,0,.8]){
    let prev=0
    for(let k=0;k<=100;k++){
      const weight=contactFraction(k/100,bend,1)
      assert(weight>=prev&&weight<=1);prev=weight
    }
    assert.equal(contactFraction(0,bend,1),0);assert.equal(contactFraction(1,bend,1),1)
  }
  assert(contactFraction(.3,0,1)<contactFraction(.3,0,0))
  assert(contactFraction(.7,0,1)>contactFraction(.7,0,0))
  assert(Math.abs(facetLight(0,55,0,1,.8))<=6)
  assert(facetLight(.5,-55,.6,1,.6)>facetLight(-.5,55,.6,1,.6))
})

test('일곱 암면은 세계 좌표에 고정되고 아주 먼 배율에서는 층과 절리의 노멀이 사라진다',()=>{
  const a=continentalAtlas({...EARTH_PLANET,width:64,height:32}),geo=a.geology!
  const id=a.water.findIndex((v,i)=>!v&&a.coast[i]>=2),d=128
  assert(id>=0)
  const left=(id%a.width)*d+44,top=Math.floor(id/a.width)*d+50
  function tile(left:number,width:number,d:number){
    const patch=regionPatch(a,left,top,width,10,false,d,true)
    const grain=materialGrain(a,patch,left,top,width,10,d)
    return rockTile(a,patch,grain)
  }
  const marks=new Set<string>()
  geo.coverDepthM.fill(.025)
  for(let type=0;type<7;type++){
    geo.lithology.fill(type)
    const all=tile(left,24,d),part=tile(left+12,12,d)
    assert(all.bare.some(v=>v>0));marks.add(all.normal.join())
    for(let y=0;y<10;y++)for(let x=0;x<12;x++){
      const j=y*12+x,k=y*24+12+x
      for(let c=0;c<4;c++)assert.equal(all.color[4*k+c],part.color[4*j+c])
      for(let c=0;c<2;c++)assert.equal(all.normal[2*k+c],part.normal[2*j+c])
    }
  }
  assert.equal(marks.size,7)
  const patch=regionPatch(a,left>>4,top>>4,24,10,false,8,true)
  const grain=materialGrain(a,patch,left>>4,top>>4,24,10,8)
  const coarse=rockTile(a,patch,grain)
  assert(coarse.bare.some(v=>v>0));assert(coarse.normal.every(v=>v===0))
})
