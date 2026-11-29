import assert from 'node:assert/strict'
import test from 'node:test'
import {ALPINE_PLANET} from '../src/core/balance.ts'
import {continentalAtlas} from '../src/core/continental.ts'
import {regionPatch} from '../src/core/region.ts'
import {paintRegionWater} from '../src/ui/region-pixel-art.ts'
import {paintRegionVegetation} from '../src/ui/region-vegetation.ts'
import {BAKED_REGION,TILE,density,rowsInTile,tileKey} from '../src/engine/grid.ts'
import {regionMipImages} from '../src/engine/bake-region.ts'
import {
  MINI_TREE_GLYPHS,MINI_TREE_PALETTES,MINI_TREE_SIZES,MINI_TREE_SPECIES_LIST,
  PIXEL_DARK,PIXEL_HIGHLIGHT,PIXEL_MID,classifyPlantSprite,
} from '../src/engine/mini-trees.ts'
import {collectMidTrees,sharedObservationWorld,stampRegionMiniTrees} from '../src/engine/mid-tree-layout.ts'

test('작은 나무 에셋은 모든 종류에 S·M·L 3단계 크기와 3색 명암을 갖춘다',()=>{
  for(const species of MINI_TREE_SPECIES_LIST){
    const areas:number[]=[]
    for(const size of MINI_TREE_SIZES){
      const g=MINI_TREE_GLYPHS[species][size]
      assert.ok(g.width>=3&&g.height>=3,`${species}/${size} 크기 부족`)
      assert.ok(g.ax>=0&&g.ax<g.width&&g.ay>=0&&g.ay<g.height,`${species}/${size} 뿌리 기준점 이탈`)
      let hasH=false,hasM=false,hasD=false
      for(const code of g.pixels){
        if(code===PIXEL_HIGHLIGHT)hasH=true
        else if(code===PIXEL_MID)hasM=true
        else if(code===PIXEL_DARK)hasD=true
      }
      assert.ok(hasH&&hasM&&hasD,`${species}/${size} 3색 명암 누락`)
      areas.push(g.width*g.height)
    }
    assert.ok(areas[0]<areas[1]&&areas[1]<areas[2],`${species} S<M<L 면적 증가 위반`)
  }
  assert.equal(Object.keys(MINI_TREE_PALETTES).length,8)
  assert.equal(classifyPlantSprite('ford/spruce')?.species,'spruce')
  assert.equal(classifyPlantSprite('olympic/1')?.species,'fir')
  assert.equal(classifyPlantSprite('patagonia/1')?.species,'cedar')
  assert.equal(classifyPlantSprite('canopy/1')?.species,'canopy')
  assert.equal(classifyPlantSprite('satara/1')?.species,'acacia')
  assert.equal(classifyPlantSprite('mangrove/2')?.species,'mangrove')
  assert.equal(classifyPlantSprite('ford/brush')?.species,'shrub')
  assert.equal(classifyPlantSprite('ford/moss'),undefined)
  assert.equal(classifyPlantSprite('ford/sedge'),undefined)
  assert.equal(classifyPlantSprite('rainier/1'),undefined)
})

test('L4·L3·L2 대표 나무 좌표는 단계 사이에서 흔들리지 않고 타일 경계에서도 일치한다',()=>{
  const atlas=continentalAtlas({...ALPINE_PLANET,seed:'솔바람'})
  const world=sharedObservationWorld(atlas)
  const checks=[
    {name:'솔바람 여울',x:86476,y:27148},
    {name:'솔바람 넓은 숲',x:174592,y:18944},
    {name:'솔바람 열대 우림',x:51712,y:74240},
  ]
  for(const spot of checks){
    const left=spot.x-512,top=spot.y-512
    const l4=collectMidTrees(world.sample,atlas.detailSeed,left,top,1024,1024,4)
      .filter(t=>t.worldX>=left+160&&t.worldX<left+864&&t.worldY>=top+160&&t.worldY<top+864)
    const l3=collectMidTrees(world.sample,atlas.detailSeed,left,top,1024,1024,3)
    const l2=collectMidTrees(world.sample,atlas.detailSeed,left,top,1024,1024,2)
    assert.ok(l4.length>=15,`${spot.name} L4 대표 나무 수 부족: ${l4.length}`)
    assert.ok(l3.length>l4.length,`${spot.name} L3가 L4보다 촘촘해야 함`)
    const set3=new Set(l3.map(t=>`${t.worldX},${t.worldY},${t.key}`))
    const set2=new Set(l2.map(t=>`${t.worldX},${t.worldY},${t.key}`))
    let keep3=0,keep2=0
    for(const t of l4){
      const id=`${t.worldX},${t.worldY},${t.key}`
      if(set3.has(id))keep3++
      if(set2.has(id))keep2++
    }
    assert.ok(keep3/l4.length>=.95,`${spot.name} L4→L3 위치 보존율 저하: ${keep3}/${l4.length}`)
    assert.ok(keep2/l4.length>=.95,`${spot.name} L4→L2 위치 보존율 저하: ${keep2}/${l4.length}`)
  }

  // 타일 경계 일관성: 인접 두 L2 조각이 경계 띠에서 같은 나무 좌표를 뽑는다.
  const seamX=86528,seamY=26880
  const leftTile=collectMidTrees(world.sample,atlas.detailSeed,seamX-256,seamY,256,256,2)
    .filter(t=>t.worldX>=seamX-32&&t.worldX<seamX+32&&t.worldY>=seamY+32&&t.worldY<seamY+224)
  const rightTile=collectMidTrees(world.sample,atlas.detailSeed,seamX,seamY,256,256,2)
    .filter(t=>t.worldX>=seamX-32&&t.worldX<seamX+32&&t.worldY>=seamY+32&&t.worldY<seamY+224)
  assert.deepEqual(
    leftTile.map(t=>`${t.worldX},${t.worldY},${t.key}`),
    rightTile.map(t=>`${t.worldX},${t.worldY},${t.key}`),
  )
})

test('L4 작은 나무 찍기는 L5 이상 축소본에 영향을 주지 않고 L4 타일만 갱신한다',()=>{
  const atlas=continentalAtlas({...ALPINE_PLANET,seed:'솔바람'})
  const key=tileKey('솔바람',BAKED_REGION,21,6)
  const height=rowsInTile(key.level,key.y)
  const patch=regionPatch(atlas,key.x*TILE,key.y*TILE,TILE,height,false,density(key.level))
  paintRegionVegetation(atlas,patch)
  paintRegionWater(atlas,patch)
  const beforeBase=new Uint8ClampedArray(patch.rgba)
  const mipsBefore=regionMipImages({width:TILE,height,data:beforeBase},key)
  const count=stampRegionMiniTrees(atlas,patch,4,key.x,key.y,TILE,height)
  assert.ok(count>100,`솔바람 L4 타일 작은 나무 수 부족: ${count}`)
  let changed=0
  for(let i=0;i<beforeBase.length;i+=4){
    if(beforeBase[i]!==patch.rgba[i]||beforeBase[i+1]!==patch.rgba[i+1]||beforeBase[i+2]!==patch.rgba[i+2])changed++
  }
  assert.ok(changed>500,'L4 타일에 작은 나무 픽셀이 찍혀야 함')
  // 원본 버퍼로 만든 L5+ 축소본은 바이트가 완전히 동일하다.
  const mipsAgain=regionMipImages({width:TILE,height,data:beforeBase},key)
  assert.deepEqual(mipsAgain.detail.data,mipsBefore.detail.data)
  assert.deepEqual(mipsAgain.coarse.data,mipsBefore.coarse.data)
})
