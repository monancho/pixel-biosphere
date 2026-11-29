import assert from 'node:assert/strict'
import test from 'node:test'
import {regionFieldPoint} from '../src/ui/river-region.ts'

const planet={width:256,height:128,spherical:true}

test('지역 도트의 중심을 근경 아트픽셀로 옮기며 같은 행성 칸의 이웃도 구분한다',()=>{
  const at=(px:number,py:number)=>({x:(6871+px+.5)/64,y:(2004+py+.5)/64})
  assert.deepEqual(regionFieldPoint(planet,at(356,214)),{x:115640,y:35496})
  assert.deepEqual(regionFieldPoint(planet,at(350,211)),{x:115544,y:35448})
  assert.deepEqual(regionFieldPoint(planet,{x:100+1.5/128,y:32+.5/128}),{x:102412,y:32772})
})

test('경도 이음매와 극점 바깥의 지역 도트를 근경 카메라 주소로 정규화한다',()=>{
  assert.deepEqual(regionFieldPoint(planet,{x:256+.5/64,y:5}),{x:8,y:5120})
  assert.deepEqual(regionFieldPoint(planet,{x:10,y:-.5/64}),{x:141312,y:7})
  assert.deepEqual(regionFieldPoint({...planet,spherical:false},{x:10,y:-.5/64}),{x:10240,y:0})
})
