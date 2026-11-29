import test from 'node:test'
import assert from 'node:assert/strict'
import {fieldLight,localSolarHour,planetHour} from '../src/engine/field-frame.ts'
import {clearWeather} from '../src/engine/weather.ts'
import {depthByte,signedByte,validField,writeRiverSection,FIELD_LAYERS,FIELD_PLANE_BYTES,MIP_SIDE,MIP_ROWS} from '../src/engine/field-material.ts'
import {BAKE_VERSION,FIELD_BAKE_VERSION,jobId,tileKey} from '../src/engine/grid.ts'

test('근경 저장 키는 계절과 형식을 포함하고 지역 키는 계절과 독립이다',()=>{
  const key=(level:number,day:number)=>jobId({kind:'tile',key:tileKey('솔바람',level,12,3,day)})
  assert.notEqual(key(0,91),key(0,92))
  assert.equal(key(1,91),key(1,92))
  assert.equal(JSON.parse(key(0,91))[1],FIELD_BAKE_VERSION)
  assert.equal(JSON.parse(key(1,91))[1],BAKE_VERSION)
  assert.equal(jobId({kind:'tile',key:tileKey('솔바람',0,12,3),mipOnly:true}),key(0,91))
})

test('고정 하상고와 월류 접근고가 수위 비교 정밀도를 유지한다',()=>{
  const bytes=new Uint8Array(8),sample=new DataView(bytes.buffer)
  writeRiverSection(bytes,4,-.28,.5346)
  assert.equal(sample.getUint32(0),0)
  const meters=(offset:number)=>(sample.getUint16(offset,true)-8193)/4096
  assert.ok(Math.abs(meters(4)+.28)<.00013)
  assert.ok(Math.abs(meters(6)-.5346)<.00013)
  assert.ok(meters(4)<.22&&meters(6)>.22&&meters(6)<.535)
})

test('재질 저장 규격에서 물·마른 땅과 부호 있는 법선을 구분한다',()=>{
  assert.equal(depthByte(0),0)
  assert.equal(depthByte(1e-6),1)
  assert.equal(depthByte(1),255)
  assert.deepEqual([-1,0,1].map(signedByte),[1,128,255])
  const mips=new ArrayBuffer(MIP_SIDE*MIP_ROWS*4)
  assert.equal(validField({material:new ArrayBuffer(FIELD_PLANE_BYTES*FIELD_LAYERS),mips}),true)
  assert.equal(validField({material:new ArrayBuffer(FIELD_PLANE_BYTES),mips}),false)
  assert.equal(validField({material:new ArrayBuffer(FIELD_PLANE_BYTES*FIELD_LAYERS),mips:new ArrayBuffer((MIP_SIDE/2)*MIP_ROWS*4)}),false)
})

test('고정 계절의 태양은 정오에 높고 자정에 지평선 아래에 있다',()=>{
  const x=86476,y=27148
  const sunrise=fieldLight(planetHour(6,x),x,y,clearWeather)
  const noon=fieldLight(planetHour(12,x),x,y,clearWeather)
  const night=fieldLight(planetHour(0,x),x,y,clearWeather)
  assert.equal(localSolarHour(planetHour(12,x),x),12)
  assert.ok(noon.light.y>sunrise.light.y)
  assert.ok(night.light.y<0)
  assert.equal(night.light.power,0)
  assert.ok(noon.light.ambient!>night.light.ambient!)
})
