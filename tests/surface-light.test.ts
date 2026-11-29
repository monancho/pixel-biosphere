import assert from 'node:assert/strict'
import test from 'node:test'
import type { ContinentalAtlas } from '../src/core/continental.ts'
import type { EnvironmentFrame } from '../src/core/abiotic.ts'
import { broadRelief,cloudField,shadowOffset,beamThroughCloud } from '../src/ui/surface-light.ts'
import { bedTransmission,mouthTint,coastalSample } from '../src/ui/coastal-optics.ts'
import { materialGrain } from '../src/ui/material-grain.ts'

function fixture(){
  const width=16,height=8,n=width*height
  const a={width,height,spherical:true,detailSeed:831,elevation:new Float32Array(n),downstream:new Int32Array(n).fill(-1),
    rivers:{active:new Uint8Array(n)},marine:new Uint8Array(n)} as ContinentalAtlas
  const field=(v:number)=>new Float32Array(n).fill(v)
  const f={day:2,flow:field(9),sediment:field(0),planet:{upperEast:field(17),upperNorth:field(2),
    hours:Array.from({length:9},()=>({cloud:field(.48)})),currentEast:field(.5),currentNorth:field(0)}} as EnvironmentFrame
  return {a,f}
}

test('동쪽으로 오르는 넓은 사면은 서쪽 햇빛을 받으며 경도 경계를 가로질러 이어진다',()=>{
  const {a}=fixture()
  for(let i=0;i<a.elevation.length;i++)a.elevation[i]=.5+.2*Math.sin(2*Math.PI*(i%a.width)/a.width)
  const {east,north}=broadRelief(a)
  assert(east[48]<0&&east[49]<0&&east[63]<0);assert(east[56]>0);assert.equal(north[48],0)
})
test('상층풍이 옮긴 무늬는 시각 재방문과 날짜 경계에서 재현되고 낮은 태양은 그림자를 멀리 보낸다',()=>{
  const {a,f}=fixture()
  const at=(frame:EnvironmentFrame,h:number,x:number,y:number)=>cloudField(a,frame,h)!.density(x,y)
  const first=at(f,12,221,147)
  assert.notEqual(first,at(f,15,221,147));assert.equal(first,at(f,12,221,147))
  assert(Math.abs(first-at(f,12,221+768,147))<1e-10)
  assert.equal(at(f,12,92,-2),at(f,12,92+384,1))
  assert.equal(at(f,24,221,147),at({...f,day:3},0,221,147))
  assert(shadowOffset(.11)>shadowOffset(.9)*7)
  assert(beamThroughCloud(.9,.5)<beamThroughCloud(.15,.5))
})
test('극지 운량의 경도 교대 무늬는 사라지고 넓은 구름대의 위치와 원자료는 보존된다',()=>{
  const width=128,height=64,n=width*height
  const a={width,height,spherical:true,detailSeed:831} as ContinentalAtlas
  const cloud=Float32Array.from({length:n},(_,i)=>{
    const x=i%width
    return i<width*4?(x%2?.9:.1):x>=40&&x<80?.9:.1
  })
  const original=cloud.slice()
  const f={day:135,planet:{upperEast:new Float32Array(n),upperNorth:new Float32Array(n),
    hours:Array.from({length:9},()=>({cloud}))}} as EnvironmentFrame
  const field=cloudField(a,f,12)!
  const pole=field.cover.subarray(0,width)
  assert(Math.max(...pole)-Math.min(...pole)<.02)
  const row=32*width
  assert(field.cover[row+60]>.89&&field.cover[row+24]<.11)
  assert(field.cover[row+39]<.5&&field.cover[row+40]>.5)
  assert.deepEqual(cloud,original)
})
test('토사가 있는 하구는 해류를 따라 착색되고 육지·대각선 건너의 물에는 전달되지 않는다',()=>{
  const {a,f}=fixture(),river=52,mouth=68
  a.marine.fill(1,65,78);a.marine[100]=1;a.downstream[river]=mouth;a.rivers.active[river]=1;f.sediment[river]=.8
  const water=mouthTint(a,f,4)
  assert(water[mouth]>water[mouth+1]&&water[mouth+1]>water[mouth-1]);assert.equal(water[100],0);assert.equal(water[river],0)
  a.marine[85]=1
  const touching=[68,69,84,85];a.marine[69]=0
  assert.equal(coastalSample(a,i=>water[i],85,touching,[.4,.1,.1,.4]),0)
  f.sediment[river]=0;assert(mouthTint(a,f,4).every(x=>x===0))
  f.sediment[river]=.8;f.flow[river]=0;assert(mouthTint(a,f,4).every(x=>x===0))
})
test('같은 수심에서 토사가 늘면 바닥 투과율이 줄고 깊은 물은 더 어두워진다',()=>{
  assert.equal(bedTransmission(0,.8),1);assert(bedTransmission(1,.82)<bedTransmission(1,.12));assert(bedTransmission(.5,.1)>bedTransmission(2,.1))
})

test('자갈 무늬는 배율·타일 분할·경도 경계·극점의 같은 지점에 남는다',()=>{
  const {a}=fixture()
  const dot=(x:number,y:number,d:number)=>materialGrain(a,{},x,y,1,1,d).chips[0]
  assert.equal(dot(29,14,64),dot(58,28,128))
  assert.equal(dot(-1,3,64),dot(a.width*64-1,3,64))
  assert.equal(dot(7,-2,64),dot(7+a.width*32,1,64))
  const together=materialGrain(a,{},28,14,3,1,64)
  assert.equal(together.chips[1],dot(29,14,64))
})
