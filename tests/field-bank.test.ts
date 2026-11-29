import assert from 'node:assert/strict'
import {test} from 'node:test'
import {ALPINE_PLANET} from '../src/core/balance.ts'
import {continentalAtlas} from '../src/core/continental.ts'
import {bankAxisSlope,dryApronWidth,fieldRiverBank,type BankSampler} from '../src/core/field-bank.ts'
import {FIELD_CELL,fieldWorld,woodlandReach} from '../src/core/field-world.ts'
import {makeFieldGround,riverApronField} from '../src/ui/field-ground.ts'

test('합류점 양쪽에서 각 구간의 둑 경사를 이어 쓰고 서로 다른 기준 높이를 빼지 않는다',()=>{
  // 0과 1이 2에서 합류하고 3은 독립 수계다. 각 구간의 안쪽 상승량은 2와 6이다.
  const down=Int32Array.from([2,2,-1,-1])
  function boundary(other:number,offset:number){
    const profile=[0,2,4,offset,offset+6,offset+12]
    const nodes=profile.map((floorM,i)=>({floorM,owner:i<3?0:other}))
    return [2,3].map(i=>bankAxisSlope(nodes[i],d=>nodes[i+d],down,16))
  }
  for(const connected of [1,2]){
    assert.deepEqual(boundary(connected,10),[4/16,4/16])
    assert.deepEqual(boundary(connected,1000),[4/16,4/16])
  }
  assert.deepEqual(boundary(3,1000),[2/16,6/16])
})

test('하천 단면의 깊은 웅덩이도 사이의 턱을 넘은 뒤 물이 들어온다',()=>{
  const below=fieldRiverBank(.04,.38,53,.35,0,-.008,.8,.4)
  const above=fieldRiverBank(.04,.38,53,.42,0,-.008,.8,.4)
  assert.equal(below.depthM,0);assert.equal(below.normalDepth,0)
  assert(Math.abs(above.depthM-.38)<1e-10)
  assert.equal(below.stable,above.stable)
})

test('자갈톱은 물에 연결된 완만한 안쪽 둑만 올리고 물선과 정착 기준을 보존한다',()=>{
  function bed(floorM:number,bend=.35,grade=.005,distance=10,accessM=floorM){
    return fieldRiverBank(floorM,accessM,0,.22,grade,0,.6,.4,bend,1,0,48-distance)
  }
  const inner=bed(.12),edge=bed(.12,.35,.005,41)
  assert(inner.depthM>.015&&inner.depthM<.025)
  assert(edge.depthM>inner.depthM&&edge.depthM<.1)
  assert.equal(inner.shelf?.baseFloorM,.12)
  assert.equal(inner.shelf?.baseNormalDepth,bed(.12,-.35).normalDepth)
  assert.equal(bed(.22-1e-9).depthM>0,true)
  assert.equal(bed(.12,.35,.005,10,.23).depthM,0)
  for(const bank of [bed(.22),bed(.24),bed(.12,-.35),bed(.12,.35,.01),bed(-.20),bed(.12,.35,.005,48)]){
    assert.equal(bank.shelf,undefined)
  }
})

test('솔바람 굽이의 5cm 미만 수저가 마른 띠 너머까지 이어지고 수로 중앙에서 끝난다',()=>{
  const sample:BankSampler=fieldWorld(continentalAtlas({...ALPINE_PLANET,seed:'솔바람'})).sample
  const original=sample.baseBankSample!
  // (86410,27247) 물선에서 안쪽 법선으로 약 26px 들어간 곳이다.
  assert(original(86405,27221).site.depthM>.10)
  const shelf=sample(86405,27221).site.depthM
  assert(shelf>0&&shelf<.05)
  for(const [x,y] of [[86411,27251],[86396,27178]]){
    assert.equal(sample(x,y).riverBank?.floorM,original(x,y).riverBank?.floorM)
  }
})

test('같은 수변 거리의 완만한 둑과 앞·뒤를 향하는 급한 둑이 서로 다른 단면을 낸다',()=>{
  const face=(dx:number,dy:number)=>fieldRiverBank(.22+3*Math.hypot(dx,dy),.26,0,.22,dx,dy,.84,.4)
  const apron=face(0,-.002),front=face(0,-.012),back=face(0,.012),side=face(.012,0)
  assert(apron.gravel>front.gravel);assert.equal(apron.cut,0)
  assert(front.cut>.80);assert.equal(back.cut,0);assert.equal(side.cut,0)
  const upland=fieldRiverBank(.22+45*.002,.7,0,.38,0,-.002,.84,.4)
  assert.equal(upland.stable,1);assert.equal(upland.cut,0);assert.equal(upland.gravel,0)
})

test('곡선 물선에서 30px 밖의 거리와 자갈 띠 폭이 각도와 창 경계에 영향을 받지 않는다',()=>{
  const atlas=continentalAtlas({...ALPINE_PLANET,width:96,height:48}),site=fieldWorld(atlas).windowAt(512,512,240,240)
  const base=site.sample(512,512),grade=.004,gravel=.7,radius=56
  const sample=(x:number,y:number)=>{
    const floorM=.22+grade*(Math.hypot(x-512,y-512)-radius)
    return {...base,site:{...base.site,gravel},riverBank:fieldRiverBank(floorM,floorM,0,.22,grade,0,gravel,.4,.6,1,1)}
  }
  const first={...site,sample,originX:397,originY:396},next={...first,originX:410,originY:413}
  const a=riverApronField(first,230,230,100),b=riverApronField(next,203,199,100)
  const width=dryApronWidth(grade,gravel,.6,1,1)
  assert(width>30&&width>dryApronWidth(.012,gravel,.6,1,1)&&width>dryApronWidth(grade,.1,.6,1,1))
  assert(width>dryApronWidth(grade,gravel,.6,1,0)&&width>dryApronWidth(grade,gravel,.6,0,1))
  assert(dryApronWidth(grade,gravel,-.6,1,1)<dryApronWidth(grade,gravel,0,1,1))
  for(let y=0;y<199;y++)for(let x=0;x<203;x++){
    const i=y*203+x,j=(next.originY+y-first.originY)*230+next.originX+x-first.originX
    assert.equal(a.distance[j],b.distance[i]);assert.equal(a.gap[j],b.gap[i])
    const expected=Math.hypot(next.originX+x-512,next.originY+y-512)-radius
    if(expected>=30&&expected<=55){
      assert(Math.abs(b.distance[i]-expected)<.15)
      assert(Math.abs(b.distance[i]-b.gap[i]-width)<.001)
    }
  }
})

test('솔바람 강안에서 셀 경계를 가로지를 때 경사 변화가 한 픽셀에 몰리지 않는다',()=>{
  const world=fieldWorld(continentalAtlas({...ALPINE_PLANET,seed:'솔바람'}))
  // 기존 경사 지도에서 계단이 보였던 가로·세로 경계의 앞뒤 다섯 픽셀을 비교한다.
  for(const [x,y,dx,dy] of [[86466,27042,1,0],[86471,27043,0,1]]){
    const grades=Array.from({length:11},(_,i)=>{
      const bank=world.sample(x+(i-5)*dx,y+(i-5)*dy).riverBank
      assert(bank)
      return bank.grade
    })
    const changes=grades.slice(1).map((g,i)=>Math.abs(g-grades[i]))
    const total=changes.reduce((a,b)=>a+b,0)
    assert(total>0)
    assert(Math.max(...changes)<total/2)
  }
})

for(const seed of ['솔바람','은모래'])test(seed+' 실제 하천에서 수위만 변해도 재방문한 바닥·자갈·노멀은 고정된다',()=>{
  const atlas=continentalAtlas({...ALPINE_PLANET,width:96,height:48,seed}),home=woodlandReach(atlas)
  const stages=[-.15,0,.18].map(riverStageOffsetM=>fieldWorld(atlas,{riverStageOffsetM}))
  let lowDry=0,highWet=0,bar=0,face=0,soil=0,bankPoint:{x:number;y:number}|undefined
  for(let y=-120;y<120;y+=4)for(let x=-160;x<160;x+=4){
    const wx=home.x+x,wy=home.y+y
    const [a,b,c]=stages.map(w=>w.sample(wx,wy)),r=b.riverBank
    if(!r)continue
    assert.equal(r.normalDepth,b.depth);assert.equal(r.normalDepth,c.referenceDepth)
    assert.equal(a.riverBank?.floorM,r.floorM);assert.equal(c.riverBank?.accessM,r.accessM)
    assert.equal(a.riverBank?.cut,c.riverBank?.cut)
    assert(a.depth<=b.depth&&b.depth<=c.depth);assert.equal(c.site.depthM,c.riverBank?.depthM)
    if(!a.depth&&b.depth)lowDry++
    if(!b.depth&&c.depth){highWet++;bankPoint={x:wx,y:wy}}
    if(r.gravel>.4)bar++;if(r.cut>.05)face++;if(r.stable>.8)soil++
  }
  assert(lowDry>20&&highWet>20&&bar>20&&face>0&&soil>20)
  assert(bankPoint)
  const frames=stages.map(w=>makeFieldGround(w.windowAt(bankPoint.x,bankPoint.y,66,49),66,49))
  for(const key of ['rgb','normalX','normalY','rock','soil'] as const){
    assert.deepEqual(frames[0][key],frames[1][key]);assert.deepEqual(frames[1][key],frames[2][key])
  }
  assert(frames[1].depth.some((z,i)=>z>frames[0].depth[i]))
  assert(frames[2].depth.some((z,i)=>z>frames[1].depth[i]))
  const wrapped=stages[0].sample(bankPoint.x+stages[0].width,bankPoint.y)
  assert.deepEqual(wrapped,stages[0].sample(bankPoint.x,bankPoint.y))
  assert.equal(wrapped.tidalBedM,undefined)
})

test('실제 하구에서 바다·강의 비중과 외해 연결 표고가 경계 양쪽에 이어진다',()=>{
  const a=continentalAtlas({...ALPINE_PLANET,seed:'은모래'})
  const w=fieldWorld(a),high=fieldWorld(a,{riverStageOffsetM:.18})
  const center={x:197216,y:73440}
  let tideDry=0,tideWet=0,mixed=0
  for(let y=-116;y<116;y+=3)for(let x=-160;x<160;x+=3){
    const b=w.sample(center.x+x,center.y+y),z=b.tidalBedM,share=b.estuarySeaShare
    if(share!==undefined){
      assert(share>0&&share<1);assert(b.water==='sea'||b.water==='stream')
      if(share>.15&&share<.85)mixed++
    }
    if(z===undefined||Math.abs(z)>.6)continue
    assert.equal(high.sample(center.x+x,center.y+y).tidalBedM,z)
    if(b.water==='dry'&&z>0)tideDry++
    if(b.water==='sea'&&z<0)tideWet++
  }
  assert(tideDry>0&&tideWet>0&&mixed>20)
  const lake=a.water.findIndex(v=>v===2)
  assert(lake>=0)
  const lx=(lake%a.width+.5)*FIELD_CELL,ly=(Math.floor(lake/a.width)+.5)*FIELD_CELL
  const basin=w.sample(lx,ly)
  assert.equal(basin.water,'shore');assert.equal(basin.tidalBedM,undefined);assert.equal(basin.estuarySeaShare,undefined)
})
