import assert from 'node:assert/strict'
import {test} from 'node:test'
import {makeFieldGround} from '../src/ui/field-ground.ts'
import type {FieldBiome,FieldSite} from '../src/ui/field-types.ts'

function polar():FieldBiome{
  const site:FieldBiome['site']={
    domain:0,elevationM:60,annualC:-12,warmC:2,coldC:-26,rain:.12,moisture:.1,
    exposure:.3,coverM:.1,rockName:'화강암',fresh:0,coast:0,drainage:.6,depthM:0,
    aspectWarmth:0,sand:.1,gravel:.5,tide:0,snow:.1,slope:.03,wind:.4,
    fracture:.2,carbonate:0,lava:0,glacial:.4,rockBed:.3,ponding:0,salineBasin:0,
  }
  return {env:'polarbare',water:'dry',site,depth:0,elevation:60,groundColor:[120,118,110],
    biomeBlend:[{env:'polarbare',weight:1}],flowX:0,flowY:0}
}
function siteAt(b:FieldBiome,originX:number,originY:number):FieldSite{
  const worldWidth=8192
  return {seed:2718,env:b.env,water:b.water,site:b.site,originX,originY,worldWidth,worldHeight:4096,
    wrapX:(x:number)=>((x%worldWidth)+worldWidth)%worldWidth,sample:()=>b}
}
const luma=(rgb:Uint8ClampedArray,i:number)=>.2126*rgb[4*i]+.7152*rgb[4*i+1]+.0722*rgb[4*i+2]

// 회전 블록은 자갈 결을 45° 배수로 돌려 블록마다 지배 방향이 달라진다. 연속 워프는 결의 방향을 유지한다.
function orientationAgreement(lum:Float64Array,size:number,block:number){
  const votes=[0,0,0]
  for(let by=0;by+block<=size;by+=block)for(let bx=0;bx+block<=size;bx+=block){
    let gx=0,gy=0
    for(let y=by;y<by+block-1;y++)for(let x=bx;x<bx+block-1;x++){
      const i=y*size+x
      gx+=Math.abs(lum[i+1]-lum[i]);gy+=Math.abs(lum[i+size]-lum[i])
    }
    votes[gx>gy*1.08?0:gy>gx*1.08?1:2]++
  }
  return Math.max(votes[0],votes[1])/(votes[0]+votes[1]+votes[2])
}

test('극지 맨땅은 회전 블록 없이 연속 좌표로 그려져 자갈 결의 방향이 유지된다',()=>{
  const b=polar(),size=160
  const ground=makeFieldGround(siteAt(b,1200,900),size,size)
  const lum=new Float64Array(size*size)
  for(let i=0;i<lum.length;i++)lum[i]=luma(ground.rgb,i)
  const agreement=orientationAgreement(lum,size,20)
  assert.ok(agreement>.7,'자갈 결 방향 일치율 '+agreement.toFixed(2))
  // 같은 세계 좌표는 창 위치와 무관하게 같은 색이다.
  const shifted=makeFieldGround(siteAt(b,1232,916),size,size)
  for(let y=0;y<size-16;y+=9)for(let x=0;x<size-32;x+=7){
    const i=(y+16)*size+x+32,j=y*size+x
    assert.deepEqual([...shifted.rgb.subarray(4*j,4*j+3)],[...ground.rgb.subarray(4*i,4*i+3)])
  }
})

// 관측 적설 지면의 사면 법선: 16 px 노드의 겹선형 고도와 4 px 칸 차분이 사각 계단(직사광의 가로 띠)을 만들지 않는다.
test('관측 적설 지면의 사면 법선은 4 px 칸이나 16 px 노드 경계에서 계단으로 바뀌지 않는다',()=>{
  const worldWidth=8192,size=192
  const hash=(x:number,y:number)=>{let n=Math.imul(x^2718,1597334677)^Math.imul(y,3812015801);n=Math.imul(n^n>>>16,2246822519);return (n>>>0)/4294967296}
  // 완만한 남향 경사에 16 px 노드마다 다른 높이 변화를 겹선형으로 더한 고도(실제 근경 고도와 같은 구조).
  const elevation=(x:number,y:number)=>{
    const u=x/16,v=y/16,i=Math.floor(u),j=Math.floor(v),fx=u-i,fy=v-j
    const mix=(a:number,b:number,t:number)=>a+(b-a)*t
    const node=(a:number,b:number)=>2.2*hash(a,b)
    return 60+.09*y+mix(mix(node(i,j),node(i+1,j),fx),mix(node(i,j+1),node(i+1,j+1),fx),fy)
  }
  const base=polar()
  const sample=(x:number,y:number):FieldBiome=>({...base,env:'meadow',biomeBlend:[{env:'meadow',weight:1}],elevation:elevation(x,y),
    site:{...base.site,snow:.9,warmC:-2,annualC:-4},snowCover:.9,snowMm:30,rainMm:0,windEast:0,windNorth:0})
  const site:FieldSite={seed:2718,env:'meadow',water:'dry',site:base.site,originX:2000,originY:2000,worldWidth,worldHeight:8192,
    wrapX:(x:number)=>((x%worldWidth)+worldWidth)%worldWidth,sample}
  const ground=makeFieldGround(site,size,size)
  // 4행 간격으로 바뀌는 계단이면 칸 경계 행(세계 y가 4의 배수)의 행간 변화가 다른 행보다 훨씬 크다.
  let boundary=0,other=0,boundaryCount=0,otherCount=0
  for(let y=20;y<size-20;y++)for(let x=20;x<size-20;x++){
    const delta=Math.abs(ground.normalY[(y+1)*size+x]-ground.normalY[y*size+x])
    if((site.originY+y+1)%4===0){boundary+=delta;boundaryCount++}else{other+=delta;otherCount++}
  }
  const ratio=(boundary/boundaryCount)/(other/otherCount)
  assert.ok(ratio<1.3,'칸 경계 행간 법선 변화 비율 '+ratio.toFixed(2))
})
