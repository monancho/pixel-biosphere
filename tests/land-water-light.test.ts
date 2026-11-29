import assert from 'node:assert/strict'
import test from 'node:test'
import { facetLight,freshwaterRGB,visibleBed } from '../src/ui/land-water-light.ts'
import { sectionBlend,channelTerrain,reachValue,bankCount,bankSpan } from '../src/core/bank-profile.ts'

test('하천 중간 단면과 양 끝의 위치를 보존하고 양쪽에서 같은 기울기로 만난다',()=>{
  for(const station of [0,.5,1])assert.equal(sectionBlend(station),station)
  let last=-1
  for(let i=0;i<=100;i++){
    const x=sectionBlend(i/100);assert(x>last);last=x
  }
  assert(.5-sectionBlend(.499)<.00001)
  assert(sectionBlend(.501)-.5<.00001)
})

test('좁은 단면과 넓은 단면 사이에서 같은 높이의 양안이 이어진다',()=>{
  const section=(radius:number)=>{
    const floor=Float64Array.from({length:bankCount},(_,i)=>.35*(Math.abs(2*i/(bankCount-1)-1)*bankSpan/radius)**2)
    return {floor,access:floor,datum:2,radius}
  }
  const reach={start:section(.11),middle:section(.33),end:section(.165)}
  for(const u of [0,.5,1])for(const v of [-.35,-.22,.05,.24])assert.equal(channelTerrain(reach,u,v),reachValue(reach,u,v))
  for(const x of [-.22,.22])assert(Math.abs(channelTerrain(reach,.25,x)-.35)<.002)
})

test('낮은 태양·깊은 물·부유토는 하상 투과를 줄이고 표면 반사는 깊은 곳에도 남는다',()=>{
  assert.equal(visibleBed(0,.7,.1),1)
  assert(visibleBed(.35,.2,.9)>visibleBed(.35,.2,.1))
  assert(visibleBed(.35,.2,.6)>visibleBed(.35,.7,.6))
  function color(depth:number,texture:number,glint=0){
    const c=new Float64Array(3)
    freshwaterRGB(c,depth,.12,.7,.9,.5,.2,texture,glint,0)
    return c
  }
  assert(color(.06,16)[0]-color(.06,0)[0]>10)
  assert(color(4,16)[0]-color(4,0)[0]<1)
  assert(color(4,0,15)[0]-color(4,0)[0]>14)
  assert(color(2,0)[2]>color(2,0)[0])
})
test('햇빛 방향을 뒤집으면 맞은편 암면이 밝아지고 구름 그늘에서는 직달 대비가 줄어든다',()=>{
  const lit=facetLight(.3,15,.4,.9,.75),shade=facetLight(-.3,-15,.4,.9,.75)
  assert(lit>10&&shade<0);assert(facetLight(.3,15,.4,0,.75)<lit)
  assert.equal(facetLight(.3,15,.4,0,-.4),facetLight(-.3,-15,.4,0,-.4))
})
