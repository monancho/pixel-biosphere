import test from 'node:test'
import assert from 'node:assert/strict'
import { PlanetModel } from '../src/core/planet-model.ts'
import { elevationMeters } from '../src/core/abiotic-terrain.ts'
import { ALPINE_PLANET,BANK_PLANET } from '../src/core/balance.ts'
import { continentalAtlas } from '../src/core/continental.ts'
import { fieldWorld } from '../src/core/field-world.ts'
import { regionPatch,channelAnchor,riverRadius,visitChannelArc } from '../src/core/region.ts'
import { channelTerrain,reachBed,sectionFootprint,connectionHeights,bankCount,sectionArea,bankSpan } from '../src/core/bank-profile.ts'

test('솔바람 사진의 연결부는 단면을 공유하고 같은 물높이에서 좌우 폭과 구간 폭이 다르다',()=>{
  const a=continentalAtlas(BANK_PLANET)
  assert.deepEqual([6465,6721,6976].map(i=>a.downstream[i]),[6721,6976,7231])
  const up=reachBed(a,6721),down=reachBed(a,6976);assert.equal(up.end,down.start)
  const widths=[up.middle,down.start,down.middle].map(s=>sectionFootprint(s,.22))
  assert(widths.some(([l,r])=>Math.abs(l-r)>.03))
  assert(Math.max(...widths.map(v=>v[0]+v[1]))-Math.min(...widths.map(v=>v[0]+v[1]))>.035)
  const floor=new Float64Array(bankCount),c=bankCount>>1;floor[c+1]=1
  const access=connectionHeights(floor)
  assert.equal(access[c+2],1)
  const area=sectionArea({floor,access,radius:1,datum:0},.5)
  // 왼쪽 평지와 첫 경사면만 잠긴다. 오른쪽 둑 너머의 평지는 마른 채로 남는다.
  assert(Math.abs(area-(bankSpan*.5+.125*(2*bankSpan/(bankCount-1))))<1e-12)
})
test('배수망을 다시 만들 때 이미 반영한 퇴적 두께를 중복해서 더하지 않는다',()=>{
  const a=continentalAtlas({...BANK_PLANET,width:64,height:32}),m=new PlanetModel(a),g=m.state.grains!
  g.change.fill(.8);m.rebuildDrainage()
  const current={...a,...m.state.route}
  const i=current.rivers.active.findIndex((on,k)=>!!on&&!current.marine[k]&&current.water[k]!==2&&current.downstream[k]>=0)
  assert(i>=0)
  const expected=elevationMeters(current.rivers.head[i])-.12-riverRadius(current,i,1)*.8
  const floor=g.curves!.datum[i]+g.change[i]
  assert(Math.abs(expected-floor)<1e-9)
})
test('옆 타일을 먼저 그리거나 겹쳐도 강바닥 높이와 물가 진입턱이 일치한다',()=>{
  const a=continentalAtlas(BANK_PLANET),p=channelAnchor(a,6976),x=Math.floor(p.x*64)-20,y=Math.floor(p.y*64)-13
  const right=regionPatch(a,x+16,y,32,32),both=regionPatch(a,x,y,48,32)
  for(let j=0;j<32;j++)for(let i=0;i<32;i++){
    const k=j*32+i,v=j*48+i+16
    assert.equal(right.bank!.floor[k],both.bank!.floor[v]);assert.equal(right.bank!.access[k],both.bank!.access[v])
    assert.equal(right.owner[k],both.owner[v])
  }
})

test('은모래의 굽은 지류 바깥 사면은 맞닿는 두 행에서 같은 경사를 이어 간다',()=>{
  const atlas=continentalAtlas({...ALPINE_PLANET,seed:'은모래'})
  const p=regionPatch(atlas,4200+390,3096+286,1,14),b=p.bank!
  for(let i=0;i<p.owner.length;i++){
    assert.equal(p.owner[i],13639)
    assert.equal(p.waterKind[i],0)
    assert(Math.abs(p.normalNorth[i])<.15)
    if(i>0){
      assert(Math.abs(b.along[i]-b.along[i-1])<.05)
      assert(Math.abs(b.datum[i]-b.datum[i-1])<8)
    }
  }
  // 이어지는 하천의 끝에서는 서로 다른 구간을 따라도 같은 노드 높이에 닿는다.
  const seam=regionPatch(atlas,12512,1765,1,2)
  assert.deepEqual([...seam.owner],[7107,7362])
  assert.equal(atlas.downstream[7362],7107)
  assert(Math.abs(elevationMeters(seam.height[1])-elevationMeters(seam.height[0]))<10)
})

test('발원 골의 젖은 끝은 가늘고 발원 반폭을 지난 구간은 원래 하상과 진입턱을 쓴다',()=>{
  const atlas=continentalAtlas({...ALPINE_PLANET,seed:'은모래'})
  for(const id of [7303,7558,7814,8070]){
    assert.equal(atlas.rivers.incoming[id],0)
    const start=channelAnchor(atlas,id),arc=[start],bed=reachBed(atlas,id)
    visitChannelArc(atlas,id,{...start,flip:1},(x,y)=>arc.push({x,y}))
    const left=Math.floor(start.x*64)-72,top=Math.floor(start.y*64)-25
    const p=regionPatch(atlas,left,top,99,51,false,64,true),b=p.bank!
    function wetWidth(k:number){
      const point=arc[k],next=arc[k+1],dx=next.x-point.x,dy=next.y-point.y,len=Math.hypot(dx,dy)
      let width=0
      for(let offset=-16;offset<=16;offset++){
        const x=Math.floor(point.x*64-offset*dy/len)-left,y=Math.floor(point.y*64+offset*dx/len)-top
        if(p.owner[y*99+x]===id&&p.waterKind[y*99+x]===3)width++
      }
      return width
    }
    assert(wetWidth(0)<=1)
    assert(wetWidth(0)<wetWidth(1)&&wetWidth(1)<wetWidth(2))
    const [leftBank,rightBank]=sectionFootprint(bed.start,.22)
    const tipLength=(leftBank+rightBank)*32
    const dx=arc[1].x-start.x,dy=arc[1].y-start.y,len=Math.hypot(dx,dy)
    let established=0
    for(let j=0;j<p.owner.length;j++)if(p.owner[j]===id&&p.waterKind[j]===3){
      const x=left+j%99+.5-start.x*64,y=top+Math.floor(j/99)+.5-start.y*64
      if((x*dx+y*dy)/len<=tipLength)continue
      assert(Math.abs(b.floor[j]-channelTerrain(bed,b.along[j],b.lateral[j]))<1e-5)
      assert(Math.abs(b.access[j]-channelTerrain(bed,b.along[j],b.lateral[j],'access'))<1e-5)
      if(b.along[j]<.5)established++
    }
    assert(established>0)
  }
})

test('발원 끝을 지난 첫 구간의 솔바람 여울은 평수위 근경의 젖은 면적을 보존한다',()=>{
  // 여울 검수 site-05에서 같은 첫 구간의 40%로 옮긴 320×232 창. 6fabb75 평수위 표본이다.
  const a=continentalAtlas({...ALPINE_PLANET,seed:'솔바람'}),world=fieldWorld(a)
  let stream=0
  for(let y=63205-116;y<63205+116;y++)for(let x=42862-160;x<42862+160;x++){
    if(world.sample(x,y).water==='stream')stream++
  }
  assert.equal(stream,65042)
})
