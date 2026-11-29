import test from 'node:test'
import assert from 'node:assert/strict'
import { EARTH_PLANET } from '../src/core/balance.ts'
import { continentalAtlas,type ContinentalAtlas } from '../src/core/continental.ts'
import { detailWeights,faultShoulder,geologicDetail,troughWall } from '../src/core/geologic-detail.ts'
import { drainageCourse,ridgeCrossing } from '../src/core/terrain-transect.ts'
import { elevationMeters } from '../src/core/abiotic-terrain.ts'
import { channelAnchor,regionPatch,roundedRidge } from '../src/core/region.ts'
import { direction,TAU } from '../src/core/sphere.ts'
import { globeDetail,globePixels } from '../src/ui/globe-surface.ts'

function sample(a:ContinentalAtlas,x:number,y:number,pixelKm=1){
  const p=direction((x/a.width-.5)*TAU,(.5-y/a.height)*Math.PI)
  return geologicDetail(a)!(x,y,...p,detailWeights(pixelKm))
}
test('단층에서 멀어지면 양쪽 변위가 같은 부호로 감쇠하고 먼 평행 능선이 반복되지 않는다',()=>{
  assert.equal(faultShoulder(0),0)
  const distances=[54,92,138,184,276]
  for(const [k,d] of distances.entries()){
    const displacement=faultShoulder(d)
    assert(displacement>0)
    assert.equal(faultShoulder(-d),-displacement)
    if(k)assert(displacement<faultShoulder(distances[k-1]))
  }
  assert(faultShoulder(276)<.0001)
})

test('능선 단면의 양쪽 경사는 꼭대기와 기슭에서 이어지고 폭·높이·면적을 보존한다',()=>{
  const dx=.0001
  assert.equal(roundedRidge(0),1);assert.equal(roundedRidge(1),0);assert.equal(roundedRidge(2),0)
  assert((1-roundedRidge(dx))/dx<.002)
  assert(roundedRidge(1-dx)/dx<.002)
  let area=0,previous=1
  for(let i=0;i<1000;i++){
    const x=(i+.5)/1000,v=roundedRidge(x)
    assert.equal(v,roundedRidge(-x));assert(v<=previous&&v>=0)
    area+=2*v/1000;previous=v
  }
  assert(Math.abs(area-2/3)<1e-6)
})

test('A–B가 능선의 양쪽 사면을 횡단하고 표본 고도와 구면 거리가 일치한다',()=>{
  const a={width:256,height:128} as ContinentalAtlas,w=81,h=61
  const height=Float32Array.from({length:w*h},(_,i)=>.6-Math.abs(i%w-40)*.01)
  const points=ridgeCrossing(a,{height,waterKind:new Uint8Array(w*h)},0,4050,w,h,64)
  const first=points[0],last=points.at(-1)!,peak=Math.max(...points.map(p=>p.meters))
  assert.equal(first.km,0);assert.equal(first.y,last.y);assert(first.x<40&&last.x>40)
  assert(peak>first.meters&&peak>last.meters)
  for(const [k,p] of points.entries()){assert.equal(p.meters,elevationMeters(height[p.y*w+p.x]));if(k)assert(p.km>points[k-1].km)}
  const km=(last.x-first.x)/64/256*2*Math.PI*6371
  assert(Math.abs(last.km/km-1)<.001)
})

test('배수 관측점은 실제 하류 이웃만 따라가며 바다와 닫힌 유역에서 끝난다',()=>{
  const a={water:new Uint8Array(6),marine:Uint8Array.of(0,0,1,0,0,0),downstream:Int32Array.of(3,5,4,2,-1,-1)} as ContinentalAtlas
  assert.deepEqual(drainageCourse(a,0),[0,3,2]);assert.deepEqual(drainageCourse(a,1),[1,5]);assert.deepEqual(drainageCourse(a,-1),[])
})
test('세 시드에서 세부 고도가 대륙 격자 중심에 닻을 두고 경도·극점을 돌아 이어진다',()=>{
  for(const [k,seed] of ['솔바람','은모래','빙해'].entries()){
    const a=continentalAtlas({...EARTH_PLANET,seed,width:64+k,height:32+k})
    const original=a.elevation.slice(),flow=a.downstream.slice()
    let varied=0
    for(let i=0;i<a.water.length;i++)if(!a.water[i]){
      const x=i%a.width+.5,y=Math.floor(i/a.width)+.5
      assert(Math.abs(sample(a,x,y))<1e-6)
      if(Math.abs(sample(a,x+.17,y-.21))>1)varied++
    }
    assert(varied>15)
    for(const y of [.11,.41,6.19,a.height/2,a.height-.27]){
      assert(Math.abs(sample(a,-.17,y)-sample(a,a.width-.17,y))<1e-6)
      assert(Math.abs(sample(a,-1e-8,y)-sample(a,1e-8,y))<.002)
    }
    for(const x of [.9,15.3,a.width-.2]){
      for(const dy of [.15,.73]){
        assert(Math.abs(sample(a,x,-dy)-sample(a,x+a.width/2,dy))<1e-6)
        assert(Math.abs(sample(a,x,a.height+dy)-sample(a,x+a.width/2,a.height-dy))<1e-6)
      }
      assert(Math.abs(sample(a,x,0))<1e-8&&Math.abs(sample(a,x,a.height))<1e-8)
    }
    assert.deepEqual(a.elevation,original);assert.deepEqual(a.downstream,flow)
  }
})

test('U자형 빙식 단면과 굵기에 따른 표본 필터가 서로 독립적으로 작동한다',()=>{
  const v=(distance:number)=>troughWall(distance,8)
  assert.equal(v(0),0);assert.equal(v(.8),0);assert(v(4)>v(3));assert(v(7.5)>.9)
  assert.equal(v(-5),v(5));assert.equal(v(12),1)
  const coarse=detailWeights(21),fine=detailWeights(1)
  assert(coarse.block>0&&coarse.ridge===0&&coarse.scarp===0&&coarse.spurs===0)
  assert(Object.values(fine).every(v=>v===1))
})

test('사면 골은 확대할 때 같은 본골에 지곡이 붙고 저수지의 새 기슭에서는 접점을 보존한다',()=>{
  const a=continentalAtlas({...EARTH_PLANET,width:96,height:48})
  const dry={...a,water:new Uint8Array(a.water.length)}
  const reservoir={...a,water:new Uint8Array(a.water.length).fill(2)}
  const field=geologicDetail(dry)!,shore=geologicDetail(reservoir)!
  const main={ridge:0,block:0,trough:0,scarp:0,spurs:0,hollow:1,tributary:0,bench:0}
  const fork={...main,tributary:1}
  let hills=0,branches=0
  for(let i=0;i<a.water.length;i+=3){
    if(a.marine[i])continue
    const x=i%a.width+.72,y=Math.floor(i/a.width)+.83
    const p=direction((x/a.width-.5)*TAU,(.5-y/a.height)*Math.PI)
    const major=field(x,y,...p,main),fine=field(x,y,...p,fork)
    if(Math.abs(major)>2)hills++
    if(Math.abs(fine-major)>1)branches++
    assert.equal(shore(x,y,...p,fork),0)
  }
  assert(hills>30&&branches>5&&branches<hills)
  assert(detailWeights(20).hollow>0&&detailWeights(20).tributary===0)
})

test('동일 사면에서 퇴적층의 노출 단차는 암종과 피복 두께에 반응한다',()=>{
  const a=continentalAtlas({...EARTH_PLANET,width:96,height:48}),n=a.water.length
  const field=(rock:number,cover:number)=>geologicDetail({...a,geology:{...a.geology!,
    lithology:new Uint8Array(n).fill(rock),coverDepthM:new Float32Array(n).fill(cover)}})!
  const bare=field(4,.005),mantle=field(4,.80),mudstone=field(5,.005),granite=field(0,.005)
  const bench={ridge:0,block:0,trough:0,scarp:0,spurs:0,hollow:0,tributary:0,bench:1}
  let scarps=0
  for(let i=0;i<n;i+=4){
    if(a.marine[i])continue
    const x=i%a.width+.64,y=Math.floor(i/a.width)+.31,p=direction((x/a.width-.5)*TAU,(.5-y/a.height)*Math.PI)
    const sample=(f:typeof bare)=>Math.abs(f(x,y,...p,bench))
    const height=sample(bare)
    assert.equal(sample(granite),0)
    if(height<1)continue
    assert(sample(mantle)<height&&sample(mudstone)<sample(mantle));scarps++
  }
  assert(scarps>12)
})

test('솔바람 화산암 해안의 마른 사면에서 닫힌 홈 세 곳이 사라지고 기존 양안·해저 단면은 보존된다',()=>{
  const a=continentalAtlas(EARTH_PLANET),d=64
  // 건조 지점의 기준 고도는 해당 홈만 제거한 단면에서 독립적으로 구했다.
  const dry=[[5577,2688,3871.27],[5632,2688,3688.56],[5575,2787,3825.20]]
  const banks=[[5135,2733,539.79],[5178,2751,551.36]]
  const sea=[[5268,2925,-4121.97],[5283,2857,-567.53]]
  for(const [x,y,meters] of [...dry,...banks,...sea]){
    const p=regionPatch(a,x,y,1,1,false,d,true)
    assert(Math.abs(elevationMeters(p.height[0])-meters)<.10)
  }
})

test('지역 청크의 겹친 높이와 법선이 일치하고 수리 단면과 해안 수위는 보존된다',()=>{
  const a=continentalAtlas({...EARTH_PLANET,width:96,height:48}),g=a.geology!,n=a.water.length
  const plain={...a,geology:{...g,foldReliefM:new Float32Array(n),faultOffsetM:new Float32Array(n),glacialErosionM:new Float32Array(n)}}
  const coast=a.water.findIndex((v,i)=>v===0&&a.coast[i]===1)
  const river=a.rivers.active.findIndex((v,i)=>v>0&&!a.water[i])
  const hill=g.foldReliefM.findIndex((v,i)=>Math.abs(v)>16&&!a.water[i]&&a.coast[i]>1)
  assert(river>=0&&coast>=0&&hill>=0)
  let dryChanged=0,wetSamples=0,channelSamples=0,bothNormal=0
  for(const i of [river,coast,hill]){
    const mid=channelAnchor(a,i),d=22,left=Math.floor(mid.x*d)-35,top=Math.floor(mid.y*d)-22
    const big=regionPatch(a,left,top,72,44,false,d,true),overlap=regionPatch(a,left+31,top,41,44,false,d,true)
    const old=regionPatch(plain,left,top,72,44,false,d,true)
    assert.deepEqual(big.waterKind,old.waterKind)
    assert.deepEqual(big.shoreLevel,old.shoreLevel)
    assert.deepEqual(big.bank!.floor,old.bank!.floor);assert.deepEqual(big.bank!.access,old.bank!.access)
    for(let y=0;y<44;y++)for(let x=0;x<72;x++){
      const k=y*72+x
      if(x>=31){
        const j=y*41+x-31
        for(const field of ['height','normalEast','normalNorth'] as const)assert.equal(big[field][k],overlap[field][j])
      }
      if(big.waterKind[k]>0){assert.equal(big.height[k],old.height[k]);wetSamples++}
      if(big.owner[k]>=0&&Math.abs(big.bank!.lateral[k])<.55){
        assert.equal(big.height[k],old.height[k]);channelSamples++
      }
      if(big.height[k]!==old.height[k])dryChanged++
      if(big.normalEast[k]!==old.normalEast[k]&&big.normalNorth[k]!==old.normalNorth[k])bothNormal++
    }
  }
  assert(wetSamples>0&&channelSamples>0&&dryChanged>0&&bothNormal>0)
})

test('행성 확대는 분해할 수 있는 구조만 읽고 마지막 생성 단계에서 지형·법선으로 넘긴다',()=>{
  const a=continentalAtlas({...EARTH_PLANET,width:128,height:64}),d=globeDetail(a)
  assert(d.structureM?.some(v=>Math.abs(v)>5))
  const baseline={...d,structureM:undefined}
  assert.deepEqual(globePixels(a,d,3,'relief','year',false,null),globePixels(a,baseline,3,'relief','year',false,null))
  const n=new Int8Array(2*d.width*d.height),old=n.slice()
  globePixels(a,d,8,'relief','year',false,null,n)
  globePixels(a,baseline,8,'relief','year',false,null,old)
  assert(n.some((v,i)=>v!==old[i]))
})
