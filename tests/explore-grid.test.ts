import assert from 'node:assert/strict'
import test from 'node:test'
import {fieldCoordinate} from '../src/core/field-camera.ts'
import {surfaceRay} from '../src/engine/camera-motion.ts'
import {CAPTURE_TILE_CAPACITY,CAPTURE_VIEW,fitsFieldMips,sphericalViewTiles,terrainEdges,terrainLookahead,viewTiles} from '../src/engine/explore-view.ts'
import {longitudeScale} from '../src/engine/globe-frame.ts'
import {
  WORLD_HEIGHT,WORLD_WIDTH,TILE,LAST_REGION,VIEW_WIDTH,VIEW_HEIGHT,
  BAKED_REGION,GLOBAL_REGION,REGION_AGE_ORIGIN,REGION_COLUMNS,REGION_COUNT,REGION_ROWS,
  regionAtlasOrigin,regionCovered,regionKeys,regionSide,
  tileKey,visibleTiles,surfacePoint,rowsInTile,density,jobId,type Camera,
} from '../src/engine/grid.ts'

test('탐사 조각의 사분트리와 경도 감김이 세계 단위에서 일치한다',()=>{
  const fine=tileKey('솔바람',0,-1,12)
  const parent=tileKey('솔바람',1,Math.floor(fine.x/2),Math.floor(fine.y/2))
  assert.equal((fine.x+1)*TILE,WORLD_WIDTH)
  assert.equal((parent.x+1)*2*TILE,WORLD_WIDTH)
  assert.equal(parent.y,6)
  assert.equal(density(fine.level),1024)
  assert.equal(density(LAST_REGION),1)
  assert.equal(rowsInTile(LAST_REGION,0),128)
  assert.equal(rowsInTile(LAST_REGION,1),0)
  assert.notEqual(jobId({kind:'tile',key:fine}),jobId({kind:'tile',key:parent}))
})

test('행성 굽기는 카메라가 있는 L4 조각부터 정준 영역 2,048개를 한 번씩 예약한다',()=>{
  const camera={x:WORLD_WIDTH-1,y:-1,level:11}
  const keys=regionKeys('솔바람',camera)
  assert.equal(keys.length,2048)
  assert.equal(new Set(keys.map(key=>jobId({kind:'tile',key}))).size,REGION_COUNT)
  assert.deepEqual([keys[0].x,keys[0].y],[31,0])
  assert.equal(jobId({kind:'tile',key:keys[0]}),jobId({kind:'tile',key:keys[0],region:'coarse'}))
  assert.ok(keys.every(key=>key.level===BAKED_REGION&&key.y>=0&&key.y<REGION_ROWS))
})

test('전역 축소 단계와 도착 시각은 행성 텍스처에서 겹치지 않는다',()=>{
  const ranges=Array.from({length:LAST_REGION-GLOBAL_REGION+1},(_,index)=>{
    const level=GLOBAL_REGION+index,size=regionSide(level)
    return {...regionAtlasOrigin(level),width:size*REGION_COLUMNS,height:size*REGION_ROWS}
  })
  ranges.push({...REGION_AGE_ORIGIN,width:REGION_COLUMNS,height:REGION_ROWS})
  for(const [i,a] of ranges.entries())for(const b of ranges.slice(i+1)){
    assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y)
  }
})

test('배경 굽기의 화면 커버리지는 경도·극을 넘는 조각 배치와 일치한다',()=>{
  for(const level of [4,7,8.5,10.5]){
    const camera={x:WORLD_WIDTH-3,y:WORLD_HEIGHT-10,level}
    const visible=visibleTiles('솔바람',BAKED_REGION,camera)
    const ready=new Uint8Array(REGION_COUNT)
    for(const {key:{x,y}} of visible)ready[y*REGION_COLUMNS+x]=1
    assert.equal(regionCovered(camera,ready),true)
    const {key:{x,y}}=visible.at(-1)!
    ready[y*REGION_COLUMNS+x]=0
    assert.equal(regionCovered(camera,ready),false)
  }
})

test('탐사 화면을 구성하는 조각은 극·경도 경계의 기존 근경 좌표를 한 번씩 덮는다',()=>{
  const cameras:Camera[]=[
    {x:0,y:0,level:0},
    {x:WORLD_WIDTH-20,y:WORLD_HEIGHT-20,level:0},
    {x:5,y:WORLD_HEIGHT+20,level:0},
    {x:17,y:-27,level:0},
  ]
  for(const camera of cameras){
    const patches=visibleTiles('솔바람',0,camera)
    for(let y=0;y<VIEW_HEIGHT;y+=7)for(let x=0;x<VIEW_WIDTH;x+=7){
      const found=patches.filter(({rect:r})=>x+.5>=r.left&&x+.5<r.left+r.width&&y+.5>=r.top&&y+.5<r.top+r.height)
      assert.equal(found.length,1)
      const {key,rect,flip,rows}=found[0]
      const v=Math.floor(y+.5-rect.top)
      const expected=fieldCoordinate(camera.x+x-VIEW_WIDTH/2,camera.y+y-VIEW_HEIGHT/2,WORLD_WIDTH,WORLD_HEIGHT)
      assert.deepEqual({x:key.x*TILE+Math.floor(x+.5-rect.left),y:key.y*TILE+(flip?rows-1-v:v),flip},expected)
      assert.deepEqual(surfacePoint(camera.x+x-VIEW_WIDTH/2,camera.y+y-VIEW_HEIGHT/2),expected)
    }
  }
})

test('촬영 캐시는 가로 시야가 넓으면 L2 근경 축소본 대신 지역 조각을 담는다',()=>{
  const cases=[
    {x:86476,y:27148,level:2.974228930898491},
    {x:1024,y:0,level:2.999999},
    {x:86476,y:27148,level:2.5},
    {x:86476,y:WORLD_HEIGHT/2,level:2.999999},
  ]
  for(const [index,camera] of cases.entries()){
    const horizontal=longitudeScale(camera)
    const fits=fitsFieldMips(camera,CAPTURE_VIEW,CAPTURE_TILE_CAPACITY)
    assert.equal(fits,index>=2)
    const required=[fits?0:2,3].map(level=>new Set(viewTiles('솔바람',level,camera,horizontal,CAPTURE_VIEW)
      .map(({key})=>jobId({kind:'tile',key}))).size)
    assert.ok(required[0]+required[1]<=CAPTURE_TILE_CAPACITY)
  }
})

test('이동 예측은 속도와 방향을 따르고 경도를 넘는 조각도 정준화한다',()=>{
  const camera={x:WORLD_WIDTH-100,y:27000,level:0}
  const slow=terrainLookahead(camera,96,0),fast=terrainLookahead(camera,384,0)
  assert.equal(terrainLookahead(camera,0,0).length,0)
  assert.ok(fast.at(-1)!.camera.x-camera.x>3*(slow.at(-1)!.camera.x-camera.x))
  assert.ok(visibleTiles('솔바람',0,fast[1].camera).some(({key})=>key.x===0))
  assert.ok(terrainLookahead(camera,-96,96).every(({camera:p})=>p.x<camera.x&&p.y>camera.y))
})

test('조각 경계는 보이는 이웃의 도착 비중을 사용하고 화면 밖은 가리지 않는다',()=>{
  const a={rect:{left:-60,top:-12,width:256,height:256},opacity:1}
  const b={rect:{left:196,top:-12,width:256,height:256},opacity:.4}
  const view={width:320,height:232}
  assert.deepEqual(terrainEdges(a,[a],view),[1,1,0,1])
  assert.deepEqual(terrainEdges(a,[a,b],view),[1,1,.4,1])
  assert.deepEqual(terrainEdges(b,[a,b],view),[1,1,1,1])
})

test('구면과 전환 구간의 시야에 드는 조각은 극과 날짜변경선을 지나도 한 번씩 예약된다',()=>{
  const size=TILE*2**BAKED_REGION
  for(const view of [{width:VIEW_WIDTH,height:VIEW_HEIGHT},CAPTURE_VIEW]){
    for(const y of [0,128,14336,27148,WORLD_HEIGHT/2,WORLD_HEIGHT,WORLD_HEIGHT+128,2*WORLD_HEIGHT-128]){
      for(const level of [4.01,4.25,4.49,4.5,5,6,6.99,7]){
        const camera={x:WORLD_WIDTH-24,y,level}
        const tiles=sphericalViewTiles('솔바람',BAKED_REGION,camera,view)
        const keys=new Set(tiles.map(({key})=>key.y*REGION_COLUMNS+key.x))
        assert.equal(keys.size,tiles.length)
        for(let v=-view.height/2;v<=view.height/2;v+=view.height/12){
          for(let u=-view.width/2;u<=view.width/2;u+=view.width/12){
            const ray=surfaceRay(camera,{x:u,y:v},view.height)!
            const col=Math.floor(((ray.lon/(2*Math.PI)+.5)*WORLD_WIDTH)/size)%REGION_COLUMNS
            const row=Math.min(REGION_ROWS-1,Math.floor(((.5-ray.lat/Math.PI)*WORLD_HEIGHT)/size))
            assert.ok(keys.has(row*REGION_COLUMNS+col),JSON.stringify({view,y,level,u,v,col,row}))
          }
        }
      }
    }
  }
})
