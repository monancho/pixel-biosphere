import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ASPECT_END,MORPH_END,MORPH_START,GLOBE_CLOUD_OPACITY,cloudLayerOpacity,cloudShadowStrength,
  globeProjection,globeUniform,longitudeScale,sourceMix,SOURCE_FADE_MS,
} from '../src/engine/globe-frame.ts'
import {GLOBE_LEVEL,VIEW_HEIGHT,WORLD_HEIGHT,WORLD_WIDTH} from '../src/engine/grid.ts'

test('지구본 반지름과 지역의 픽셀 크기에 맞추고 중간 배율에서 역으로 축소되지 않는다',()=>{
  const orbit=globeProjection(GLOBE_LEVEL)
  const region=globeProjection(MORPH_END)
  assert.equal(orbit.flat,0)
  assert.ok(Math.abs(orbit.angle-1/(VIEW_HEIGHT*.46))<1e-12)
  assert.equal(region.flat,1)
  assert.equal(region.angle,2*Math.PI*2**MORPH_END/WORLD_WIDTH)
  let previous=orbit
  for(let level=GLOBE_LEVEL-.01;level>MORPH_END;level-=.01){
    const frame=globeProjection(level)
    assert.ok(frame.angle<previous.angle)
    assert.ok(level>=MORPH_START?frame.flat===0:frame.flat>previous.flat)
    previous=frame
  }
})

test('위도에 따른 가로 보정이 근경 전까지 풀리고 촬영 화면도 지구본 비율을 유지한다',()=>{
  const high={x:86476,y:14336,level:MORPH_START}
  assert.equal(longitudeScale({...high,y:WORLD_HEIGHT/2}),1)
  assert.equal(longitudeScale({...high,level:ASPECT_END}),1)
  assert.equal(longitudeScale({...high,level:0}),1)
  assert.equal(longitudeScale(high),longitudeScale({...high,level:7}))
  assert.equal(longitudeScale(high),longitudeScale({...high,level:MORPH_END}))
  assert.ok(longitudeScale(high)>longitudeScale({...high,level:3}))
  assert.equal(longitudeScale({...high,y:0}),5)
  assert.ok(Math.abs(globeProjection(GLOBE_LEVEL,216).angle-1/(216*.46))<1e-12)
})

test('화면의 축소본이 하나라도 없으면 전환을 취소하고 전체가 준비되면 다시 시작한다',()=>{
  assert.deepEqual(sourceMix(false,true,100,400),{since:undefined,mix:0})
  const first=sourceMix(true,true,undefined,400)
  assert.deepEqual(first,{since:400,mix:0})
  assert.equal(sourceMix(true,true,first.since,400+SOURCE_FADE_MS/2).mix,.5)
  assert.equal(sourceMix(true,true,first.since,400+SOURCE_FADE_MS).mix,1)
  assert.equal(sourceMix(true,false,undefined,400).mix,1)
})

test('구름층은 L10–L7에서 서서히 옅어지고 구름 그림자는 지역에서 가장 뚜렷하며 근경까지 이어진다',()=>{
  assert.equal(cloudLayerOpacity(GLOBE_LEVEL),GLOBE_CLOUD_OPACITY)
  assert.ok(cloudLayerOpacity(10)>cloudLayerOpacity(9))
  assert.ok(cloudLayerOpacity(9)>cloudLayerOpacity(8))
  assert.ok(cloudLayerOpacity(8)>cloudLayerOpacity(7))
  assert.ok(cloudLayerOpacity(7)>0&&cloudLayerOpacity(7)<.25)
  assert.equal(cloudLayerOpacity(5.5),0)
  assert.ok(cloudShadowStrength(5)>cloudShadowStrength(0))
  assert.ok(cloudShadowStrength(5)>cloudShadowStrength(GLOBE_LEVEL))
  assert.ok(cloudShadowStrength(0)>=.20&&cloudShadowStrength(0)<=.25)
  const out=new Float32Array(20)
  globeUniform({camera:{x:86476,y:27148,level:8.5},now:3500,atlasMix:1,fallback:true,cloud:true,
    blend:.625,sun:[0,1,0],power:.75},out)
  assert.equal(out[11],.625)
  assert.ok(Math.abs(out[14]-cloudLayerOpacity(8.5))<1e-6)
  assert.ok(Math.abs(out[15]-cloudShadowStrength(8.5))<1e-6)
})
